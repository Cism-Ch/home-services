"use client"

import { useState } from "react"
import Link from "next/link"
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Cpu,
  Database,
  Flame,
  Lock,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  XCircle,
} from "lucide-react"
import { AnimatedCounter } from "@/components/motion/animated-counter"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { notify } from "@/lib/notifications"
import type { SecurityDevOpsReport } from "@/lib/security-audit"
import type { ServiceHealthStatus } from "@/lib/stack-health"

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  if (hrs > 0) return `${hrs}h ${mins}m`
  if (mins > 0) return `${mins}m ${secs}s`
  return `${secs}s`
}

function getProbeBadge(status: ServiceHealthStatus) {
  switch (status) {
    case "operational":
      return <Badge variant="success">Opérationnel</Badge>
    case "degraded":
      return <Badge variant="warning">Dégradé</Badge>
    case "unconfigured":
      return <Badge variant="secondary">Non configuré</Badge>
    case "down":
      return <Badge variant="destructive">Indisponible</Badge>
  }
}

function getSeverityBadge(severity: string) {
  switch (severity) {
    case "CRITICAL":
      return <Badge variant="destructive">Critique</Badge>
    case "HIGH":
      return <Badge variant="warning">Élevée</Badge>
    case "LOW":
      return <Badge variant="secondary">Info</Badge>
    default:
      return <Badge variant="outline">Moyenne</Badge>
  }
}

export function SecurityDashboardView({
  initialReport,
}: {
  initialReport: SecurityDevOpsReport
}) {
  const [report, setReport] = useState<SecurityDevOpsReport>(initialReport)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [manualIp, setManualIp] = useState("")
  const [manualReason, setManualReason] = useState("")

  const handleRefresh = async () => {
    setIsRefreshing(true)
    try {
      const res = await fetch("/api/admin/security", { cache: "no-store" })
      const payload = (await res.json()) as {
        data: SecurityDevOpsReport | null
        error: string | null
      }
      if (!res.ok || !payload.data) {
        notify.error(payload.error || "Impossible d'actualiser l'audit sécurité.")
        return
      }
      setReport(payload.data)
      notify.success("Audit Sécurité, RLS & DevOps actualisé.", {
        id: "admin-sec-refresh",
        description: `Score posture : ${payload.data.securityScore}/100.`,
      })
    } catch {
      notify.error("Erreur réseau lors de l'actualisation.")
    } finally {
      setIsRefreshing(false)
    }
  }

  const sendControlAction = async (
    body: Record<string, unknown>,
    successMsg: string
  ) => {
    setIsMutating(true)
    try {
      const res = await fetch("/api/admin/security", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const payload = (await res.json()) as {
        data: SecurityDevOpsReport | null
        error: string | null
      }
      if (!res.ok || !payload.data) {
        notify.error(payload.error || "Échec de l'action de sécurité.")
        return false
      }
      setReport(payload.data)
      notify.success(successMsg, { id: "admin-sec-action" })
      return true
    } catch {
      notify.error("Erreur réseau lors de l'envoi de la commande.")
      return false
    } finally {
      setIsMutating(false)
    }
  }

  const handleToggleLockdown = async (enabled: boolean) => {
    await sendControlAction(
      { action: "toggle_lockdown", enabled },
      enabled
        ? "Mode Coupe-Feu renforcé activé (seuils anti-DDoS réduits de 60%)."
        : "Mode Coupe-Feu renforcé désactivé."
    )
  }

  const handleManualJail = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!manualIp.trim()) return
    const ok = await sendControlAction(
      {
        action: "jail_ip",
        ip: manualIp.trim(),
        reason: manualReason.trim() || undefined,
      },
      `IP ${manualIp.trim()} bloquée pour 15 minutes.`
    )
    if (ok) {
      setManualIp("")
      setManualReason("")
    }
  }

  const handleUnjail = async (ip: string) => {
    await sendControlAction(
      { action: "unjail_ip", ip },
      `IP ${ip} débloquée.`
    )
  }

  const combinedEvents = [
    ...report.firewall.recentMemoryEvents,
    ...report.persistedEvents,
  ].slice(0, 40)

  const securityHeadersChecklist = [
    { label: "Content-Security-Policy (CSP)", ok: true },
    { label: "Strict-Transport-Security (HSTS 2 ans)", ok: true },
    { label: "X-Frame-Options: DENY", ok: true },
    { label: "X-Content-Type-Options: nosniff", ok: true },
    { label: "Permissions-Policy stricte", ok: true },
    { label: "X-Powered-By supprimé", ok: true },
  ]

  return (
    <div className="space-y-6 min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <Button asChild variant="ghost" size="sm" className="-ml-2 mb-1 gap-1.5">
            <Link href="/dashboard/admin">
              <ArrowLeft className="h-4 w-4" />
              Gouvernance
            </Link>
          </Button>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
            <ShieldAlert className="h-7 w-7 text-[hsl(var(--brand))] shrink-0" />
            <span className="break-words">Sécurité, DevOps &amp; Uptime</span>
          </h1>
          <p className="text-sm sm:text-base text-muted-foreground mt-1">
            Supervision live des politiques RLS PostgreSQL, du coupe-feu anti-DDoS / anti-brute-force et de la santé du stack.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={isRefreshing}
          className="gap-2 w-full sm:w-auto shrink-0"
        >
          <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />
          {isRefreshing ? "Audit en cours..." : "Relancer l'audit complet"}
        </Button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 min-w-0">
        <Card className="min-w-0">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Posture Sécurité</CardTitle>
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-extrabold gradient-brand">
              <AnimatedCounter value={report.securityScore} suffix=" / 100" />
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              SSL DB {report.dbAudit.sslActive ? "actif" : "inactif"} •{" "}
              {report.dbAudit.exposedWriteTables.length} fuite écriture
            </p>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Tables RLS Supabase</CardTitle>
            <Database className="h-4 w-4 text-[hsl(var(--brand))] shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-extrabold tabular-nums">
              {report.dbAudit.rlsProtectedCount} / {report.dbAudit.totalTables}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Timeout SQL : {report.dbAudit.statementTimeout}
            </p>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Coupe-Feu &amp; WAF</CardTitle>
            <Flame className="h-4 w-4 text-amber-500 shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-extrabold tabular-nums">
                {report.firewall.totalBlockedSinceBoot}
              </span>
              <Badge
                variant={report.firewall.lockdownMode ? "destructive" : "success"}
              >
                {report.firewall.lockdownMode ? "Lockdown" : "Actif"}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {report.firewall.blockedIps.length} IP(s) en quarantaine
            </p>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium">Stack &amp; Runtime</CardTitle>
            <Activity className="h-4 w-4 text-blue-600 shrink-0" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-extrabold tabular-nums">
              {report.stackHealth.operationalCount} / {report.stackHealth.totalCount}
            </div>
            <p className="text-xs text-muted-foreground mt-1 tabular-nums">
              {report.devops.nodeVersion} • {report.devops.memoryRssMb} Mo RAM •{" "}
              {formatUptime(report.devops.uptimeSeconds)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Tabs */}
      <Tabs defaultValue="rls" className="w-full min-w-0">
        <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 p-1 lg:w-fit">
          <TabsTrigger value="rls">
            Base de Données &amp; RLS ({report.dbAudit.totalTables})
          </TabsTrigger>
          <TabsTrigger value="firewall">
            Coupe-Feu, Anti-DDoS &amp; Brute-Force ({combinedEvents.length})
          </TabsTrigger>
          <TabsTrigger value="devops">
            DevOps &amp; Uptime Stack ({report.stackHealth.operationalCount}/
            {report.stackHealth.totalCount})
          </TabsTrigger>
        </TabsList>

        <div className="mt-5 space-y-5">
          {/* TAB 1: DB & RLS */}
          <TabsContent value="rls" className="space-y-4">
            <Card className="min-w-0 overflow-hidden">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lock className="h-5 w-5 text-[hsl(var(--brand))]" />
                  Audit Live Row-Level Security (PostgreSQL / Supabase)
                </CardTitle>
                <CardDescription>
                  Vérification en direct des catalogues système (`pg_class`, `pg_policies`, `role_table_grants`). Seules les 5 tables catalogue publiques disposent d&apos;un accès `SELECT` strictement encadré.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
                  {report.dbAudit.tables.map((tbl) => (
                    <div
                      key={tbl.tableName}
                      className="rounded-xl border border-border/60 bg-card/70 p-3.5 flex flex-wrap items-center justify-between gap-2 min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-mono text-sm font-bold truncate">
                          public.{tbl.tableName}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {tbl.policyCount} politique(s) • Privilèges anon :{" "}
                          <span className="font-mono">
                            {tbl.anonPrivileges.length > 0
                              ? tbl.anonPrivileges.join(", ")
                              : "Aucun (verrouillé)"}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge variant={tbl.rlsEnabled ? "success" : "destructive"}>
                          {tbl.rlsEnabled ? "RLS ON" : "RLS OFF"}
                        </Badge>
                        {tbl.status === "critical" && (
                          <XCircle className="h-4 w-4 text-destructive" />
                        )}
                        {tbl.status === "warning" && (
                          <AlertTriangle className="h-4 w-4 text-amber-500" />
                        )}
                        {tbl.status === "secure" && (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 2: FIREWALL & ANTI-DDOS */}
          <TabsContent value="firewall" className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
              {/* Emergency Lockdown Control */}
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Flame className="h-5 w-5 text-[hsl(var(--brand))]" />
                    Coupe-Feu d&apos;Urgence (Lockdown)
                  </CardTitle>
                  <CardDescription>
                    En cas d&apos;attaque DDoS ou de rafale anormale, activez le mode renforcé pour réduire immédiatement de 60 % tous les quotas IP sur les routes Web, Auth et API.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between gap-3 rounded-xl border p-4 bg-muted/30">
                    <div className="space-y-0.5 min-w-0">
                      <Label
                        htmlFor="lockdown-switch"
                        className="text-sm font-bold cursor-pointer"
                      >
                        Mode Coupe-Feu renforcé
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {report.firewall.lockdownMode
                          ? "Actif : seuils stricts appliqués sur le périmètre."
                          : "Veille normale : WAF + anti-brute-force (15 req/min auth) actifs."}
                      </p>
                    </div>
                    <Switch
                      id="lockdown-switch"
                      checked={report.firewall.lockdownMode}
                      disabled={isMutating}
                      onCheckedChange={(v) => void handleToggleLockdown(v)}
                    />
                  </div>

                  {/* Manual IP Jail Form */}
                  <form onSubmit={handleManualJail} className="space-y-2.5 pt-2 border-t">
                    <Label htmlFor="manual-ip" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Mettre une IP en quarantaine (15 min)
                    </Label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        id="manual-ip"
                        placeholder="Ex: 203.0.113.42"
                        value={manualIp}
                        onChange={(e) => setManualIp(e.target.value)}
                      />
                      <Input
                        placeholder="Motif (optionnel)"
                        value={manualReason}
                        onChange={(e) => setManualReason(e.target.value)}
                      />
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      variant="destructive"
                      disabled={isMutating || !manualIp.trim()}
                      className="gap-1.5"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Bloquer cette IP
                    </Button>
                  </form>
                </CardContent>
              </Card>

              {/* Jailed IPs */}
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle className="text-base">
                    IPs en quarantaine ({report.firewall.blockedIps.length})
                  </CardTitle>
                  <CardDescription>
                    Adresses temporairement bloquées par le coupe-feu anti-brute-force ou par décision administrateur.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {report.firewall.blockedIps.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-8 rounded-xl border border-dashed">
                      Aucune adresse IP actuellement en quarantaine.
                    </p>
                  ) : (
                    report.firewall.blockedIps.map((entry) => (
                      <div
                        key={entry.ip}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 bg-destructive/5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-sm font-bold truncate">
                            {entry.ip}
                          </p>
                          <p className="text-xs text-muted-foreground break-words">
                            {entry.reason}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isMutating}
                          onClick={() => void handleUnjail(entry.ip)}
                          className="gap-1.5 shrink-0"
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          Débloquer
                        </Button>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Security Events Log */}
            <Card className="min-w-0 overflow-hidden">
              <CardHeader>
                <CardTitle className="text-base">
                  Journal des événements Sécurité &amp; Coupe-Feu
                </CardTitle>
                <CardDescription>
                  Tentatives bloquées par le WAF, dépassements anti-DDoS et actions d&apos;administration.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {combinedEvents.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8 rounded-xl border border-dashed">
                    Aucun incident de sécurité enregistré pour le moment.
                  </p>
                ) : (
                  combinedEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-xl border border-border/60 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {getSeverityBadge(ev.severity)}
                          <Badge variant="outline" className="font-mono text-[11px]">
                            {ev.eventType}
                          </Badge>
                          <span className="font-mono text-xs text-muted-foreground">
                            {ev.ipAddress}
                          </span>
                          <span className="font-mono text-xs text-foreground">
                            {ev.method} {ev.path}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-muted-foreground [overflow-wrap:anywhere]">
                          {ev.reason}
                        </p>
                      </div>
                      <span className="text-xs text-muted-foreground tabular-nums shrink-0">
                        {new Date(ev.createdAt).toLocaleString("fr-FR")}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 3: DEVOPS & UPTIME */}
          <TabsContent value="devops" className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
              {report.stackHealth.probes.map((probe) => (
                <Card key={probe.id} className="flex flex-col h-full min-w-0 overflow-hidden">
                  <CardHeader className="pb-3 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <CardTitle className="text-base leading-snug break-words">
                          {probe.name}
                        </CardTitle>
                        <CardDescription className="text-xs">
                          {probe.category}
                        </CardDescription>
                      </div>
                      <div className="shrink-0">{getProbeBadge(probe.status)}</div>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-1 space-y-2 text-sm min-w-0">
                    <p className="text-foreground/90 [overflow-wrap:anywhere]">
                      {probe.message}
                    </p>
                    {probe.hint && (
                      <p className="text-xs text-muted-foreground rounded-lg bg-muted/50 border p-2.5 [overflow-wrap:anywhere]">
                        {probe.hint}
                      </p>
                    )}
                    <div className="flex items-center justify-between pt-2 border-t border-border/50 text-xs text-muted-foreground">
                      <span>Latence</span>
                      <span className="font-mono font-semibold text-foreground tabular-nums">
                        {probe.latencyMs !== null
                          ? `${probe.latencyMs} ms`
                          : "Config uniquement"}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Cpu className="h-4 w-4 text-[hsl(var(--brand))]" />
                    Métriques Runtime DevOps
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Environnement</span>
                    <span className="font-mono font-semibold">
                      {report.devops.environment}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Runtime Node.js</span>
                    <span className="font-mono font-semibold">
                      {report.devops.nodeVersion}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Uptime processus</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatUptime(report.devops.uptimeSeconds)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Mémoire RSS / Heap</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {report.devops.memoryRssMb} Mo / {report.devops.memoryHeapUsedMb} Mo
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Backend Rate-Limit</span>
                    <span className="font-semibold">
                      {report.devops.redisRateLimitActive
                        ? "Upstash Redis distribué"
                        : "Secours mémoire LRU borné"}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Server className="h-4 w-4 text-[hsl(var(--brand))]" />
                    En-têtes HTTP de Sécurité Actifs
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {securityHeadersChecklist.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs font-medium"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      <span className="break-words">{item.label}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  )
}
