# Module: Database & Persistence

> Anti-Bloat Rule: This module must NEVER exceed **80 lines**.

- [R-DB-01] Systematically validate input data using a schema validator (e.g., Zod) before any database write.
- [R-DB-02] Use a singleton client to prevent connection exhaustion on serverless runtimes.
- [R-DB-03] Never perform destructive, unindexed mutations on large datasets.
- [R-DB-04] Always isolate unique identifiers according to the database adapter specification.
- [R-DB-05] Supabase RLS & Pool Hardening: Always enable RLS and revoke `anon`/`authenticated`/`PUBLIC` privileges on ALL `public` tables including `_prisma_migrations`, enforce `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated`, and set `connectionTimeoutMillis`, `idleTimeoutMillis`, and `statement_timeout` on the `PrismaPg` pool.
- [R-DB-06] Live SQL Audit Verification: Before/after any RLS or migration change, verify live `pg_class.relrowsecurity` and `information_schema.role_table_grants` directly against PostgreSQL; on Windows PowerShell, run a scratch `.ts` file via `.\node_modules\.bin\tsx.cmd` instead of inline `-e` strings that mangle `$queryRawUnsafe`.
