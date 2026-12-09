/**
 * Moteur Coupe-Feu Applicatif (WAF), Anti-DDoS & Anti-BruteForce (Sprint 19)
 *
 * Fonctionne en mode hybride :
 * - Persistance distribuée sur Upstash Redis lorsque configuré
 * - Secours mémoire LRU borné (fail-safe) lorsque Redis est absent ou injoignable
 *
 * Protège les routes publiques, l'authentification Better-Auth et les API critiques.
 */

import { getRedisClient } from "@/lib/redis"

export type FirewallVerdict =
  | { allowed: true }
  | {
      allowed: false
      status: 403 | 429 | 503
      eventType: "WAF_BLOCK" | "RATE_LIMIT" | "BRUTE_FORCE_LOCKOUT" | "LOCKDOWN_BLOCK"
      severity: "MEDIUM" | "HIGH" | "CRITICAL"
      reason: string
      retryAfterSeconds?: number
    }

export interface BlockedIpEntry {
  ip: string
  reason: string
  expiresAt: number
}

export interface FirewallRuntimeSnapshot {
  lockdownMode: boolean
  blockedIps: BlockedIpEntry[]
  recentMemoryEvents: Array<{
    id: string
    eventType: string
    severity: string
    ipAddress: string
    path: string
    method: string
    reason: string
    createdAt: string
  }>
  totalBlockedSinceBoot: number
}

const REDIS_LOCKDOWN_KEY = "hs:fw:lockdown"
const REDIS_JAIL_PREFIX = "hs:fw:jail:"
const REDIS_STRIKES_PREFIX = "hs:fw:strikes:"
const REDIS_WINDOW_PREFIX = "hs:fw:win:"

const MAX_MEMORY_KEYS = 2000
const MAX_RECENT_EVENTS = 60

interface WindowBucket {
  count: number
  resetAt: number
}

const globalFirewall = globalThis as unknown as {
  __hsFwWindows?: Map<string, WindowBucket>
  __hsFwJails?: Map<string, BlockedIpEntry>
  __hsFwStrikes?: Map<string, WindowBucket>
  __hsFwLockdown?: boolean
  __hsFwEvents?: FirewallRuntimeSnapshot["recentMemoryEvents"]
  __hsFwBlockedCount?: number
}

const memWindows = (globalFirewall.__hsFwWindows ??= new Map())
const memJails = (globalFirewall.__hsFwJails ??= new Map())
const memStrikes = (globalFirewall.__hsFwStrikes ??= new Map())
const memEvents = (globalFirewall.__hsFwEvents ??= [])

function pruneMapIfNeeded<T>(map: Map<string, T>) {
  if (map.size <= MAX_MEMORY_KEYS) return
  const keysToDrop = Array.from(map.keys()).slice(0, Math.floor(MAX_MEMORY_KEYS / 2))
  for (const k of keysToDrop) {
    map.delete(k)
  }
}

/**
 * Signatures WAF : bloque les scans automatisés, fuites de fichiers sensibles et sondes SQLi/XSS.
 */
const BLOCKED_PATH_PATTERNS: readonly RegExp[] = [
  /^\/\.env(\.|$)/i,
  /^\/\.git(\/|$)/i,
  /^\/\.htaccess/i,
  /^\/wp-(admin|login|content|includes)/i,
  /^\/xmlrpc\.php/i,
  /^\/phpmyadmin/i,
  /^\/adminer/i,
  /^\/cgi-bin\//i,
  /\.(php|asp|aspx|jsp|sql|bak|old|swp)$/i,
  /\.\.[/\\]/,
]

const BLOCKED_QUERY_PATTERNS: readonly RegExp[] = [
  /(\bunion\b[\s+]+select\b|\bdrop\b[\s+]+table\b|\binformation_schema\b)/i,
  /(<\s*script\b|javascript:|onerror\s*=|onload\s*=)/i,
  /(\/etc\/passwd|\bcmd\.exe\b|\bpowershell\b)/i,
]

/**
 * Extrait canoniquement l'IP cliente depuis les en-têtes proxy (Vercel / Cloudflare / Nginx).
 */
export function extractClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim()
  if (cfIp) return cfIp.slice(0, 64)

  const xff = headers.get("x-forwarded-for")
  if (xff) {
    const first = xff.split(",")[0]?.trim()
    if (first) return first.slice(0, 64)
  }

  const realIp = headers.get("x-real-ip")?.trim()
  if (realIp) return realIp.slice(0, 64)

  return "127.0.0.1"
}

export function isLoopbackIp(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1"
}

function recordMemoryEvent(entry: {
  eventType: string
  severity: string
  ipAddress: string
  path: string
  method: string
  reason: string
}) {
  globalFirewall.__hsFwBlockedCount = (globalFirewall.__hsFwBlockedCount ?? 0) + 1
  memEvents.unshift({
    id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    ...entry,
    createdAt: new Date().toISOString(),
  })
  if (memEvents.length > MAX_RECENT_EVENTS) {
    memEvents.length = MAX_RECENT_EVENTS
  }
}

/**
 * Incrémente un compteur de fenêtre glissante fixe (Redis si actif, sinon mémoire).
 */
async function incrementWindowCounter(
  bucketKey: string,
  windowSeconds: number
): Promise<{ count: number; retryAfterSeconds: number }> {
  const redis = getRedisClient()
  if (redis) {
    try {
      const key = `${REDIS_WINDOW_PREFIX}${bucketKey}`
      const count = await redis.incr(key)
      if (count === 1) {
        await redis.expire(key, windowSeconds)
      }
      return { count, retryAfterSeconds: windowSeconds }
    } catch {
      // Bascule transparente mémoire
    }
  }

  pruneMapIfNeeded(memWindows)
  const now = Date.now()
  const existing = memWindows.get(bucketKey)
  if (!existing || existing.resetAt <= now) {
    memWindows.set(bucketKey, { count: 1, resetAt: now + windowSeconds * 1000 })
    return { count: 1, retryAfterSeconds: windowSeconds }
  }
  existing.count += 1
  return {
    count: existing.count,
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  }
}

async function isIpJailed(ip: string): Promise<BlockedIpEntry | null> {
  const now = Date.now()
  const memEntry = memJails.get(ip)
  if (memEntry) {
    if (memEntry.expiresAt > now) return memEntry
    memJails.delete(ip)
  }

  const redis = getRedisClient()
  if (redis) {
    try {
      const raw = await redis.get<string>(`${REDIS_JAIL_PREFIX}${ip}`)
      if (raw) {
        return {
          ip,
          reason: String(raw),
          expiresAt: now + 15 * 60 * 1000,
        }
      }
    } catch {
      // Ignore
    }
  }
  return null
}

/**
 * Verrouille temporairement une IP (coupe-feu anti-brute-force / anti-DDoS).
 */
export async function jailIpAddress(
  ip: string,
  reason: string,
  durationSeconds = 900
): Promise<void> {
  const expiresAt = Date.now() + durationSeconds * 1000
  pruneMapIfNeeded(memJails)
  memJails.set(ip, { ip, reason, expiresAt })

  const redis = getRedisClient()
  if (redis) {
    try {
      await redis.set(`${REDIS_JAIL_PREFIX}${ip}`, reason, { ex: durationSeconds })
    } catch {
      // Ignore
    }
  }
}

/**
 * Débloque manuellement une IP depuis le tableau de bord Admin Sécurité.
 */
export async function unjailIpAddress(ip: string): Promise<void> {
  memJails.delete(ip)
  memStrikes.delete(ip)
  const redis = getRedisClient()
  if (redis) {
    try {
      await redis.del(`${REDIS_JAIL_PREFIX}${ip}`, `${REDIS_STRIKES_PREFIX}${ip}`)
    } catch {
      // Ignore
    }
  }
}

/**
 * Active ou désactive le mode Coupe-Feu d'urgence (durcit les seuils de 60%).
 */
export async function setFirewallLockdownMode(enabled: boolean): Promise<void> {
  globalFirewall.__hsFwLockdown = enabled
  const redis = getRedisClient()
  if (redis) {
    try {
      if (enabled) {
        await redis.set(REDIS_LOCKDOWN_KEY, "1", { ex: 60 * 60 * 6 })
      } else {
        await redis.del(REDIS_LOCKDOWN_KEY)
      }
    } catch {
      // Ignore
    }
  }
}

export async function isFirewallLockdownActive(): Promise<boolean> {
  if (globalFirewall.__hsFwLockdown) return true
  const redis = getRedisClient()
  if (redis) {
    try {
      const val = await redis.get<string>(REDIS_LOCKDOWN_KEY)
      return val === "1"
    } catch {
      return false
    }
  }
  return false
}

async function registerBruteForceStrike(ip: string, reason: string): Promise<boolean> {
  const strikeWindowSec = 600
  const maxStrikes = 3

  const redis = getRedisClient()
  if (redis) {
    try {
      const strikes = await redis.incr(`${REDIS_STRIKES_PREFIX}${ip}`)
      if (strikes === 1) {
        await redis.expire(`${REDIS_STRIKES_PREFIX}${ip}`, strikeWindowSec)
      }
      if (strikes >= maxStrikes) {
        await jailIpAddress(ip, reason, 900)
        return true
      }
      return false
    } catch {
      // Fallback mémoire
    }
  }

  pruneMapIfNeeded(memStrikes)
  const now = Date.now()
  const existing = memStrikes.get(ip)
  if (!existing || existing.resetAt <= now) {
    memStrikes.set(ip, { count: 1, resetAt: now + strikeWindowSec * 1000 })
    return false
  }
  existing.count += 1
  if (existing.count >= maxStrikes) {
    await jailIpAddress(ip, reason, 900)
    return true
  }
  return false
}

/**
 * Évalue une requête entrante contre le WAF, le coupe-feu anti-DDoS et l'anti-brute-force.
 */
export async function evaluatePerimeterFirewall(params: {
  ip: string
  pathname: string
  search: string
  method: string
}): Promise<FirewallVerdict> {
  const { ip, pathname, search, method } = params

  // 1. WAF : Blocage immédiat des chemins scanners / traversal / injections
  for (const pattern of BLOCKED_PATH_PATTERNS) {
    if (pattern.test(pathname)) {
      const reason = `Chemin bloqué par le WAF (${pathname.slice(0, 60)})`
      recordMemoryEvent({
        eventType: "WAF_BLOCK",
        severity: "HIGH",
        ipAddress: ip,
        path: pathname,
        method,
        reason,
      })
      return {
        allowed: false,
        status: 403,
        eventType: "WAF_BLOCK",
        severity: "HIGH",
        reason,
      }
    }
  }

  if (search) {
    let decodedSearch = search
    try {
      decodedSearch = decodeURIComponent(search)
    } catch {
      // Conserve brut
    }
    for (const pattern of BLOCKED_QUERY_PATTERNS) {
      if (pattern.test(decodedSearch)) {
        const reason = "Signature d'injection SQL/XSS détectée dans la requête"
        recordMemoryEvent({
          eventType: "WAF_BLOCK",
          severity: "CRITICAL",
          ipAddress: ip,
          path: pathname,
          method,
          reason,
        })
        return {
          allowed: false,
          status: 403,
          eventType: "WAF_BLOCK",
          severity: "CRITICAL",
          reason,
        }
      }
    }
  }

  // Exemptions : webhooks signés cryptographiquement et lectures de session GET
  if (
    pathname === "/api/webhooks/paystack" ||
    pathname === "/api/queues/follow-up" ||
    (pathname === "/api/auth/get-session" && method === "GET")
  ) {
    return { allowed: true }
  }

  // Ne bloque pas le loopback local en DDoS général (préserve les suites E2E multi-viewports)
  const loopback = isLoopbackIp(ip)

  // 2. Vérification de la prison IP (coupe-feu anti-brute-force / anti-DDoS)
  if (!loopback) {
    const jailed = await isIpJailed(ip)
    if (jailed) {
      const retryAfterSeconds = Math.max(
        30,
        Math.ceil((jailed.expiresAt - Date.now()) / 1000)
      )
      return {
        allowed: false,
        status: 429,
        eventType: "BRUTE_FORCE_LOCKOUT",
        severity: "HIGH",
        reason: jailed.reason,
        retryAfterSeconds,
      }
    }
  }

  const lockdown = await isFirewallLockdownActive()
  const multiplier = lockdown ? 0.4 : 1

  // 3. Anti-Brute-Force strict sur les mutations d'authentification
  const isAuthMutation =
    method === "POST" &&
    (pathname.startsWith("/api/auth/sign-in") ||
      pathname.startsWith("/api/auth/sign-up") ||
      pathname.startsWith("/api/auth/request-password-reset") ||
      pathname.startsWith("/api/auth/forget-password") ||
      pathname.startsWith("/api/auth/reset-password"))

  if (isAuthMutation && !loopback) {
    const authMax = Math.max(4, Math.floor(15 * multiplier))
    const { count, retryAfterSeconds } = await incrementWindowCounter(
      `auth:${ip}`,
      60
    )
    if (count > authMax) {
      const reason = `Trop de tentatives d'authentification (${count}/${authMax} req/min)`
      const jailedNow = await registerBruteForceStrike(
        ip,
        "Verrouillage temporaire anti-brute-force (15 min)"
      )
      recordMemoryEvent({
        eventType: jailedNow ? "BRUTE_FORCE_LOCKOUT" : "RATE_LIMIT",
        severity: jailedNow ? "CRITICAL" : "HIGH",
        ipAddress: ip,
        path: pathname,
        method,
        reason,
      })
      return {
        allowed: false,
        status: 429,
        eventType: jailedNow ? "BRUTE_FORCE_LOCKOUT" : "RATE_LIMIT",
        severity: jailedNow ? "CRITICAL" : "HIGH",
        reason,
        retryAfterSeconds,
      }
    }
  }

  // 4. Anti-DDoS périmétrique par IP (API vs pages publiques)
  if (!loopback) {
    const isApi = pathname.startsWith("/api/")
    const baseLimit = isApi ? 45 : 150
    const maxReq = Math.max(15, Math.floor(baseLimit * multiplier))
    const bucket = isApi ? `api:${ip}` : `web:${ip}`
    const { count, retryAfterSeconds } = await incrementWindowCounter(bucket, 60)

    if (count > maxReq) {
      const reason = `Seuil anti-DDoS dépassé (${count}/${maxReq} req/min sur ${isApi ? "API" : "Web"})`
      if (count > maxReq * 2) {
        await jailIpAddress(ip, "Blocage coupe-feu anti-DDoS (rafale anormale)", 900)
      }
      recordMemoryEvent({
        eventType: lockdown ? "LOCKDOWN_BLOCK" : "RATE_LIMIT",
        severity: "HIGH",
        ipAddress: ip,
        path: pathname,
        method,
        reason,
      })
      return {
        allowed: false,
        status: 429,
        eventType: lockdown ? "LOCKDOWN_BLOCK" : "RATE_LIMIT",
        severity: "HIGH",
        reason,
        retryAfterSeconds,
      }
    }
  }

  return { allowed: true }
}

/**
 * Retourne l'instantané temps réel du coupe-feu pour le Dashboard Admin Sécurité.
 */
export async function getFirewallRuntimeSnapshot(): Promise<FirewallRuntimeSnapshot> {
  const now = Date.now()
  const activeJails: BlockedIpEntry[] = []
  for (const [ip, entry] of memJails.entries()) {
    if (entry.expiresAt > now) {
      activeJails.push(entry)
    } else {
      memJails.delete(ip)
    }
  }

  return {
    lockdownMode: await isFirewallLockdownActive(),
    blockedIps: activeJails,
    recentMemoryEvents: [...memEvents],
    totalBlockedSinceBoot: globalFirewall.__hsFwBlockedCount ?? 0,
  }
}
