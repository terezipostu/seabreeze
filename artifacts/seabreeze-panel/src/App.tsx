import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { AuthProvider, useAuth } from '@/lib/auth';
import { isLeadershipHiddenSection } from '@/lib/leadership';
import { DepartmentProvider, readStoredDepartment, useDepartment } from '@/lib/department';
import { useOnline } from '@/lib/offline/hooks';
import { newerVersionReady } from '@/lib/offline/sw-register';
import { queryClient } from '@/lib/query-client';
import { TV_PATH } from '@/lib/tv';
import { t, useLang } from '@/i18n';
import { DepartmentNoAccess } from '@/components/sb/department-no-access';
import { DEPARTMENT_PREFIX, LeadershipDepartmentsFlyoutProvider, useWarmDepartments } from '@/components/sb/department-cards';
import { OfflineDepartment, OfflinePlaceholder } from '@/components/sb/offline-placeholder';
import { Shell } from '@/components/sb/shell';
import { MyShell } from '@/components/sb/my-shell';
import { preloadRoute, routePage, useRouteIntent } from '@/lib/route-page';
import NotFound from '@/pages/not-found';
import DepartmentPicker from '@/pages/departments';
import { BrandReveal, LoginSuccessNotice } from '@/components/sb/panel-motion';
import './panel-motion.css';
import './choice-motion.css';

// Keep the scale tables and dashboard off the login and other departments' startup paths.
const Home = routePage(() => import('@/pages/home'), '/');
const Records = routePage(() => import('@/pages/records'), '/records');
const pageModules = {
  recordNew: () => import('@/pages/record-new'),
  recordDetail: () => import('@/pages/record-detail'),
  receipt: () => import('@/pages/receipt'),
  onSite: () => import('@/pages/on-site'),
  corrections: () => import('@/pages/corrections'),
  vehicles: () => import('@/pages/vehicles'),
  catalogs: () => import('@/pages/catalogs'),
  journal: () => import('@/pages/journal'),
  imports: () => import('@/pages/imports'),
  users: () => import('@/pages/users'),
  settings: () => import('@/pages/settings'),
  scaleConnection: () => import('@/pages/scale-connection'),
  waiting: () => import('@/pages/waiting'),
  reports: () => import('@/pages/reports'),
  daily: () => import('@/pages/daily'),
  deviceRequests: () => import('@/pages/device-requests'),
  notices: () => import('@/pages/notices'),
  botNumbers: () => import('@/pages/bot-numbers'),
  signatories: () => import('@/pages/signatories'),
  botRequests: () => import('@/pages/bot-requests'),
  botArchive: () => import('@/pages/bot-archive'),
};
const RecordNew = routePage(pageModules.recordNew, '/records/new');
const RecordDetailPage = routePage(pageModules.recordDetail);
const Receipt = routePage(pageModules.receipt);
const OnSite = routePage(pageModules.onSite, '/on-site');
const Corrections = routePage(pageModules.corrections, '/corrections');
const Vehicles = routePage(pageModules.vehicles, '/vehicles');
const VehicleCard = routePage(() => pageModules.vehicles().then((m) => ({ default: m.VehicleCard })));
const DriverCard = routePage(() => pageModules.vehicles().then((m) => ({ default: m.DriverCard })));
const Catalogs = routePage(pageModules.catalogs, '/catalogs');
const Journal = routePage(pageModules.journal, '/journal');
const Imports = routePage(pageModules.imports, '/imports');
const Users = routePage(pageModules.users, '/users');
const SettingsPage = routePage(pageModules.settings, '/settings');
const ScaleConnectionPage = routePage(pageModules.scaleConnection, '/scale-connection');
const Waiting = routePage(pageModules.waiting, '/waiting');
const WaitingReceipt = routePage(() => pageModules.waiting().then((m) => ({ default: m.WaitingReceipt })));
const Reports = routePage(pageModules.reports, '/reports');
const Daily = routePage(pageModules.daily, '/daily');
const DeviceRequests = routePage(pageModules.deviceRequests, '/device-requests');
const Notices = routePage(pageModules.notices, '/notices');
const BotNumbers = routePage(pageModules.botNumbers, '/bot-numbers');
const Signatories = routePage(pageModules.signatories, '/signatories');
const BotRequests = routePage(pageModules.botRequests, '/requests');
const BotArchive = routePage(pageModules.botArchive, '/archive-documents');
// The only screen of the three field roles (Layihə Rəhbəri, Sahə Rəisi, Sahə Anbardarı).
const MyRequests = routePage(() => import('@/pages/my-requests'));
// The wall screen stands outside every department's shell and is loaded only when it is opened.
const Tv = lazy(() => import('@/pages/tv'));
// The form behind the link the WhatsApp bot sends: public, outside the session and the departments.
const BotForm = lazy(() => import('@/pages/bot-form'));
// Each department has its own bundle, warmed by an enabled card or loaded on entry.
const TransportApp = routePage(() => import('@/neqliyyat/app'), DEPARTMENT_PREFIX.transport);
const HaulingApp = routePage(() => import('@/dasinma/app'), DEPARTMENT_PREFIX.hauling);
const WarehouseApp = routePage(() => import('@/anbar/app'), DEPARTMENT_PREFIX.warehouse);

// Overlap restoring a remembered department with fetching its code only.
const savedDepartment = readStoredDepartment();
if (savedDepartment) {
  const path = window.location.pathname.slice(import.meta.env.BASE_URL.replace(/\/$/, '').length);
  if (savedDepartment === 'scale') {
    if (path === '/' || path === '/records') preloadRoute(path);
  } else {
    const prefix = DEPARTMENT_PREFIX[savedDepartment];
    if (path === prefix || path.startsWith(prefix + '/')) preloadRoute(prefix);
  }
}

// Keep the three offline workflows available even in development without a service worker.
function OfflinePages() {
  const { tracksTrips, can } = useAuth();
  const register = can('records.create.scale');
  useEffect(() => {
    if (!tracksTrips) return;
    const warm = () => {
      if (register) preloadRoute('/records/new');
      preloadRoute('/on-site');
      preloadRoute('/waiting');
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 1500);
    return () => window.clearTimeout(id);
  }, [tracksTrips, register]);
  return null;
}

function Guard({ perms, children }: { perms: string[]; children: ReactNode }) {
  const { canAny } = useAuth();
  return canAny(...perms) ? <>{children}</> : <NotFound />;
}

/** The live "on site" list only exists for roles that track weighbridge trips. */
function TripsGuard({ children }: { children: ReactNode }) {
  const { tracksTrips } = useAuth();
  return tracksTrips ? <>{children}</> : <NotFound />;
}

/**
 * Without connection only the weighbridge work goes on: a new scale record,
 * the trucks on site with their exit, and the records kept on this computer
 * with their receipts. Every other screen is filled by the server and shows a
 * short note instead of an error until the connection is back.
 */
function useWorksOffline(): boolean {
  const { can, tracksTrips } = useAuth();
  const [location] = useLocation();
  if (!tracksTrips) return false;
  if (location === '/records/new') return can('records.create.scale');
  return location === '/on-site' || location === '/waiting' || location.startsWith('/waiting/');
}

/** A newer version that was fetched in the background is taken up when the user moves to another screen — never in the middle of one. */
function useNewerVersion() {
  const [location] = useLocation();
  const first = useRef(location);
  useEffect(() => {
    if (location !== first.current && newerVersionReady()) window.location.reload();
  }, [location]);
}

function Router() {
  const { session } = useAuth();
  const role = session.user.role;
  const online = useOnline();
  const worksOffline = useWorksOffline();
  useNewerVersion();
  return (
    <Shell>
      <OfflinePages />
      <RoutedErrorBoundary>
        {!online && !worksOffline ? <OfflinePlaceholder /> : (
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/daily">
            <Guard perms={['dashboard.full', 'hauling.view']}><Daily /></Guard>
          </Route>
          <Route path="/reports">
            <Guard perms={['dashboard.full']}><Reports /></Guard>
          </Route>
          <Route path="/records/new">
            <Guard perms={['records.create.scale', 'records.create.other']}><RecordNew /></Guard>
          </Route>
          <Route path="/records" component={Records} />
          <Route path="/records/:id/receipt">
            <Guard perms={['records.print']}><Receipt /></Guard>
          </Route>
          <Route path="/records/:id" component={RecordDetailPage} />
          <Route path="/on-site">
            <TripsGuard><OnSite /></TripsGuard>
          </Route>
          <Route path="/waiting">
            <TripsGuard><Waiting /></TripsGuard>
          </Route>
          <Route path="/waiting/:key">
            <TripsGuard><WaitingReceipt /></TripsGuard>
          </Route>
          <Route path="/sync-conflicts">
            <Redirect to="/waiting" />
          </Route>
          <Route path="/corrections">
            <Guard perms={['corrections.create', 'corrections.review']}><Corrections /></Guard>
          </Route>
          <Route path="/vehicles">
            {isLeadershipHiddenSection(role, "scale", "/vehicles") ? <Redirect to="/" replace /> : <Guard perms={['vehicles.view']}><Vehicles /></Guard>}
          </Route>
          <Route path="/vehicles/:id">
            <Guard perms={['vehicles.view']}><VehicleCard /></Guard>
          </Route>
          <Route path="/drivers/:id">
            <Guard perms={['vehicles.view']}><DriverCard /></Guard>
          </Route>
          <Route path="/catalogs">
            <Guard perms={['catalogs.view']}><Catalogs /></Guard>
          </Route>
          <Route path="/journal">
            <Guard perms={['journal.view', 'journal.manage']}><Journal /></Guard>
          </Route>
          <Route path="/imports">
            <Guard perms={['imports.run']}><Imports /></Guard>
          </Route>
          <Route path="/users">
            <Guard perms={['users.manage']}><Users /></Guard>
          </Route>
          <Route path="/device-requests">
            <Guard perms={['devices.review']}><DeviceRequests /></Guard>
          </Route>
          <Route path="/notices">
            <Guard perms={['notices.manage']}><Notices /></Guard>
          </Route>
          <Route path="/bot-numbers">
            <Guard perms={['bot.manage']}><BotNumbers /></Guard>
          </Route>
          <Route path="/signatories">
            <Guard perms={['bot.manage']}><Signatories /></Guard>
          </Route>
          <Route path="/requests">
            <Guard perms={['bot.requests.view', 'bot.requests.decide', 'cargo.view']}><BotRequests /></Guard>
          </Route>
          <Route path="/archive-documents">
            {isLeadershipHiddenSection(role, "scale", "/archive-documents") ? <Redirect to="/" replace /> : <Guard perms={['bot.archive.view']}><BotArchive /></Guard>}
          </Route>
          {/* «Anbar müraciətləri» is no section any more: its address (old links, `?cargo=ID`) leads to the one «Müraciətlər». */}
          <Route path="/warehouse-requests">
            <Redirect to={`/requests${window.location.search}`} />
          </Route>
          <Route path="/settings">
            <Guard perms={['settings.receipt']}><SettingsPage /></Guard>
          </Route>
          <Route path="/scale-connection">
            <Guard perms={['scale.view']}><ScaleConnectionPage /></Guard>
          </Route>
          <Route component={NotFound} />
        </Switch>
        )}
      </RoutedErrorBoundary>
    </Shell>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

/**
 * After login the user picks a department (feedback 02.11.2026): Tərəzi is the
 * weighbridge panel built in Phase 1, Nəqliyyat the transport department's
 * read-only screens (no records yet), Daşınma the hauling monitoring section,
 * Mərkəzi Anbar the cargo of the central warehouse (v2.6).
 * Until a department is chosen only the picker window is rendered, whatever
 * the URL says.
 */
/**
 * The field roles have no department and no menu: whatever the address says, they get their own requests and nothing else
 * (the server refuses everything else for them as well).
 */
function FieldRoleApp() {
  return (
    <MyShell>
      <RoutedErrorBoundary>
        <MyRequests />
      </RoutedErrorBoundary>
    </MyShell>
  );
}

function DepartmentGate() {
  useRouteIntent();
  const { department } = useDepartment();
  const online = useOnline();
  useWarmDepartments(online);
  const { can } = useAuth();
  if (can('myrequests.view') && !can('records.view')) return <FieldRoleApp />;
  if (!department) return <DepartmentPicker />;
  // Everything outside the scale department comes from the server.
  if (department !== 'scale' && !online) return <OfflineDepartment />;
  // Tərəzi is closed to the one role that has nothing in it («Anbar müdiri»); the server refuses its every request the same way.
  if (department === 'scale' && !can('records.view')) return <DepartmentNoAccess title={t('wh.scaleNoAccess')} text={t('wh.scaleNoAccessText')} testId="screen-scale-no-access" />;
  return (
    <LeadershipDepartmentsFlyoutProvider>
      {department === 'scale' ? <Router /> : (
        <RoutedErrorBoundary>
          {department === 'transport' ? <TransportApp /> : department === 'hauling' ? <HaulingApp /> : <WarehouseApp />}
        </RoutedErrorBoundary>
      )}
    </LeadershipDepartmentsFlyoutProvider>
  );
}

/**
 * «TV ekranı» belongs to no department and is drawn without a menu, so its
 * address is looked at before the department is: inside a department it would
 * be an unknown address (Daşınma sends such an address back to its own panel).
 * It opens for an account that may see the figures of either department; any
 * other account falls through to the usual screens.
 */
function Root() {
  const [location] = useLocation();
  const { canAny } = useAuth();
  if (location === TV_PATH && canAny('dashboard.full', 'hauling.view')) {
    return (
      <RoutedErrorBoundary>
        <Suspense fallback={<div className="fixed inset-0 bg-[#0b1f3a]" />}>
          <Tv />
        </Suspense>
      </RoutedErrorBoundary>
    );
  }
  return <DepartmentGate />;
}

function App() {
  /*
   * A change of language re-creates everything below: no text of the previous
   * language stays on screen, and the address, the session and the chosen
   * department are where they were. What was typed into a form and not saved
   * is gone with the old screen.
   */
  const lang = useLang();
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Switch>
            <Route path="/bot-form/:token">
              <Suspense fallback={<div className="min-h-[100dvh] bg-[#F3F7FC]" />}>
                <BotForm />
              </Suspense>
            </Route>
            <Route>
              <BrandReveal />
              <LoginSuccessNotice />
              <AuthProvider key={lang}>
                <DepartmentProvider>
                  <Root />
                </DepartmentProvider>
              </AuthProvider>
            </Route>
          </Switch>
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
