/**
 * Endpoint API d'Administration Sécurité, Coupe-Feu, DevOps & Uptime (Sprint 19)
 * - GET  : retourne l'audit RLS live, les métriques coupe-feu, l'uptime stack et le runtime DevOps
 * - POST : permet à l'admin d'activer le mode Coupe-Feu d'urgence ou de bloquer/débloquer une IP
 */

import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { enforceRateLimit } from "@/lib/redis"
import { getSecurityDevOpsReport } from "@/lib/security-audit"
import {
  extractClientIp,
  jailIpAddress,
  setFirewallLockdownMode,
  unjailIpAddress,
} from "@/lib/security-firewall"
import { requireActionSession } from "@/server/auth-guard"

export const dynamic = "force-dynamic"

const securityControlSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("toggle_lockdown"),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("unjail_ip"),
    ip: z.string().trim().min(3).max(64),
  }),
  z.object({
    action: z.literal("jail_ip"),
    ip: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[0-9a-fA-F.:]+$/, "Format d'adresse IP invalide"),
    reason: z.string().trim().min(3).max(160).optional(),
  }),
])

export async function GET() {
  const authRes = await requireActionSession(["admin"])
  if (authRes.error !== null) {
    return NextResponse.json({ data: null, error: authRes.error }, { status: 403 })
  }

  const report = await getSecurityDevOpsReport()
  return NextResponse.json({ data: report, error: null })
}

export async function POST(request: Request) {
  const authRes = await requireActionSession(["admin"])
  if (authRes.error !== null) {
    return NextResponse.json({ data: null, error: authRes.error }, { status: 403 })
  }

  const rateLimit = await enforceRateLimit("adminMutation", authRes.user.id)
  if (!rateLimit.allowed) {
    return NextResponse.json({ data: null, error: rateLimit.error }, { status: 429 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json(
      { data: null, error: "Corps JSON invalide." },
      { status: 400 }
    )
  }

  const parsed = securityControlSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      {
        data: null,
        error: parsed.error.issues[0]?.message || "Action de sécurité invalide.",
      },
      { status: 400 }
    )
  }

  const adminIp = extractClientIp(request.headers)
  const payload = parsed.data

  if (payload.action === "toggle_lockdown") {
    await setFirewallLockdownMode(payload.enabled)
    await prisma.securityEvent
      .create({
        data: {
          eventType: "ADMIN_ACTION",
          severity: payload.enabled ? "HIGH" : "LOW",
          ipAddress: adminIp,
          path: "/api/admin/security",
          method: "POST",
          reason: payload.enabled
            ? `Mode Coupe-Feu d'urgence activé par ${authRes.user.email}`
            : `Mode Coupe-Feu d'urgence désactivé par ${authRes.user.email}`,
        },
      })
      .catch(() => {})
  } else if (payload.action === "unjail_ip") {
    await unjailIpAddress(payload.ip)
    await prisma.securityEvent
      .create({
        data: {
          eventType: "ADMIN_ACTION",
          severity: "LOW",
          ipAddress: payload.ip,
          path: "/api/admin/security",
          method: "POST",
          reason: `IP débloquée manuellement par ${authRes.user.email}`,
        },
      })
      .catch(() => {})
  } else {
    const reason = payload.reason || "Blocage manuel administrateur (15 min)"
    await jailIpAddress(payload.ip, reason, 900)
    await prisma.securityEvent
      .create({
        data: {
          eventType: "ADMIN_ACTION",
          severity: "HIGH",
          ipAddress: payload.ip,
          path: "/api/admin/security",
          method: "POST",
          reason: `${reason} (par ${authRes.user.email})`,
        },
      })
      .catch(() => {})
  }

  const updated = await getSecurityDevOpsReport()
  return NextResponse.json({ data: updated, error: null })
}
