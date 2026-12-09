/**
 * Agrégateur temps réel de posture Sécurité, RLS PostgreSQL, Coupe-Feu & DevOps (Sprint 19)
 * Réservé aux administrateurs (/dashboard/admin/security et /api/admin/security).
 */

import { prisma } from "@/lib/prisma"
import {
  getFirewallRuntimeSnapshot,
  type FirewallRuntimeSnapshot,
} from "@/lib/security-firewall"
import { runStackHealthChecks, type StackHealthReport } from "@/lib/stack-health"

export interface TableRlsStatus {
  tableName: string
  rlsEnabled: boolean
  policyCount: number
  anonPrivileges: string[]
  status: "secure" | "warning" | "critical"
}

export interface DatabaseSecurityAudit {
  checkedAt: string
  sslActive: boolean
  statementTimeout: string
  totalTables: number
  rlsProtectedCount: number
  exposedWriteTables: string[]
  tables: TableRlsStatus[]
}

export interface DevOpsRuntimeInfo {
  nodeVersion: string
  environment: string
  uptimeSeconds: number
  memoryRssMb: number
  memoryHeapUsedMb: number
  securityHeadersEnabled: boolean
  redisRateLimitActive: boolean
}

export interface SecurityDevOpsReport {
  generatedAt: string
  securityScore: number
  dbAudit: DatabaseSecurityAudit
  firewall: FirewallRuntimeSnapshot
  persistedEvents: Array<{
    id: string
    eventType: string
    severity: string
    ipAddress: string
    path: string
    method: string
    reason: string
    createdAt: string
  }>
  stackHealth: StackHealthReport
  devops: DevOpsRuntimeInfo
}

const EXPECTED_PUBLIC_READ_TABLES = new Set([
  "categories",
  "cities",
  "pro_profiles",
  "services",
  "time_slots",
])

/**
 * Interroge directement le catalogue système PostgreSQL pour vérifier RLS, politiques et privilèges réels.
 */
export async function runLiveDatabaseSecurityAudit(): Promise<DatabaseSecurityAudit> {
  const checkedAt = new Date().toISOString()

  const [rlsRows, policyRows, grantRows, connRows] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{ table_name: string; rls_enabled: boolean }>>(
      `SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY c.relname`
    ),
    prisma.$queryRawUnsafe<Array<{ tablename: string; cnt: number }>>(
      `SELECT tablename, count(*)::int AS cnt
       FROM pg_policies
       WHERE schemaname = 'public'
       GROUP BY tablename`
    ),
    prisma.$queryRawUnsafe<
      Array<{ table_name: string; privilege_type: string }>
    >(
      `SELECT DISTINCT table_name, privilege_type
       FROM information_schema.role_table_grants
       WHERE table_schema = 'public'
         AND grantee IN ('anon', 'authenticated', 'PUBLIC')
       ORDER BY table_name, privilege_type`
    ),
    prisma.$queryRawUnsafe<Array<{ ssl: string; stmt_timeout: string }>>(
      `SELECT current_setting('ssl') AS ssl, current_setting('statement_timeout') AS stmt_timeout`
    ),
  ])

  const policyMap = new Map(policyRows.map((r) => [r.tablename, r.cnt]))
  const grantsMap = new Map<string, string[]>()
  for (const row of grantRows) {
    const existing = grantsMap.get(row.table_name) ?? []
    existing.push(row.privilege_type)
    grantsMap.set(row.table_name, existing)
  }

  const exposedWriteTables: string[] = []
  const tables: TableRlsStatus[] = rlsRows.map((row) => {
    const privs = grantsMap.get(row.table_name) ?? []
    const hasWrite = privs.some((p) => p !== "SELECT")
    const unexpectedSelect =
      privs.includes("SELECT") && !EXPECTED_PUBLIC_READ_TABLES.has(row.table_name)

    if (hasWrite) {
      exposedWriteTables.push(row.table_name)
    }

    const status: TableRlsStatus["status"] =
      !row.rls_enabled || hasWrite
        ? "critical"
        : unexpectedSelect
        ? "warning"
        : "secure"

    return {
      tableName: row.table_name,
      rlsEnabled: row.rls_enabled,
      policyCount: policyMap.get(row.table_name) ?? 0,
      anonPrivileges: privs,
      status,
    }
  })

  return {
    checkedAt,
    sslActive: connRows[0]?.ssl === "on",
    statementTimeout: connRows[0]?.stmt_timeout ?? "15s",
    totalTables: tables.length,
    rlsProtectedCount: tables.filter((t) => t.rlsEnabled).length,
    exposedWriteTables,
    tables,
  }
}

/**
 * Compile le rapport consolidé Sécurité, Coupe-Feu, DevOps & Uptime pour le portail Admin.
 */
export async function getSecurityDevOpsReport(): Promise<SecurityDevOpsReport> {
  const [dbAudit, firewall, stackHealth, persistedRows] = await Promise.all([
    runLiveDatabaseSecurityAudit(),
    getFirewallRuntimeSnapshot(),
    runStackHealthChecks(),
    prisma.securityEvent
      .findMany({
        orderBy: { createdAt: "desc" },
        take: 30,
      })
      .catch(() => []),
  ])

  const mem = process.memoryUsage()
  const devops: DevOpsRuntimeInfo = {
    nodeVersion: process.version,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
    uptimeSeconds: Math.floor(process.uptime()),
    memoryRssMb: Math.round(mem.rss / 1024 / 1024),
    memoryHeapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
    securityHeadersEnabled: true,
    redisRateLimitActive: Boolean(
      process.env.UPSTASH_REDIS_REST_URL?.trim() &&
        process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
    ),
  }

  // Calcul déterministe du score de posture sécurité (0..100)
  let score = 100
  const unprotectedTables = dbAudit.totalTables - dbAudit.rlsProtectedCount
  score -= unprotectedTables * 20
  score -= dbAudit.exposedWriteTables.length * 25
  if (!dbAudit.sslActive) score -= 15
  if (stackHealth.overallStatus === "down") score -= 20
  if (!devops.redisRateLimitActive) score -= 5
  const securityScore = Math.max(0, Math.min(100, score))

  return {
    generatedAt: new Date().toISOString(),
    securityScore,
    dbAudit,
    firewall,
    persistedEvents: persistedRows.map((e) => ({
      id: e.id,
      eventType: e.eventType,
      severity: e.severity,
      ipAddress: e.ipAddress,
      path: e.path,
      method: e.method,
      reason: e.reason,
      createdAt: e.createdAt.toISOString(),
    })),
    stackHealth,
    devops,
  }
}
