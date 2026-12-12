import { useEffect, type ReactNode } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { ErrorBoundary } from "@/components/error-boundary";
import { DepartmentNoAccess } from "@/components/sb/department-no-access";
import { routePage } from "@/lib/route-page";
import { useAuth } from "@/lib/auth";
import NotFound from "@/pages/not-found";
import { t } from "@/i18n";
import { BASE, isHaulingLeadership } from "./shared";
import { HaulingShell } from "./shell";
import { isLeadershipHiddenSection } from "@/lib/leadership";

import Dashboard from "./pages/dashboard";
const Receipts = routePage(() => import("./pages/receipts"), "/dasinma/cekler");
const Shifts = routePage(() => import("./pages/shifts"), "/dasinma/novbeler");
const Overview = routePage(() => import("./pages/overview"), "/dasinma/hesabatlar");
const ReportDetail = routePage(() => import("./pages/report-detail"), "/dasinma/hesabatlar/detalli");
const ContractorSummary = routePage(() => import("./pages/contractors/summary"), "/dasinma/podratci");
const ContractorRows = routePage(() => import("./pages/contractors/rows"), "/dasinma/podratci/setirler");
const ContractorImport = routePage(() => import("./pages/contractors/import"), "/dasinma/podratci/idxal");
const HistoryImport = routePage(() => import("@/pages/imports").then((m) => ({ default: m.HaulingImports })), "/dasinma/tarixi-idxal");
const Reviews = routePage(() => import("./pages/reviews"), "/dasinma/yoxlama");
const Daily = routePage(() => import("@/pages/daily"), "/dasinma/gundelik-icmal");

function Boundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function Guard({ perm, children }: { perm: string; children: ReactNode }) {
  const { can } = useAuth();
  return can(perm) ? <>{children}</> : <NotFound />;
}

/**
 * Daşınma department — everything lives under /dasinma: the unloading data
 * read from its source (view only) and the contractor report files.
 * A URL outside that prefix while this department is active is sent to the
 * hauling dashboard, mirroring the transport department behaviour.
 */
export default function HaulingApp() {
  const { can, session } = useAuth();
  const leadership = isHaulingLeadership(session.user.role);
  const [location, go] = useLocation();
  const outside = !location.startsWith(BASE);
  useEffect(() => {
    if (outside) go(BASE, { replace: true });
  }, [outside, go]);
  if (!can("hauling.view")) return <DepartmentNoAccess title={t("hl.noAccess")} testId="screen-hauling-no-access" />;
  if (outside) return null;

  return (
    <HaulingShell>
      <Boundary>
        <Switch>
          <Route path={BASE} component={Dashboard} />
          <Route path={`${BASE}/`}><Redirect to={BASE} replace /></Route>
          <Route path={`${BASE}/cekler`}>{leadership ? <Redirect to={BASE} replace /> : <Receipts />}</Route>
          <Route path={`${BASE}/novbeler`} component={Shifts} />
          <Route path={`${BASE}/hesabatlar`}>{leadership ? <Redirect to={BASE} replace /> : <Overview />}</Route>
          <Route path={`${BASE}/hesabatlar/detalli`} component={ReportDetail} />
          <Route path={`${BASE}/gundelik-icmal`} component={Daily} />
          <Route path={`${BASE}/podratci`}>{isLeadershipHiddenSection(session.user.role, "hauling", `${BASE}/podratci`) ? <Redirect to={BASE} replace /> : <ContractorSummary />}</Route>
          <Route path={`${BASE}/podratci/setirler`}>{isLeadershipHiddenSection(session.user.role, "hauling", `${BASE}/podratci/setirler`) ? <Redirect to={BASE} replace /> : <ContractorRows />}</Route>
          <Route path={`${BASE}/podratci/idxal`}>
            <Guard perm="hauling.manage"><ContractorImport /></Guard>
          </Route>
          <Route path={`${BASE}/tarixi-idxal`}>
            <Guard perm="hauling.manage"><HistoryImport /></Guard>
          </Route>
          <Route path={`${BASE}/yoxlama`}>
            <Guard perm="hauling.manage"><Reviews /></Guard>
          </Route>
          <Route component={NotFound} />
        </Switch>
      </Boundary>
    </HaulingShell>
  );
}
