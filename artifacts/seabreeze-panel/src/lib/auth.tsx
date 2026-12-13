import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { hashKey, useQueryClient, type QueryKey } from "@tanstack/react-query";
import {
  getGetMeQueryKey, getMe,
  useGetMe,
  useLogout,
  type AuthSession,
} from "@workspace/api-client-react";
import { Splash } from "@/components/sb/splash";
import { Btn, Modal, ModalFooter } from "@/components/sb/ui";
import { useToast } from "@/hooks/use-toast";
import { apiStatus } from "@/lib/format";
import { LoginPage, SignedIn } from "@/lib/entry-pages";
import { clearStoredDepartment, readStoredDepartment } from "@/lib/department";
import { claimFirstSession, pendingDepartment } from "@/lib/early-session";
import { canPrepareRead, entryRequest, overviewHint } from "@/lib/entry-hint";
import { preloadRoute } from "@/lib/route-page";
import { offline } from "@/lib/offline/runtime";
import { useOnline } from "@/lib/offline/hooks";
import { languageOfSession, languageSignedOut, sendUnsavedLanguage } from "@/lib/language";
import { getLang, t } from "@/i18n";
import { landingKey, receiveSession } from "@/lib/department-queries";

type AuthCtx = {
  session: AuthSession;
  waitingKey?: string;
  can: (perm: string) => boolean;
  canAny: (...perms: string[]) => boolean;
  /** Operation types this user sees records of; `null` = all (server-decided). */
  visibleTypes: string[] | null;
  /** True when the user works with weighbridge trips (entry → on site → exit). The Excel operator only registers documents. */
  tracksTrips: boolean;
  logout: () => void;
};

const Ctx = createContext<AuthCtx | null>(null);

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}

export function useDashboardEnabled(key: QueryKey) {
  const { waitingKey } = useAuth();
  return !waitingKey || waitingKey !== hashKey(key);
}

const ME = getGetMeQueryKey();

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  // Returning to a department can overlap the code download with /auth/me.
  useEffect(() => {
    const department = readStoredDepartment();
    if (!department) { void LoginPage.preload(); return; }
    const path = location.pathname;
    void SignedIn.preload().then(() => {
      // SignedIn registers its routes on import. Only fetch the matching
      // home module, without mounting a page or starting another data read.
      const route = path.slice(import.meta.env.BASE_URL.length - 1).replace(/\/$/, "") || "/";
      if (canPrepareRead() && path === location.pathname && department === readStoredDepartment() &&
          overviewHint(department, route) === department) void preloadRoute(route);
    });
  }, []);
  const { toast } = useToast();
  const [initialKey, setInitialKey] = useState(() =>
    landingKey(qc.getQueryData<AuthSession>(ME), pendingDepartment()));
  const me = useGetMe({
    query: {
      queryKey: ME, retry: false, staleTime: 60_000,
      queryFn: async ({ signal }) => {
        const initial = await claimFirstSession(signal);
        if (initial) {
          return receiveSession(qc, initial.session, signal.aborted ? null : initial.department, getLang());
        }
        return getMe({
          signal, ...(qc.getQueryData(ME) === undefined ? entryRequest(readStoredDepartment()) : undefined),
        });
      },
    },
  });
  // Never hold navigation or other filters. An older API, a failed check
  // or a slow connection releases the regular dashboard read.
  const waitingKey = me.isFetching && !me.isFetchedAfterMount ? initialKey : undefined;
  useEffect(() => {
    if (!waitingKey) return;
    const timer = window.setTimeout(() => setInitialKey(undefined), 1500);
    return () => window.clearTimeout(timer);
  }, [waitingKey]);
  /** How many of the user's own operations would stay behind on this computer; set while the question is on screen. */
  const [leaving, setLeaving] = useState<number | null>(null);
  const logoutM = useLogout({
    mutation: {
      onSettled: async () => {
        clearStoredDepartment();
        // Nothing of the session may be written down again by a request that was still on its way.
        await qc.cancelQueries();
        qc.clear();
        await offline.forgetSession();
        qc.invalidateQueries({ queryKey: ME });
        // The other tabs of this browser shared this session: each asks the server again before it sends anything.
        offline.sessionChanged();
      },
    },
  });

  /**
   * Only the server's own «no session» ends a session that is open on this
   * computer. No answer at all, or a fault on the server, leaves it as it is:
   * that is what lets the weighbridge go on working without connection.
   */
  const status = me.isError ? apiStatus(me.error) : undefined;
  const signedOut = status === 401 || status === 403;
  const session = me.data && !signedOut ? me.data : null;

  const userId = session?.user.id ?? null;
  const fullName = session?.user.fullName ?? "";
  const createsScaleRecords = !!session?.permissions.includes("records.create.scale");
  useEffect(() => {
    offline.setUser(userId === null ? null : { id: userId, fullName, createsScaleRecords });
  }, [userId, fullName, createsScaleRecords]);

  /**
   * Another tab of this browser signed a different account in, and this one
   * has just learnt it. For this tab that is a fresh sign-in: nothing the
   * previous account had on screen stays (a half-filled form included), every
   * answer is asked for again under the new session, and the department
   * window comes first. Before the screen is painted, so the previous
   * account's screen is never shown under the new name.
   */
  const [signIn, setSignIn] = useState(0);
  const shownTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    const previous = shownTo.current;
    shownTo.current = userId;
    if (previous === null || userId === null || previous === userId) return;
    clearStoredDepartment();
    void qc.resetQueries({ predicate: (q) => q.queryKey[0] !== ME[0] });
    setSignIn((n) => n + 1);
  }, [userId, qc]);

  /**
   * The panel takes the language of the account it shows — before the screen
   * is painted, so nobody sees a screen in the previous person's language.
   * `answeredAt` tells a session kept on this computer from the server's own
   * answer: the language is taken from the first, then once from the second.
   */
  const answeredAt = me.dataUpdatedAt;
  useLayoutEffect(() => {
    if (session) languageOfSession(session, answeredAt);
    else if (signedOut) languageSignedOut();
    // The session object changes with every answer; who it is and when it was answered is what matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, answeredAt, signedOut]);

  /** A language chosen while the server could not be reached is sent once it can be. */
  const online = useOnline();
  useEffect(() => {
    if (online && userId !== null) sendUnsavedLanguage();
  }, [online, userId]);

  useEffect(() => {
    if (!signedOut) return;
    // What was kept for this session goes with it; the operations made here stay and wait for their user.
    void offline.forgetSession();
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME[0] });
    // Whoever is signed in next — here or in another tab of this browser — chooses the department anew.
    clearStoredDepartment();
  }, [signedOut, qc]);

  const screenReady = !!session || !me.isLoading;
  useLayoutEffect(() => {
    if (screenReady) document.getElementById("boot")?.classList.add("is-ready");
  }, [screenReady]);

  if (!session) {
    if (me.isLoading) return <Splash />;
    if (status !== undefined && !signedOut) return <Splash error onRetry={() => me.refetch()} />;
    return <LoginPage />;
  }

  const ownUnsent = () => offline.getState().ops.filter((o) => o.userId === session.user.id && o.state === "pending").length;
  const logout = async () => {
    // Signing in again needs the server; signing out without it would lock the post out of its own panel.
    if (!offline.getState().online) {
      toast({ title: t("off.logout.offline"), description: t("off.logout.offlineText") });
      return;
    }
    if (ownUnsent() > 0) {
      await offline.syncNow();
      const left = ownUnsent();
      if (left > 0) return setLeaving(left);
    }
    logoutM.mutate();
  };

  const set = new Set(session.permissions);
  const visibleTypes = session.visibleOperationTypes ?? null;
  const value: AuthCtx = {
    session, waitingKey,
    can: (p) => set.has(p),
    canAny: (...ps) => ps.some((p) => set.has(p)),
    visibleTypes,
    tracksTrips: visibleTypes === null || visibleTypes.includes("scale"),
    logout: () => void logout(),
  };
  return (
    <Ctx.Provider value={value}>
      <Fragment key={signIn}>{children}</Fragment>
      <Modal open={leaving !== null} onClose={() => setLeaving(null)} title={t("off.logout.title")}>
        <p className="text-[13px] leading-relaxed text-[#30465f]" data-testid="text-logout-unsent">{t("off.logout.text", { n: leaving ?? 0 })}</p>
        <ModalFooter>
          <Btn variant="primary" onClick={() => setLeaving(null)} testId="button-logout-stay">{t("off.logout.stay")}</Btn>
          <Btn variant="danger" onClick={() => { setLeaving(null); logoutM.mutate(); }} testId="button-logout-leave">{t("off.logout.leave")}</Btn>
        </ModalFooter>
      </Modal>
    </Ctx.Provider>
  );
}
