/**
 * Whether the server can be reached right now.
 *
 * The browser's own «online» flag only knows about the cable or the Wi-Fi; at
 * a site the local network is often up while the internet behind it is down.
 * So the answer comes from the server itself: a small request that must be
 * answered within a few seconds. The flag, a request that got no answer and a
 * request that did are all taken as hints and checked the same way.
 */
type Listener = () => void;

const PROBE_TIMEOUT_MS = 5_000;
/** How often the server is asked while it cannot be reached, and while it can. */
const RETRY_OFFLINE_MS = 5_000;
const RECHECK_ONLINE_MS = 20_000;
const RETRY_ONCE_MS = 800;
const FIRST_RESPONSE_MS = 450;

export class NetWatch {
  private online = typeof navigator === "undefined" ? true : navigator.onLine !== false;
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private probing: Promise<boolean> | null = null;
  private url: string | null = null;

  isOnline = (): boolean => this.online;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  /** Starts watching. `url` is a request the server answers without a session. */
  start(url: string, sessionAnswered?: Promise<boolean>): void {
    if (this.url) return;
    this.url = url;
    window.addEventListener("online", () => void this.check());
    window.addEventListener("offline", () => this.set(false));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void this.check();
    });
    // An early authenticated read can prove connectivity on its own. The
    // fallback is independent of rendering, session validation and sync.
    if (!sessionAnswered || !this.online || navigator.onLine === false) {
      void this.check();
      return;
    }
    const fallback = setTimeout(() => void this.check(), FIRST_RESPONSE_MS);
    this.timer = fallback;
    const finish = (ok: boolean) => {
      // A later failure, offline event or explicit check takes precedence.
      if (this.timer !== fallback) return;
      if (ok) this.schedule();
      else void this.check();
    };
    void sessionAnswered.then(finish, () => finish(false));
  }

  /** A request got no answer at all: find out whether the server is gone. */
  reportFailure(): void {
    if (this.online) void this.check();
  }

  /** A request was answered by the server. */
  reportSuccess(): void {
    this.set(true);
  }

  /**
   * Asks the server now. Calls made while one is under way share its answer.
   * One unanswered request does not make the panel «oflayn»: a slow moment on
   * the line would close the screens that need the server, so it is asked a
   * second time first.
   */
  check(): Promise<boolean> {
    const url = this.url;
    if (!url) return Promise.resolve(this.online);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.probing ??= (async () => {
      let ok = await this.probe(url);
      if (!ok && this.online && navigator.onLine !== false) {
        await new Promise((r) => setTimeout(r, RETRY_ONCE_MS));
        ok = await this.probe(url);
      }
      this.probing = null;
      this.set(ok);
      return ok;
    })();
    return this.probing;
  }

  private async probe(url: string): Promise<boolean> {
    if (navigator.onLine === false) return false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(url, { cache: "no-store", credentials: "same-origin", signal: ctl.signal });
      if (!res.ok) return false;
      // A page served in place of the server's answer (a proxy, a sign-in wall of the network) is not the server.
      const body = (await res.json()) as { status?: unknown } | null;
      return body?.status === "ok";
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private set(online: boolean): void {
    const changed = online !== this.online;
    this.online = online;
    this.schedule();
    if (changed) for (const fn of [...this.listeners]) fn();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      // Keep recovery and queued work active. A healthy hidden tab only
      // needs an occasional probe and an immediate check on return.
      if (this.online && typeof document !== "undefined" && document.hidden) {
        this.timer = setTimeout(() => void this.check(), 40_000);
      } else void this.check();
    }, this.online ? RECHECK_ONLINE_MS : RETRY_OFFLINE_MS);
  }
}

export const net = new NetWatch();
