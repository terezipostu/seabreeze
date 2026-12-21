/**
 * The part of the panel that keeps working when the server cannot be reached.
 *
 * One instance per tab. It knows whether the server answers (`net`), keeps the
 * weighbridge operations of this computer in the browser's own database, and
 * sends them — at once while the operator is at the form, otherwise in the
 * order they were made, as soon as the server answers again. Tabs of the same
 * browser share the database; a lock makes sure only one of them sends at a
 * time and a channel tells the others to look again. The tabs also share the
 * session, so a tab only sends while it is certain that the user it shows is
 * the one signed in (`session-gate.ts`).
 */
import { DraftChanged, makeKey, type DraftSlot } from "./scale-drafts";
import { affected } from "../live-updates";
import { onlineManager, type QueryClient } from "@tanstack/react-query";
import {
  getGetMeQueryKey, getRecord, requestReceiptRange, submitOfflineOperation,
  type AuthSession, type OfflineOperation, type RecordExit, type RecordInput, type RecordDetail,
} from "@workspace/api-client-react";
import { t } from "@/i18n";
import { scaleLink } from "@/lib/scale";
import { net } from "./net";
import { firstScreenHint } from "../early-session";
import { CHANNEL, SESSION_CHANGED } from "./session-channel";
import { forgetQueries, keepQueries, restorePanel } from "./persist";
import { LOW_WATER } from "./pool";
import { addExitOp, addPrintOp, addRecordOp, getOp, listOps, numbersLeft, prune, rangeRequestKey, readQueue, storeRange, type Target } from "./queue";
import { SessionGate, type SessionUser } from "./session-gate";
import { indexedDbAvailable, indexedDbStorage } from "./storage";
import { canSendNow, sendNow, syncPass, type SendOutcome, type SyncDeps } from "./sync";
import type { OfflineOp, OfflineStorage } from "./types";

export type OfflineState = {
  /** The local database has been opened (or found unusable) and what it holds is loaded. */
  ready: boolean;
  /** false — this browser cannot keep anything: weighbridge work needs the server. */
  usable: boolean;
  online: boolean;
  /** Everything kept on this computer, oldest first. */
  ops: readonly OfflineOp[];
  /** Receipt numbers this browser can still give out without the server. */
  numbers: number;
  sending: boolean;
};

export type { SessionUser };

export type ActionResult =
  /** Saved on the server. */
  | { kind: "saved"; op: OfflineOp; recordId: number | null; detail?: RecordDetail }
  /** Stays on this computer and is sent later. `offline` — the server cannot be reached; `later` — it waits its turn or for the session. */
  /** `account`: it waits until the account that made it is the one signed in. */
  | { kind: "kept"; op: OfflineOp; why: "offline" | "later" | "account" }
  /** The server refused it while the operator was at the form; nothing is kept anywhere. */
  | { kind: "rejected"; status: number; message: string; data?: unknown }
  /** No receipt number left on this computer and none could be fetched. */
  | { kind: "noNumbers" }
  /** An exit of this trip is kept here already. */
  | { kind: "already" }
  /** The local database could not be used. */
  | { kind: "unavailable" };

const SEND_TIMEOUT_MS = 8_000;
const LOCK_WAIT_MS = 4_000;
const BACKGROUND_PASS_MS = 60_000;
const SEND_LOCK = "sb-offline-send";
const RANGE_LOCK = "sb-offline-range";

/** The server's `code` for an operation that arrived under another account's session. */
const WRONG_ACCOUNT = "wrong_account";

/** What these requests answer changes whenever an operation reaches the server (each also stands for the requests under it). */
const TOUCHED = ["/api/companies", "/api/projects", "/api/products", "/api/drivers", "/api/vehicles"];

/** The tab has the indicator's port (open or not) — as opposed to a browser without Web Serial or without a port. */
function linkHasPort(): boolean {
  const status = scaleLink.getSnapshot().status;
  return status !== "unsupported" && status !== "searching" && status !== "no_port";
}

/**
 * Whether this browser belongs to a weighbridge computer: an indicator's port
 * was given to it. Receipt numbers are set aside only for such a browser — on
 * any other one (a phone, Admin's own computer) no weight can be read, so no
 * receipt is ever numbered there and a block would only leave a hole in the
 * numbering.
 */
async function hasIndicator(): Promise<boolean> {
  if (linkHasPort()) return true;
  const serial = (navigator as { serial?: { getPorts(): Promise<unknown[]> } }).serial;
  if (!serial) return false;
  try {
    return (await serial.getPorts()).length > 0;
  } catch {
    return false;
  }
}

/**
 * Asks the browser not to clear this site's own database when the disk runs
 * short — records that wait for the server live there. Asked once, and only on
 * a weighbridge computer; Chrome and Edge answer without asking the operator.
 */
let askedToKeep = false;
function askToKeepStorage(): void {
  if (askedToKeep) return;
  askedToKeep = true;
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    // An older browser: the database is kept as any other site data.
  }
}

/** An answer the server itself gave, as opposed to no answer at all. */
function serverError(e: unknown): { status: number; data: unknown } | null {
  const err = e as { name?: unknown; status?: unknown; data?: unknown } | null;
  return err && err.name === "ApiError" && typeof err.status === "number" ? { status: err.status, data: err.data } : null;
}

async function timed<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await run(ctl.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs `fn` while no other tab is inside the same lock. `waitMs` undefined —
 * do not wait: when another tab holds it, the work is theirs. Answers
 * `undefined` when the lock was not got.
 */
async function withLock<T>(name: string, waitMs: number | undefined, fn: () => Promise<T>): Promise<T | undefined> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) return fn();
  if (waitMs === undefined) return locks.request(name, { ifAvailable: true }, (lock) => (lock ? fn() : undefined));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), waitMs);
  try {
    return await locks.request(name, { signal: ctl.signal }, () => {
      clearTimeout(timer);
      return fn();
    });
  } catch (e) {
    if ((e as { name?: string } | null)?.name === "AbortError") return undefined;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

class OfflineRuntime {
  private state: OfflineState = { ready: false, usable: indexedDbAvailable(), online: net.isOnline(), ops: [], numbers: 0, sending: false };
  private listeners = new Set<() => void>();
  private storage: OfflineStorage | null = null;
  private qc: QueryClient | null = null;
  private gate = new SessionGate();
  private settling: Promise<void> | null = null;
  private deviceKey: string | null = null;
  private channel: BroadcastChannel | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private topUp: Promise<void> | null = null;
  private started: Promise<void> | null = null;

  getState = (): OfflineState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private patch(part: Partial<OfflineState>): void {
    this.state = { ...this.state, ...part };
    for (const fn of [...this.listeners]) fn();
  }

  /** Opens the database, puts the kept answers back and starts watching the line. Resolves when the first screen can be drawn. */
  start(qc: QueryClient): Promise<void> {
    this.started ??= this.boot(qc);
    return this.started;
  }

  private async boot(qc: QueryClient): Promise<void> {
    this.qc = qc;

    // React Query asks the browser whether there is a network; here the server is asked instead.
    onlineManager.setEventListener((setOnline) => net.subscribe(() => setOnline(net.isOnline())));
    onlineManager.setOnline(net.isOnline());
    net.subscribe(() => this.onNet());

    // A request that got no answer at all is the first sign that the server is gone.
    // So is the answer of a proxy standing in front of a server that is down.
    const noAnswer = (error: unknown) => {
      if (!error || (error as { name?: string }).name === "CancelledError") return;
      const answered = serverError(error);
      if (!answered || answered.status >= 500) net.reportFailure();
    };
    qc.getQueryCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "error") noAnswer(e.action.error);
    });
    qc.getMutationCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "error") noAnswer(e.action.error);
    });

    if (this.state.usable) {
      try {
        const s = indexedDbStorage();
        const { deviceKey, queue } = await restorePanel(s, qc, makeKey);
        this.deviceKey = deviceKey;
        keepQueries(s, qc);
        this.storage = s;
        this.patch(queue);
      } catch {
        this.storage = null;
        this.patch({ usable: false });
      }
    }

    if (typeof BroadcastChannel === "function") {
      this.channel = new BroadcastChannel(CHANNEL);
      this.channel.onmessage = (e: MessageEvent) => {
        // Sending goes on by itself when the server says that the user this tab shows is still the one signed in.
        if (e.data === SESSION_CHANGED) void this.sessionInDoubt().then(() => this.kick());
        else void this.refresh();
      };
    }
    window.setInterval(() => void this.kick(), BACKGROUND_PASS_MS);
    // The moment this browser gets the indicator's port it becomes a weighbridge computer: numbers are fetched then.
    let hadPort = linkHasPort();
    scaleLink.watch(() => {
      const has = linkHasPort();
      if (has && !hadPort) void this.kick();
      hadPort = has;
    });

    this.patch({ ready: true, online: net.isOnline() });
    net.start(`${import.meta.env.BASE_URL}api/healthz`, firstScreenHint()?.then(screen => screen === "panel"));
  }

  /** Who this screen shows as signed in. Only this user's operations are sent, and only while the server agrees that it is them. */
  setUser(user: SessionUser | null): void {
    const before = this.gate.shown();
    const same = before?.id === user?.id && before?.createsScaleRecords === user?.createsScaleRecords;
    this.gate.set(user);
    if (user && !same) void this.kick();
  }

  /** The signed-in user's answers kept on this computer are removed (sign-out, or a session the server no longer knows). */
  async forgetSession(): Promise<void> {
    this.gate.set(null);
    if (this.storage) await forgetQueries(this.storage).catch(() => undefined);
  }

  /**
   * This tab has just signed somebody in or out. The session is shared by all
   * tabs of the browser: the others are told, and none of them sends anything
   * more before it has asked the server who is signed in now.
   */
  sessionChanged(): void {
    try {
      this.channel?.postMessage(SESSION_CHANGED);
    } catch {
      /* a tab that was not told is still refused by the server, operation by operation */
    }
  }

  /** The session may have changed hands (another tab said so, or the server refused an operation as somebody else's). */
  private sessionInDoubt(): Promise<void> {
    this.gate.doubt();
    return this.settleSession();
  }

  /**
   * Asks the server who is signed in and tells the gate. The answer also goes
   * to the screen (it is the same request the sign-in state is drawn from), so
   * a tab that shows the previous user moves to the sign-in screen or to the
   * new user by itself. No answer — the doubt stays and nothing is sent.
   */
  private settleSession(): Promise<void> {
    this.settling ??= (async () => {
      const qc = this.qc;
      if (!qc) return;
      const key = getGetMeQueryKey();
      const since = Date.now();
      try {
        await qc.refetchQueries({ queryKey: key });
        const state = qc.getQueryState<AuthSession>(key);
        if (!state || state.fetchStatus !== "idle") return;
        if (state.status === "success" && state.data && state.dataUpdatedAt >= since) {
          this.gate.confirm(state.data.user.id);
        } else if (state.status === "error" && state.errorUpdatedAt >= since) {
          const answered = serverError(state.error);
          if (answered && (answered.status === 401 || answered.status === 403)) this.gate.confirm(null);
        }
      } catch {
        /* asked again before the next attempt to send */
      } finally {
        this.settling = null;
      }
    })();
    return this.settling;
  }

  /** Sends what waits, now. Resolves when the attempt is over. */
  syncNow(): Promise<void> {
    return net.check().then(() => this.kick());
  }

  private onNet(): void {
    const online = net.isOnline();
    if (online !== this.state.online) this.patch({ online });
    if (online) void this.kick();
  }

  private async refresh(): Promise<void> {
    const s = this.storage;
    if (!s) return;
    try {
      this.patch(await s.tx(readQueue));
    } catch {
      /* the next change reads again */
    }
  }

  private announce(): void {
    try {
      this.channel?.postMessage("changed");
    } catch {
      /* the other tabs read again on their own next change */
    }
  }

  /** One thing at a time in this tab. */
  private inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  // A waiting ticket is not a success. Announce only the transition to
  // applied in the sending tab, and only to the signed-in scale operator.
  private async confirmedLater(entry: OfflineOp, id: number) {
    const mine = () => this.gate.sender()?.id === entry.userId
      && this.qc?.getQueryData<AuthSession>(getGetMeQueryKey())?.user.role === "op_1c";
    if (!mine() || !entry.record) return;
    const [{ scaleSaved }, detail] = await Promise.all([
      import("../scale-success"),
      timed(SEND_TIMEOUT_MS, signal => getRecord(id, { signal })).catch(() => null),
    ]);
    if (mine()) scaleSaved(entry.record.plateNumber, detail?.operatorNo ?? id);
  }

  private deps(): (SyncDeps & { storage: OfflineStorage; user: SessionUser; halted: () => boolean }) | null {
    const user = this.gate.shown();
    if (!this.storage || !user || !this.deviceKey) return null;
    return {
      storage: this.storage, user, deviceKey: this.deviceKey, send: this.send, now: () => new Date(),
      appliedEntry: (entry, id) => { void this.confirmedLater(entry, id).catch(() => {}); },
      // Checked before every operation: a pass that is under way stops the moment the session comes into doubt.
      halted: () => this.gate.sender()?.id !== user.id,
    };
  }

  /** Whether `user`'s operations may be sent now; asks the server first when the session is in doubt. */
  private async maySend(user: SessionUser): Promise<boolean> {
    // The operator may be waiting at the form: a server that does not answer in time leaves the operation kept, as with any other send.
    if (this.gate.inDoubt()) await Promise.race([this.settleSession(), new Promise<void>((done) => setTimeout(done, SEND_TIMEOUT_MS))]);
    return this.gate.sender()?.id === user.id;
  }

  private send = async (wire: OfflineOperation): Promise<SendOutcome> => {
    try {
      const headers = wire.kind === "record" && wire.onConflict === "reject" ? { "X-SB-Record-Detail": "1" } : undefined;
      const result = await timed(SEND_TIMEOUT_MS, (signal) => submitOfflineOperation(wire, { signal, headers }));
      net.reportSuccess();
      return { kind: "result", result };
    } catch (e) {
      const answered = serverError(e);
      if (!answered) {
        net.reportFailure();
        return { kind: "network" };
      }
      // An answer of a proxy in front of a server that is down is not the server's answer.
      if (answered.status < 500) net.reportSuccess();
      if (answered.status === 401) return { kind: "auth" };
      if (answered.status === 409 && (answered.data as { code?: unknown } | null)?.code === WRONG_ACCOUNT) return { kind: "account" };
      const message = (answered.data as { error?: unknown } | null)?.error;
      return { kind: "refused", status: answered.status, message: typeof message === "string" && message ? message : t("common.errorText"), data: answered.data };
    }
  };

  /** The session is over on the server: the sign-in screen has to come up. */
  private sessionOver(): void {
    void this.qc?.invalidateQueries({ queryKey: getGetMeQueryKey() });
  }

  private serverChanged(refetchType: "active" | "none" = "active"): void {
    void this.qc?.invalidateQueries({
      refetchType,
      predicate: (q) => {
        const first = q.queryKey[0];
        return affected(first, ["scale"], q.queryKey[1]) || typeof first === "string" && TOUCHED.some((p) => first === p || first.startsWith(`${p}/`));
      },
    });
  }

  /** Background work: more receipt numbers when few are left (on a weighbridge computer), then everything that waits. */
  private async kick(): Promise<void> {
    const d = this.deps();
    if (!net.isOnline() || !d || !(await this.maySend(d.user))) return;
    await this.ensureNumbers();
    await this.inTurn(() => this.pass(undefined));
  }

  private async pass(waitMs: number | undefined): Promise<void> {
    const d = this.deps();
    if (!d || !net.isOnline() || d.halted()) return;
    const mine = (await listOps(d.storage)).filter((o) => o.userId === d.user.id);
    const toSend = mine.some((o) => o.state === "pending");
    if (!toSend) {
      if ((await prune(d.storage, new Date())) > 0) await this.refresh();
      return;
    }
    this.patch({ sending: true });
    try {
      const done = await withLock(SEND_LOCK, waitMs, () => syncPass(d.storage, { ...d, userId: d.user.id }));
      if (done?.stopped === "auth") this.sessionOver();
      if (done?.stopped === "account") void this.sessionInDoubt();
      if (done && done.answered > 0) this.serverChanged();
      await prune(d.storage, new Date());
    } catch {
      /* the database could not be read or written: the next pass tries again */
    } finally {
      await this.refresh();
      if (this.state.sending) this.patch({ sending: false });
      this.announce();
    }
  }

  private ensureNumbers(): Promise<void> {
    const d = this.deps();
    if (!d || !d.user.createsScaleRecords || !net.isOnline()) return Promise.resolve();
    this.topUp ??= (async () => {
      try {
        if (!(await hasIndicator())) return;
        askToKeepStorage();
        await withLock(RANGE_LOCK, undefined, async () => {
          if ((await numbersLeft(d.storage)) >= LOW_WATER) return;
          // The key stays on this computer until the answer is stored: an answer that never arrives is asked for again, not replaced by a new block.
          const requestKey = await rangeRequestKey(d.storage, makeKey);
          const range = await timed(SEND_TIMEOUT_MS, (signal) => requestReceiptRange({ deviceKey: d.deviceKey, requestKey }, { signal }));
          await storeRange(d.storage, range, requestKey);
        });
      } catch (e) {
        // The server may refuse (this browser holds enough unused numbers already); no answer at all means it is gone.
        if (!serverError(e)) net.reportFailure();
      } finally {
        this.topUp = null;
        await this.refresh();
      }
    })();
    return this.topUp;
  }

  /** A new weighbridge record: kept here with its receipt number first, then sent. */
  async createRecord(record: RecordInput, draft?: DraftSlot): Promise<ActionResult> {
    const d = this.deps();
    if (!d) return { kind: "unavailable" };
    let op: OfflineOp | null;
    try {
      const add = () => addRecordOp(d.storage, { user: d.user, record, at: new Date(), makeKey, draft });
      op = await add();
      if (!op && net.isOnline()) {
        await this.ensureNumbers();
        op = await add();
      }
    } catch (e) {
      if (e instanceof DraftChanged) return { kind: "already" };
      return { kind: "unavailable" };
    }
    if (!op) return { kind: "noNumbers" };
    const result = await this.deliver(op);
    if (this.state.numbers < LOW_WATER) void this.ensureNumbers();
    return result;
  }

  /** The exit of a truck that is on site. */
  async registerExit(target: Target, exit: RecordExit): Promise<ActionResult> {
    const d = this.deps();
    if (!d) return { kind: "unavailable" };
    let op: OfflineOp | "already";
    try {
      op = await addExitOp(d.storage, { user: d.user, target, exit, at: new Date(), makeKey });
    } catch {
      return { kind: "unavailable" };
    }
    if (op === "already") return { kind: "already" };
    return this.deliver(op);
  }

  /** A receipt about to go to the printer. `null` — it could not be noted, so nothing may be printed. */
  async logPrint(target: Target): Promise<OfflineOp | null> {
    const d = this.deps();
    if (!d) return null;
    try {
      const op = await addPrintOp(d.storage, { user: d.user, target, at: new Date(), makeKey });
      await this.refresh();
      this.announce();
      void this.kick();
      return op;
    } catch {
      return null;
    }
  }

  private async deliver(op: OfflineOp): Promise<ActionResult> {
    const d = this.deps();
    this.announce();
    try {
      if (!d || !net.isOnline()) return { kind: "kept", op, why: "offline" };
      if (!(await this.maySend(d.user))) return { kind: "kept", op, why: "account" };
      const result = await this.inTurn(() =>
        withLock(SEND_LOCK, LOCK_WAIT_MS, async (): Promise<ActionResult> => {
          // Read the queue once under the cross-tab lock, for both delivery
          // and the on-screen indicators. Keep the strict disk write first.
          const queue = await d.storage.tx(readQueue);
          this.patch(queue);
          const { ops } = queue;
          if (d.halted()) return { kind: "kept", op, why: "account" };
          const current = ops.find((o) => o.clientKey === op.clientKey);
          // Another tab sent it while this one was waiting for its turn.
          if (current && current.state !== "pending") return this.settled(current);
          if (!current) return { kind: "kept", op, why: "later" };

          if (canSendNow(ops, current)) {
            const now = await sendNow(d.storage, d, current);
            if (now.outcome === "rejected") return { kind: "rejected", status: now.status, message: now.message, data: now.data };
            if (now.outcome === "kept") {
              if (now.why === "auth") this.sessionOver();
              if (now.why === "account") void this.sessionInDoubt();
              return { kind: "kept", op: current, why: now.why === "offline" || now.why === "account" ? now.why : "later" };
            }
            // A successful entry navigates straight to its record. Let the
            // destination load instead of reloading all outstanding form fields.
            this.serverChanged(now.op.kind === "record" && now.op.state === "applied" && now.op.serverRecordId != null ? "none" : "active");
            return this.settled(now.op, now.detail);
          }

          // Something made earlier still waits: everything goes in order, and a broken rule is kept for Admin.
          const done = await syncPass(d.storage, {
            ...d, userId: d.user.id,
            appliedEntry: (entry, id) => {
              // The current form already handles this operation's result.
              if (entry.clientKey !== op.clientKey) d.appliedEntry?.(entry, id);
            },
          });
          if (done.stopped === "auth") this.sessionOver();
          if (done.stopped === "account") void this.sessionInDoubt();
          if (done.answered > 0) this.serverChanged();
          const after = await getOp(d.storage, op.clientKey);
          if (after && after.state !== "pending") return this.settled(after);
          return { kind: "kept", op: after ?? current, why: done.stopped === "offline" || done.stopped === "account" ? done.stopped : "later" };
        }),
      );
      return result ?? { kind: "kept", op, why: "later" };
    } catch {
      return { kind: "kept", op, why: "later" };
    } finally {
      await this.refresh();
      this.announce();
    }
  }

  private settled(op: OfflineOp, detail?: RecordDetail): ActionResult {
    return op.state === "applied" ? { kind: "saved", op, recordId: op.serverRecordId ?? null, detail } : { kind: "kept", op, why: "later" };
  }
}

export const offline = new OfflineRuntime();
