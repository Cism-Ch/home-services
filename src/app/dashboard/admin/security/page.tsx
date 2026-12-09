import { requireRole } from "@/server/auth-guard"
import { getSecurityDevOpsReport } from "@/lib/security-audit"
import { SecurityDashboardView } from "./security-dashboard-view"

export const dynamic = "force-dynamic"

export default async function AdminSecurityPage() {
  await requireRole(["admin"])
  const initialReport = await getSecurityDevOpsReport()
  return <SecurityDashboardView initialReport={initialReport} />
}
