import logo from "@/assets/seabreeze-logo-alpha.png";
import { useEntryReady } from "@/components/sb/splash";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, BadgeCheck, Check, Eye, EyeOff, Hourglass, Lock, MapPin, ShieldX, User as UserIcon } from "lucide-react";
import {
  getGetDeviceStatusQueryKey,
  getGetMeQueryKey,
  useGetDeviceStatus,
  useLogin,
  useShareDeviceLocation,
} from "@workspace/api-client-react";
import { NoticeStrip } from "@/components/sb/notice-strip";
import { LanguagePicker } from "@/components/sb/language-picker";
import { getLang, t, type TKey } from "@/i18n";
import { apiStatus, apiErrorMessage } from "@/lib/format";
import { clearStoredDepartment } from "@/lib/department";
import { useOffline } from "@/lib/offline/hooks";
import { offline } from "@/lib/offline/runtime";
import { SignedIn } from "@/lib/entry-pages";
import { languageSignedIn } from "@/lib/language";
import { cn } from "@/lib/utils";
import { announceLoginSuccess } from "@/components/sb/panel-motion";

/**
 * Changing the language re-creates the page. The profile name already typed
 * is handed over to the new page; the password never is.
 */
let carriedUsername = "";

/**
 * A sign-in with the right password from a device that is not approved for
 * the profile opens no session: the person stays on this page and sees where
 * the request stands. Only the profile name is remembered for that — in this
 * tab, so reopening the page returns to the same view. The password is never
 * kept: the decision may come hours later, and whoever sits at the device
 * then has to enter it again.
 */
const WAIT_KEY = "sb.device-wait";

type WaitStatus = "pending" | "blocked" | "approved";
/** `status` and `deviceCode` are what the sign-in answered; null after the page was reopened, until the server answers. */
type Wait = { username: string; status: WaitStatus | null; deviceCode: string | null };

function readStoredWait(): Wait | null {
  try {
    const username = sessionStorage.getItem(WAIT_KEY);
    return username ? { username, status: null, deviceCode: null } : null;
  } catch {
    return null;
  }
}

function storeWait(username: string | null) {
  try {
    if (username) sessionStorage.setItem(WAIT_KEY, username);
    else sessionStorage.removeItem(WAIT_KEY);
  } catch {
    /* storage unavailable — the view is simply not restored after a reload */
  }
}

export default function LoginPage() {
  useEntryReady();
  const qc = useQueryClient();
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState<Wait | null>(readStoredWait);
  const [startUsername, setStartUsername] = useState(() => {
    const carried = carriedUsername;
    carriedUsername = "";
    return carried;
  });
  // Keep the two inputs native so opening the panel does not pull in the
  // full data-entry form library. Read autofilled values on submit.
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const [missingUser, setMissingUser] = useState(false);
  const [missingPassword, setMissingPassword] = useState(false);
  const login = useLogin();
  const { online } = useOffline();
  /** Set when the form comes back with the profile name filled in: the cursor belongs in the password field. */
  const toPassword = useRef(false);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const user = usernameInput.current;
    const password = passwordInput.current;
    if (!user || !password || login.isPending || !online) return;
    setMissingUser(!user.value);
    setMissingPassword(!password.value);
    if (!user.value || !password.value) {
      (user.value ? password : user).focus();
      return;
    }
    const v = { username: user.value, password: password.value };
    void SignedIn.preload();
    setError(null);
    login.mutate(
      { data: v },
      {
        onSuccess: (session) => {
          storeWait(null);
          announceLoginSuccess();
          // A fresh login always goes through the department window first.
          clearStoredDepartment();
          // The panel takes the account's language — or gives the account the one just picked on this page.
          qc.setQueryData(getGetMeQueryKey(), languageSignedIn(session));
          // Tabs left open by whoever was signed in before must not go on sending under this session.
          offline.sessionChanged();
        },
        onError: (e) => {
          const st = apiStatus(e);
          const code = e.data?.code;
          if (st === 403 && (code === "device_pending" || code === "device_blocked")) {
            const username = v.username.trim();
            // An answer kept from an earlier wait for the same profile must not show for a moment.
            qc.removeQueries({ queryKey: getGetDeviceStatusQueryKey({ username }) });
            storeWait(username);
            password.value = "";
            setStartUsername(username);
            setShow(false);
            setWait({ username, status: code === "device_pending" ? "pending" : "blocked", deviceCode: e.data?.deviceCode ?? null });
            return;
          }
          setError(st === 401 || st === 400 ? t("login.error") : apiErrorMessage(e));
        },
      },
    );
  };

  const leaveWait = useCallback(() => {
    storeWait(null);
    setWait(null);
  }, []);

  const signInAfterApproval = () => {
    if (!wait) return;
    setStartUsername(wait.username);
    toPassword.current = true;
    leaveWait();
  };

  const formShown = wait === null;
  useEffect(() => {
    if (!formShown || !toPassword.current) return;
    toPassword.current = false;
    passwordInput.current?.focus();
  }, [formShown]);

  return (
    <div className="sb-glassy-login flex min-h-[100dvh] flex-col bg-[#F3F7FC] text-[#0B1F3A]">
      <NoticeStrip />
      <div className="grid flex-1 lg:grid-cols-[1.05fr_1fr]">
        <div className="relative hidden overflow-hidden border-r border-[#dce5ef] bg-[#eaf0f8] lg:flex lg:flex-col lg:justify-between lg:p-12">
          <div className="pointer-events-none absolute inset-0 opacity-70" style={{ backgroundImage: "repeating-linear-gradient(to top, transparent 0 47px, #dde7f3 47px 48px), repeating-linear-gradient(to right, transparent 0 47px, #e2eaf5 47px 48px)" }} />
          <div className="relative self-start">
            <img src={logo} alt="SeaBreeze Construction" width={720} height={226} className="h-[88px] w-auto" />
          </div>
          <div className="relative max-w-[480px]">
            <h2 className="text-[38.5px] font-bold leading-[1.12] tracking-[-1.1px]">{t("app.name")}</h2>
          </div>
          <div />
        </div>

        <div className="sb-login-stage relative flex min-w-0 items-center justify-center px-5 py-16">
          <div className="sb-login-orbs" aria-hidden="true"><i /><i /><i /></div>
          <LanguagePicker className="absolute right-4 top-4 z-10" onBeforeChange={() => { carriedUsername = usernameInput.current?.value ?? ""; }} />
          {wait ? (
            <DeviceWait key={wait.username} wait={wait} onLeave={leaveWait} onSignIn={signInAfterApproval} />
          ) : (
            <div className="sb-glass-card sb-enter w-full max-w-[420px]">
              <div className="mb-6 lg:hidden">
                <img src={logo} alt="SeaBreeze Construction" width={720} height={226} className="h-14 w-auto" />
              </div>
              <h1 className="text-[25px] leading-tight font-bold tracking-[-.8px] sm:text-[29px]">{t("login.title")}</h1>
              <p className="mt-1.5 text-[13px] leading-5 font-medium text-[#3e5876] lg:hidden">{t("app.name")}</p>
              <form noValidate onSubmit={onSubmit} className="mt-7 space-y-4">
                <div className="space-y-2">
                  <label htmlFor="login-username" className={cn("sb-label block text-sm font-medium leading-none", missingUser && "text-destructive")}>{t("login.username")}</label>
                  <div className="relative">
                    <UserIcon size={15} className="absolute left-3 top-3 text-[#8396ac]" />
                    <input
                      ref={usernameInput} id="login-username" name="username" defaultValue={startUsername}
                      autoFocus={!window.matchMedia("(max-width: 63.999rem) and (pointer: coarse)").matches} autoCapitalize="none" spellCheck={false} autoComplete="username" required aria-invalid={missingUser}
                      aria-describedby={missingUser ? "login-username-error" : undefined}
                      onInput={() => { if (missingUser) setMissingUser(false); }}
                      className="sb-input !h-10 !pl-9 !text-[14.5px]" data-testid="input-username"
                    />
                  </div>
                  {missingUser && <p id="login-username-error" role="alert" className="text-[11.5px] font-medium text-destructive">{t("common.required")}</p>}
                </div>
                <div className="space-y-2">
                  <label htmlFor="login-password" className={cn("sb-label block text-sm font-medium leading-none", missingPassword && "text-destructive")}>{t("login.password")}</label>
                  <div className="relative">
                    <Lock size={15} className="absolute left-3 top-3 text-[#8396ac]" />
                    <input
                      ref={passwordInput} id="login-password" name="password" type={show ? "text" : "password"}
                      autoComplete="current-password" required aria-invalid={missingPassword}
                      aria-describedby={missingPassword ? "login-password-error" : undefined}
                      onInput={() => { if (missingPassword) setMissingPassword(false); }}
                      className="sb-input !h-10 !pl-9 !pr-9 !text-[14.5px]" data-testid="input-password"
                    />
                    <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-0 top-0 grid h-10 w-10 place-items-center rounded-lg text-[#526982] hover:text-[#165abd]" aria-label={show ? (getLang() === "ru" ? "Скрыть пароль" : "Parolu gizlət") : (getLang() === "ru" ? "Показать пароль" : "Parolu göstər")} aria-pressed={show} data-testid="button-toggle-password">
                      {show ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  {missingPassword && <p id="login-password-error" role="alert" className="text-[11.5px] font-medium text-destructive">{t("common.required")}</p>}
                </div>
                {!online ? (
                  <div className="rounded-md border border-[#ecd9a8] bg-[#fff6dd] px-3 py-2 text-[12.5px] text-[#7a5410]" data-testid="text-login-offline">
                    {t("off.login")}
                  </div>
                ) : error && (
                  <div className="rounded-md border border-[#f0d6d3] bg-[#fdf3f2] px-3 py-2 text-[12.5px] text-[#a4413a]" role="alert" data-testid="text-login-error">
                    {error}
                  </div>
                )}
                <div className="sb-login-button-slot">
                  <button
                    type="submit"
                    disabled={login.isPending || !online}
                    aria-busy={login.isPending}
                    aria-label={login.isPending ? t("app.loading") : t("login.submit")}
                    data-pending={login.isPending}
                    data-testid="button-login"
                    className="sb-login-button"
                  >
                    {login.isPending ? <span className="sb-login-spinner" aria-hidden="true" /> : <>{t("login.submit")} <ArrowRight size={15} /></>}
                  </button>
                </div>
              </form>
              <a href="/podratci" className="mt-4 block text-center text-sm font-semibold text-blue-700 hover:underline">{getLang() === "ru" ? "Кабинет подрядчика" : "Podratçı kabineti"}</a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** How often the waiting view asks whether a decision was made. */
const ASK_EVERY_MS = 10_000;

type GeoProblem = "denied" | "unavailable" | "unsupported" | "failed";
const GEO_TEXT: Record<GeoProblem, TKey> = {
  denied: "login.dev.shareDenied",
  unavailable: "login.dev.shareUnavailable",
  unsupported: "login.dev.shareUnsupported",
  failed: "login.dev.shareFailed",
};

const VIEW = {
  pending: { icon: Hourglass, tone: "border-[#ecd9a8] bg-[#fff6dd] text-[#9b6b14]", title: "login.dev.pendingTitle", text: "login.dev.pendingText" },
  blocked: { icon: ShieldX, tone: "border-[#f0d6d3] bg-[#fdf3f2] text-[#b65a54]", title: "login.dev.blockedTitle", text: "login.dev.blockedText" },
  approved: { icon: BadgeCheck, tone: "border-[#cfe6dc] bg-[#edf8f3] text-[#26775e]", title: "login.dev.approvedTitle", text: "login.dev.approvedText" },
} satisfies Record<WaitStatus, { icon: typeof Hourglass; tone: string; title: TKey; text: TKey }>;

/**
 * «Bu cihaz təsdiq gözləyir» and what follows it. The view asks the server in
 * the background and changes by itself: approved — the person signs in with
 * the password; rejected — the device is blocked for the profile; the request
 * is gone (the block was lifted, or the profile is no longer bound to
 * devices) — back to the sign-in form.
 */
function DeviceWait({ wait, onLeave, onSignIn }: { wait: Wait; onLeave: () => void; onSignIn: () => void }) {
  const params = { username: wait.username };
  const q = useGetDeviceStatus(params, {
    query: { queryKey: getGetDeviceStatusQueryKey(params), refetchInterval: ASK_EVERY_MS, refetchOnWindowFocus: true, retry: false, gcTime: 0 },
  });
  const share = useShareDeviceLocation();
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<GeoProblem | null>(null);
  const [sharedNow, setSharedNow] = useState(false);

  const answered = q.data?.status;
  const status: WaitStatus | null = answered && answered !== "none" ? answered : answered === "none" ? null : wait.status;
  const deviceCode = q.data?.deviceCode ?? wait.deviceCode;
  const shared = sharedNow || !!q.data?.locationShared;
  // Nothing waits for this browser any more — or the page was reopened and the server could not say.
  const gone = answered === "none" || (wait.status === null && q.isError);
  useEffect(() => {
    if (gone) onLeave();
  }, [gone, onLeave]);

  const refetch = q.refetch;
  const onShare = () => {
    setProblem(null);
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return setProblem("unsupported");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        share.mutate(
          { data: { username: wait.username, latitude, longitude, accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null } },
          {
            onSuccess: () => {
              setSharedNow(true);
              void refetch();
            },
            onError: (e) => {
              // The request was decided in the meantime: the view shows the decision instead.
              if (apiStatus(e) === 404) void refetch();
              else setProblem("failed");
            },
            onSettled: () => setLocating(false),
          },
        );
      },
      (err) => {
        setLocating(false);
        setProblem(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable");
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 },
    );
  };

  const view = status ? VIEW[status] : null;

  return (
    <div className="sb-glass-card sb-enter w-full max-w-[420px]" data-testid="screen-device-wait" data-state={status ?? "loading"}>
      <div className="mb-6 lg:hidden">
        <img src={logo} alt="SeaBreeze Construction" width={720} height={226} className="h-14 w-auto" />
      </div>
      {!view ? (
        <p className="text-[13.5px] text-[#60758e]" role="status">{t("app.loading")}</p>
      ) : (
        <>
          <div className={cn("mb-4 flex h-12 w-12 items-center justify-center rounded-xl border", view.tone)}>
            <view.icon size={22} strokeWidth={1.7} />
          </div>
          <h1 className="text-[25px] font-bold leading-7 tracking-[-.6px]" data-testid="text-device-title">{t(view.title)}</h1>
          <p className="mt-2 text-[13px] leading-[1.6] text-[#4a607a]">{t(view.text)}</p>

          <div className="mt-5 rounded-lg border border-[#dce5ef] bg-[#fcfdff] px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="sb-label shrink-0">{t("login.dev.profile")}</span>
              <span className="min-w-0 truncate text-[13.5px] font-semibold" data-testid="text-device-profile">{wait.username}</span>
            </div>
            {deviceCode && status !== "approved" && (
              <div className="mt-2.5 border-t border-[#e7edf4] pt-2.5">
                <div className="sb-label">{t("login.dev.code")}</div>
                <div className="mt-1 select-all font-mono text-[19px] font-bold tracking-[1.5px]" data-testid="text-device-code">{deviceCode}</div>
                <p className="mt-1 text-[11.5px] text-[#7a8da4]">{t("login.dev.codeHint")}</p>
              </div>
            )}
          </div>

          {status === "pending" && (
            <div className="mt-4">
              {shared ? (
                <div className="flex items-center gap-2 rounded-md border border-[#cfe6dc] bg-[#edf8f3] px-3 py-2 text-[12.5px] font-semibold text-[#26775e]" role="status" data-testid="text-location-shared">
                  <Check size={14} className="shrink-0" />
                  {t("login.dev.shared")}
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onShare}
                    disabled={locating}
                    data-testid="button-share-location"
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-[#cedae7] bg-[#fcfdff] text-[14px] font-semibold text-[#16365f] transition-colors hover:bg-[#eaf2fc] disabled:opacity-60"
                  >
                    <MapPin size={15} />
                    {locating ? t("login.dev.sharing") : t("login.dev.share")}
                  </button>
                  <p className="mt-1.5 text-[11.5px] leading-[1.5] text-[#7a8da4]">{t("login.dev.shareHint")}</p>
                  {problem && (
                    <p className="mt-2 rounded-md border border-[#ecd9a8] bg-[#fff6dd] px-3 py-2 text-[12.5px] leading-[1.5] text-[#7a5410]" role="status" data-testid="text-location-problem">
                      {t(GEO_TEXT[problem])}
                    </p>
                  )}
                </>
              )}
              <p className="mt-4 text-[12.5px] leading-[1.5] text-[#60758e]" data-testid="text-device-waiting">{t("login.dev.waitingNote")}</p>
            </div>
          )}

          {status === "approved" && (
            <button
              type="button"
              onClick={onSignIn}
              data-testid="button-device-signin"
              className="mt-5 flex h-10 w-full items-center justify-center gap-2 rounded-md bg-[#1E6FD9] text-[14.5px] font-semibold text-[#f7fbff] transition-colors hover:bg-[#185fbd]"
            >
              {t("login.submit")}
              <ArrowRight size={15} />
            </button>
          )}
        </>
      )}

      {status !== "approved" && (
        <button type="button" onClick={onLeave} className="mt-5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#1e6fd9] hover:underline" data-testid="button-device-back">
          <ArrowLeft size={13} />
          {t("login.dev.back")}
        </button>
      )}
    </div>
  );
}
