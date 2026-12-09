-- Sprint 19 Security Audit Remediation:
-- 1. Lock down Prisma's internal migration history table against PostgREST anon/authenticated access (P0 fix).
ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."_prisma_migrations" FROM anon, authenticated, PUBLIC;

-- 2. Prevent any future public table from automatically granting privileges to anon/authenticated.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- 3. Create persistent security_events table for Firewall / Anti-DDoS / Anti-BruteForce telemetry.
CREATE TABLE IF NOT EXISTS public."security_events" (
  "id" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'MEDIUM',
  "ipAddress" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "method" TEXT NOT NULL DEFAULT 'GET',
  "reason" TEXT NOT NULL,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "security_events_createdAt_idx" ON public."security_events"("createdAt");
CREATE INDEX IF NOT EXISTS "security_events_eventType_createdAt_idx" ON public."security_events"("eventType", "createdAt");
CREATE INDEX IF NOT EXISTS "security_events_ipAddress_createdAt_idx" ON public."security_events"("ipAddress", "createdAt");

-- 4. Strictly lock down security_events via RLS + privilege revocation (server-side postgres only).
ALTER TABLE public."security_events" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."security_events" FROM anon, authenticated, PUBLIC;
