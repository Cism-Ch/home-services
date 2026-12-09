import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getSessionCookie } from "better-auth/cookies"
import {
  evaluatePerimeterFirewall,
  extractClientIp,
} from "@/lib/security-firewall"

/**
 * Routes necessitant une authentification obligatoire
 */
const PROTECTED_PREFIXES = ["/dashboard"]

/**
 * Routes reservees aux visiteurs non authentifies
 */
const AUTH_PAGES = ["/login", "/register", "/forgot-password", "/reset-password"]

/**
 * Proxy Next.js 16 :
 * 1. Coupe-feu perimetrique (WAF, anti-DDoS, anti-brute-force) sur pages & /api/*
 * 2. Controle optimiste du cookie de session Better-Auth sur /dashboard/*
 * 3. Assainissement anti Open Redirect (CWE-601)
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const clientIp = extractClientIp(request.headers)

  // 1. Coupe-feu perimetrique (WAF, anti-DDoS & anti-brute-force)
  const verdict = await evaluatePerimeterFirewall({
    ip: clientIp,
    pathname,
    search,
    method: request.method,
  })

  if (!verdict.allowed) {
    const headers: Record<string, string> = {
      "X-Firewall-Action": verdict.eventType,
      "Cache-Control": "no-store",
    }
    if (verdict.retryAfterSeconds) {
      headers["Retry-After"] = String(verdict.retryAfterSeconds)
    }

    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        {
          error: verdict.reason,
          code: verdict.eventType,
        },
        { status: verdict.status, headers }
      )
    }

    return new NextResponse(verdict.reason, {
      status: verdict.status,
      headers: {
        ...headers,
        "Content-Type": "text/plain; charset=utf-8",
      },
    })
  }

  // Les routes /api/* sont laissees a leurs handlers (RBAC + verification de signatures)
  if (pathname.startsWith("/api/")) {
    return NextResponse.next()
  }

  const sessionToken = getSessionCookie(request)
  const isAuthenticated = Boolean(sessionToken)

  // 2. Protection des routes protegees (/dashboard/*)
  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  )
  if (isProtected && !isAuthenticated) {
    // Sanitisation contre Open Redirect (CWE-601) : autorise uniquement les chemins relatifs internes
    const isValidRelative =
      pathname.startsWith("/") &&
      !pathname.startsWith("//") &&
      !pathname.includes("\\")
    const callbackUrl = isValidRelative ? pathname : "/dashboard/client"

    const loginUrl = new URL("/login", request.url)
    loginUrl.searchParams.set("callbackUrl", callbackUrl)
    return NextResponse.redirect(loginUrl)
  }

  // 3. Redirection des utilisateurs deja connectes sur les pages d'auth
  const isAuthPage = AUTH_PAGES.some((page) => pathname === page)
  if (isAuthPage && isAuthenticated) {
    return NextResponse.redirect(new URL("/dashboard", request.url))
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    /*
     * Match toutes les routes (y compris /api/*) sauf :
     * - _next/static (fichiers statiques)
     * - _next/image (optimisation images)
     * - images/*, favicon.ico, sitemap.xml, robots.txt
     */
    "/((?!_next/static|_next/image|images/|favicon.ico|sitemap.xml|robots.txt).*)",
  ],
}
