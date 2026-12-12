import { useEffect, type ReactNode } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { ErrorBoundary } from "@/components/error-boundary";
import { DepartmentNoAccess } from "@/components/sb/department-no-access";
import { routePage } from "@/lib/route-page";
import { useAuth } from "@/lib/auth";
import NotFound from "@/pages/not-found";
import { t } from "@/i18n";
import { BASE, TransportShell } from "./shell";

import Dashboard from "./pages/dashboard";
const Machines = routePage(() => import("./pages/machines"), "/neqliyyat/texnika");
const Orders = routePage(() => import("./pages/orders"), "/neqliyyat/sifarisler");
const Hours = routePage(() => import("./pages/hours"), "/neqliyyat/saatlar");
const Reports = routePage(() => import("./pages/reports"), "/neqliyyat/hesabatlar");

function Boundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

/**
 * Nəqliyyat (transport) department — everything lives under /neqliyyat.
 * A URL outside that prefix while this department is active (e.g. a stale
 * bookmark into the weighbridge panel) is sent to the transport dashboard.
 * Only roles with `transport.view` (Admin, Rəhbər, Üst Rəhbər, Super Admin)
 * may enter; the department cards show everyone else a locked card.
 */
export default function TransportApp() {
  const { can } = useAuth();
  const [location, go] = useLocation();
  const outside = !location.startsWith(BASE);
  useEffect(() => {
    if (outside) go(BASE, { replace: true });
  }, [outside, go]);
  if (!can("transport.view")) return <DepartmentNoAccess title={t("tr.noAccess")} testId="screen-transport-no-access" />;
  if (outside) return null;

  return (
    <TransportShell>
      <Boundary>
        <Switch>
          <Route path={BASE} component={Dashboard} />
          <Route path={`${BASE}/`}><Redirect to={BASE} replace /></Route>
          <Route path={`${BASE}/texnika`} component={Machines} />
          <Route path={`${BASE}/sifarisler`} component={Orders} />
          <Route path={`${BASE}/saatlar`} component={Hours} />
          <Route path={`${BASE}/hesabatlar`} component={Reports} />
          <Route component={NotFound} />
        </Switch>
      </Boundary>
    </TransportShell>
  );
}
