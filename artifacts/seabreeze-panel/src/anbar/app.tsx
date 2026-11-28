import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { ErrorBoundary } from "@/components/error-boundary";
import { DepartmentNoAccess } from "@/components/sb/department-no-access";
import { SkeletonBlock } from "@/components/sb/ui";
import { useAuth } from "@/lib/auth";
import NotFound from "@/pages/not-found";
import { t } from "@/i18n";
import { BASE, WarehouseShell } from "./shell";

const CargoPage = lazy(() => import("./pages/cargo"));
const RequestsPage = lazy(() => import("./pages/requests"));
const ImportPage = lazy(() => import("./pages/import"));

function Fallback() {
  return (
    <div className="space-y-3" data-testid="page-loading">
      <SkeletonBlock className="h-10 w-[260px]" />
      <SkeletonBlock className="h-[320px]" />
    </div>
  );
}

function Boundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

/**
 * Mərkəzi Anbar department (v2.6) — everything lives under /anbar. Only the
 * roles with `warehouse.view` («Anbar müdiri», Admin, Super Admin) may enter;
 * every other role sees a locked card in the department window and the
 * no-access screen behind the address. They read the same cargo in
 * Tərəzi («Anbar müraciətləri»). An address outside the prefix while this
 * department is active is sent to «Yüklər».
 */
export default function WarehouseApp() {
  const { can } = useAuth();
  const [location, go] = useLocation();
  const allowed = can("warehouse.view");
  const outside = !location.startsWith(BASE);
  useEffect(() => {
    if (allowed && outside) go(BASE, { replace: true });
  }, [allowed, outside, go]);
  if (!allowed) return <DepartmentNoAccess title={t("wh.noAccess")} text={t("wh.noAccessText")} testId="screen-warehouse-no-access" />;
  if (outside) return null;

  return (
    <WarehouseShell>
      <Boundary>
        <Suspense fallback={<Fallback />}>
          <Switch>
            <Route path={BASE} component={CargoPage} />
            <Route path={`${BASE}/muracietler`} component={RequestsPage} />
            {can("warehouse.import") && <Route path={`${BASE}/idxal`} component={ImportPage} />}
            <Route path={`${BASE}/`}><Redirect to={BASE} replace /></Route>
            <Route component={NotFound} />
          </Switch>
        </Suspense>
      </Boundary>
    </WarehouseShell>
  );
}
