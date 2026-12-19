/**
 * Indicator link (v2.6).
 *
 * The CAS CI-200A indicator sits on a serial port of the weighbridge computer
 * (COM1). The browser reads it through the Web Serial API (Chrome / Edge):
 * the operator chooses the port once, the browser remembers the permission,
 * and from then on the panel opens the port by itself with the settings kept
 * on the server.
 *
 * A weight enters a record only through `takeNow()`: the latest line of the port
 * has to be an official weight of this very moment (recognised, stable, gross,
 * above zero, and the same as the line before it). Nothing is typed and
 * nothing is invented — when the port is closed, silent or still moving,
 * `takeNow()` refuses the reading.
 *
 * One link per browser tab: the port stays open while the operator moves
 * between screens.
 */
import { useSyncExternalStore } from "react";
import {
  FRESH_MS,
  FrameSplitter,
  bytesToHex,
  bytesToPrintable,
  decideLive,
  frameToHex,
  parseFrame,
  requestBytes,
  sameConnection,
  type LiveDecision,
  type LiveReject,
  type ParsedFrame,
  type ScaleConnection,
  type TimedFrame,
} from "@workspace/scale";

export type WeighingKind = "gross" | "tare";

/** A reading as it is sent to the server together with the record. */
export type TakenReading = {
  kind: WeighingKind;
  /** The indicator line the weight was decoded from, CR LF included, lower-case hex. */
  rawHex: string;
  weightKg: number;
  /** Wall-clock time of the moment the operator took the reading (ISO). */
  readAt: string;
  /** Made here, once per reading: the server never stores the same reading twice. */
  clientKey: string;
};

/**
 * - `unsupported` — the browser has no Web Serial
 * - `searching`   — the browser is being asked for the port chosen earlier (the first answer can take seconds)
 * - `no_port`     — no port has been chosen on this computer yet
 * - `closed`      — a port is remembered; waiting for the settings to open it
 * - `opening`     — the port is being opened
 * - `open`        — the port is open and being read
 * - `busy`        — the port could not be opened (another program holds it, or the device is not there)
 * - `lost`        — the port was open and went away (cable, power)
 */
export type LinkStatus = "unsupported" | "searching" | "no_port" | "closed" | "opening" | "open" | "busy" | "lost";

export type LinkSnapshot = {
  status: LinkStatus;
  /** The latest line of the port while it is fresh; `null` when nothing is arriving. */
  frame: ParsedFrame | null;
  /** The last two frames agree, are official and are both still fresh. */
  canRead: boolean;
  /** What the browser said when the port failed to open. */
  detail: string | null;
};

/** One row of the set-up screen's raw view. Identical consecutive lines are counted, not repeated. */
export type RawLine = {
  id: number;
  /** Printable rendering of the bytes. */
  text: string;
  hex: string;
  frame: ParsedFrame | null;
  /** A line-level error the browser reported instead of bytes (parity, framing, overrun, break). */
  portError: string | null;
  count: number;
};

/** Why `take()` refused: the state of the port, or the state of the latest line. */
export type ReadRefusal = Exclude<LinkStatus, "open"> | LiveReject;

export class ScaleReadError extends Error {
  constructor(readonly reason: ReadRefusal) {
    super(reason);
    this.name = "ScaleReadError";
  }
}

/**
 * What the link needs from a port. The real one wraps a Web Serial port; the
 * development build can attach a stand-in that is fed frames by a test script.
 */
export type PortDriver = {
  open(connection: ScaleConnection): Promise<void>;
  /** Delivers received bytes until the port ends; resolves with the way it ended. */
  read(onBytes: (chunk: Uint8Array) => void, onPortError: (name: string) => void): Promise<"lost" | "closed">;
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
};

// ---------------------------------------------------------------- Web Serial

// The DOM typings shipped with TypeScript do not include Web Serial.
type SerialPortLike = {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: {
    baudRate: number;
    dataBits: number;
    stopBits: number;
    parity: string;
    flowControl: string;
    bufferSize?: number;
  }): Promise<void>;
  close(): Promise<void>;
  forget?: () => Promise<void>;
};
type SerialLike = {
  getPorts(): Promise<SerialPortLike[]>;
  requestPort(): Promise<SerialPortLike>;
  addEventListener(type: "connect" | "disconnect", listener: (e: Event) => void): void;
};

function serialApi(): SerialLike | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { serial?: SerialLike }).serial ?? null;
}

function serialDriver(port: SerialPortLike): PortDriver {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let closing = false;
  return {
    async open(c) {
      closing = false;
      await port.open({
        baudRate: c.baudRate,
        dataBits: c.dataBits,
        stopBits: c.stopBits,
        parity: c.parity,
        flowControl: c.flowControl,
        bufferSize: 4096,
      });
    },
    async read(onBytes, onPortError) {
      // A parity, framing, overrun or break error ends the current stream only:
      // the port hands out a new one. When the device is gone, `readable` is null.
      while (port.readable && !closing) {
        reader = port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value?.length) onBytes(value);
          }
        } catch (err) {
          if (!closing) onPortError(err instanceof Error ? err.name : "Error");
        } finally {
          try {
            reader.releaseLock();
          } catch {
            // the stream is already gone
          }
          reader = null;
        }
      }
      return closing ? "closed" : "lost";
    },
    async write(bytes) {
      if (!port.writable) return;
      const writer = port.writable.getWriter();
      try {
        await writer.write(bytes);
      } finally {
        writer.releaseLock();
      }
    },
    async close() {
      closing = true;
      try {
        await reader?.cancel();
      } catch {
        // nothing to cancel
      }
      try {
        await port.close();
      } catch {
        // already closed or gone
      }
    },
  };
}

// ---------------------------------------------------------------- the link

/** How many distinct lines the set-up screen keeps. */
const RAW_LINES = 40;
/** How long `take()` waits for the second identical line before it gives up. */
const SETTLE_WAIT_MS = 1500;
/** In request mode the indicator is asked this often while the port is open. */
const REQUEST_EVERY_MS = 300;

function newClientKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function frameSignature(f: ParsedFrame | null): string {
  if (!f) return "-";
  if (f.type === "weight") return `w${f.format}${f.milli}${f.unit}${f.stable ? 1 : 0}${f.mode}${f.hold ? 1 : 0}`;
  if (f.type === "diagnostic") return `d${f.text}`;
  if (f.type === "overload") return "o";
  return `u${f.problem}`;
}

/** Exported for the tests; the panel uses the one `scaleLink` below. */
export class ScaleLink {
  private driver: PortDriver | null = null;
  private port: SerialPortLike | null = null;
  private wanted: ScaleConnection | null = null;
  private openWith: ScaleConnection | null = null;
  /** Every open attempt gets a number; callbacks of an older attempt are ignored. */
  private attempt = 0;
  private status: LinkStatus = "searching";
  private detail: string | null = null;
  private started = false;
  /** Every look-up of the remembered port gets a number; an answer that arrives after a newer choice is dropped. */
  private lookup = 0;

  private splitter = new FrameSplitter();
  private last: TimedFrame | null = null;
  private previous: TimedFrame | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private requestTimer: ReturnType<typeof setInterval> | null = null;
  private lineWaiters: (() => void)[] = [];

  private snapshot: LinkSnapshot = { status: "searching", frame: null, canRead: false, detail: null };
  private signature = "";
  private listeners = new Set<() => void>();

  private lines: RawLine[] = [];
  private lineSeq = 0;
  private lineListeners = new Set<() => void>();
  private linesDirty = false;

  // ------------------------------------------------------------ subscriptions

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.start();
    return () => this.listeners.delete(listener);
  };
  getSnapshot = (): LinkSnapshot => this.snapshot;

  /** Like `subscribe`, but only listens: it does not make this tab look for the port or open it. */
  watch = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribeLines = (listener: () => void): (() => void) => {
    this.lineListeners.add(listener);
    return () => this.lineListeners.delete(listener);
  };
  getLines = (): RawLine[] => this.lines;

  private publish(): void {
    const now = performance.now();
    const frame = this.status === "open" && this.last && now - this.last.at <= FRESH_MS ? this.last.frame : null;
    const canRead = !!frame && decideLive(this.last, this.previous, now).ok;
    // The earlier line may expire before the displayed one. Disable capture
    // then, and remove the weight itself when the last line expires.
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    const expires = frame ? (canRead ? this.previous : this.last) : null;
    this.silenceTimer = expires
      ? setTimeout(() => this.publish(), Math.max(1, Math.ceil(expires.at + FRESH_MS - now) + 1))
      : null;
    // Two identical lines have the same frame signature but only the second enables capture.
    const signature = `${this.status}|${this.detail ?? ""}|${frameSignature(frame)}|${canRead}`;
    if (signature === this.signature) return;
    this.signature = signature;
    this.snapshot = { status: this.status, frame, canRead, detail: this.detail };
    for (const l of this.listeners) l();
  }

  private publishLines(): void {
    if (this.linesDirty) return;
    this.linesDirty = true;
    const flush = () => {
      this.linesDirty = false;
      for (const l of this.lineListeners) l();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(flush);
    else setTimeout(flush, 0);
  }

  private setStatus(status: LinkStatus, detail: string | null = null): void {
    this.status = status;
    this.detail = detail;
    this.publish();
  }

  // ------------------------------------------------------------ start-up

  /** Looks for the port the operator chose earlier. Runs once, when the first screen subscribes. */
  private start(): void {
    if (this.started) return;
    this.started = true;
    const serial = serialApi();
    if (!serial) {
      if (!this.driver) this.setStatus("unsupported");
      return;
    }
    serial.addEventListener("connect", () => {
      if (this.status === "lost" || this.status === "busy" || this.status === "no_port") void this.findRemembered();
    });
    serial.addEventListener("disconnect", (e) => {
      const gone: unknown = e.target;
      if (this.port && gone === this.port && this.status === "open") this.ended(this.attempt, "lost");
    });
    void this.findRemembered();
  }

  private async findRemembered(): Promise<void> {
    const serial = serialApi();
    if (!serial || (this.driver && !this.port)) return; // a stand-in driver is attached
    const mine = ++this.lookup;
    let ports: SerialPortLike[] = [];
    try {
      ports = await serial.getPorts();
    } catch {
      ports = [];
    }
    // A port chosen (or a stand-in attached) while the browser was answering wins over this older list.
    if (mine !== this.lookup) return;
    if (this.driver && !this.port) return;
    if (!ports.length) {
      this.port = null;
      this.driver = null;
      this.setStatus("no_port");
      return;
    }
    if (!this.port || !ports.includes(this.port)) {
      this.port = ports[0]!;
      this.driver = serialDriver(this.port);
    }
    await this.open();
  }

  // ------------------------------------------------------------ public actions

  /** The settings to open the port with. A change while the port is open reopens it. */
  configure(connection: ScaleConnection): void {
    const changed = !this.wanted || !sameConnection(this.wanted, connection);
    this.wanted = { ...connection };
    if (!this.driver) return;
    if (this.status === "closed") void this.open();
    else if (changed && (this.status === "open" || this.status === "busy" || this.status === "lost")) void this.open();
  }

  /**
   * Opens the browser's port chooser. Has to be called from a click. The chosen
   * port becomes the only remembered one, so the next visit finds it without asking.
   */
  async choosePort(): Promise<void> {
    const serial = serialApi();
    if (!serial) return;
    let port: SerialPortLike;
    try {
      port = await serial.requestPort();
    } catch {
      return; // the chooser was dismissed
    }
    this.lookup++;
    await this.closeCurrent();
    try {
      for (const other of await serial.getPorts()) if (other !== port) await other.forget?.();
    } catch {
      // forgetting older permissions is best effort
    }
    this.port = port;
    this.driver = serialDriver(port);
    await this.open();
  }

  /** Tries the remembered port again after it was busy or lost. */
  async reconnect(): Promise<void> {
    if (this.port || !serialApi()) await this.open();
    else await this.findRemembered();
  }

  /** Replaces the port with a stand-in: the development build (`scale-dev.ts`) and the tests. */
  async attachDriver(driver: PortDriver | null): Promise<void> {
    this.lookup++;
    await this.closeCurrent();
    this.port = null;
    this.driver = driver;
    if (driver) {
      this.status = "closed";
      await this.open();
    } else if (!serialApi()) {
      this.setStatus("unsupported");
    } else {
      this.setStatus("searching");
      await this.findRemembered();
    }
  }

  private reading(kind: WeighingKind, decision: Extract<LiveDecision, { ok: true }>): TakenReading {
    return {
      kind,
      rawHex: decision.hex,
      weightKg: decision.weightKg,
      readAt: new Date().toISOString(),
      clientKey: newClientKey(),
    };
  }

  /** A form click captures only the stable weight on screen, never a later frame. */
  takeNow(kind: WeighingKind, shown: LinkSnapshot): TakenReading {
    if (this.status !== "open") throw new ScaleReadError(this.status);
    const decision = decideLive(this.last, this.previous, performance.now());
    if (!decision.ok) {
      // Timer callbacks may be delayed by a background tab or busy main thread.
      this.publish();
      throw new ScaleReadError(decision.reason);
    }
    if (!shown.canRead || shown !== this.snapshot) throw new ScaleReadError("settling");
    return this.reading(kind, decision);
  }

  /** The connection diagnostic can wait briefly for the next matching frame. */
  async take(kind: WeighingKind): Promise<TakenReading> {
    if (this.status !== "open") throw new ScaleReadError(this.status);
    const deadline = performance.now() + SETTLE_WAIT_MS;
    for (;;) {
      const decision = decideLive(this.last, this.previous, performance.now());
      if (decision.ok) return this.reading(kind, decision);
      const mayStillCome = decision.reason === "settling" || decision.reason === "no_data";
      const left = deadline - performance.now();
      if (!mayStillCome || left <= 0) throw new ScaleReadError(decision.reason);
      await this.nextLine(left);
      if (this.status !== "open") throw new ScaleReadError(this.status);
    }
  }

  // ------------------------------------------------------------ port life cycle

  private async closeCurrent(): Promise<void> {
    this.attempt++;
    this.stopTimers();
    const driver = this.driver;
    this.openWith = null;
    this.forgetFrames();
    this.publish();
    if (driver && (this.status === "open" || this.status === "opening")) await driver.close();
  }

  private async open(): Promise<void> {
    const driver = this.driver;
    const connection = this.wanted;
    if (!driver) return;
    if (!connection) {
      this.setStatus("closed");
      return;
    }
    await this.closeCurrent();
    const attempt = this.attempt;
    this.setStatus("opening");
    try {
      await driver.open(connection);
    } catch (err) {
      if (attempt !== this.attempt) return;
      this.setStatus("busy", err instanceof Error ? err.message : null);
      return;
    }
    if (attempt !== this.attempt) {
      await driver.close();
      return;
    }
    this.openWith = connection;
    this.setStatus("open");
    if (this.wanted && !sameConnection(this.wanted, connection)) {
      // The settings changed while the port was being opened.
      await this.open();
      return;
    }
    void driver
      .read(
        (chunk) => {
          if (attempt === this.attempt) this.onBytes(chunk);
        },
        (name) => {
          if (attempt === this.attempt) this.onPortError(name);
        },
      )
      .then((how) => this.ended(attempt, how));
    if (connection.requestMode === "request") {
      const ask = () => void driver.write(requestBytes(connection.deviceId)).catch(() => undefined);
      ask();
      this.requestTimer = setInterval(ask, REQUEST_EVERY_MS);
    }
  }

  private ended(attempt: number, how: "lost" | "closed"): void {
    if (attempt !== this.attempt || how !== "lost") return;
    this.attempt++;
    this.stopTimers();
    this.openWith = null;
    this.forgetFrames();
    this.setStatus("lost");
    void this.driver?.close();
  }

  private stopTimers(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (this.requestTimer) clearInterval(this.requestTimer);
    this.silenceTimer = null;
    this.requestTimer = null;
  }

  private forgetFrames(): void {
    this.splitter.reset();
    this.last = null;
    this.previous = null;
    this.wakeWaiters();
  }

  // ------------------------------------------------------------ incoming data

  private onBytes(chunk: Uint8Array): void {
    for (const body of this.splitter.push(chunk)) this.onLine(body);
  }

  private onLine(body: Uint8Array): void {
    const frame = parseFrame(body);
    this.previous = this.last;
    this.last = { at: performance.now(), frame, hex: frameToHex(body) };
    this.addRawLine({ text: bytesToPrintable(body), hex: bytesToHex(body), frame, portError: null });
    this.publish();
    this.wakeWaiters();
  }

  /**
   * A parity, framing, overrun or break error: the line is no longer trusted.
   * Whatever arrived before it is dropped at once — the number leaves the
   * screen and a reading needs two new lines, as after opening the port.
   */
  private onPortError(name: string): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
    this.forgetFrames();
    this.addRawLine({ text: "", hex: "", frame: null, portError: name });
    this.publish();
  }

  private addRawLine(line: Omit<RawLine, "id" | "count">): void {
    const top = this.lines[0];
    if (top && top.hex === line.hex && top.portError === line.portError) {
      this.lines = [{ ...top, count: top.count + 1 }, ...this.lines.slice(1)];
    } else {
      this.lines = [{ ...line, id: ++this.lineSeq, count: 1 }, ...this.lines].slice(0, RAW_LINES);
    }
    this.publishLines();
  }

  private nextLine(maxMs: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.lineWaiters = this.lineWaiters.filter((w) => w !== done);
        resolve();
      }, maxMs);
      this.lineWaiters.push(done);
    });
  }

  private wakeWaiters(): void {
    const waiters = this.lineWaiters;
    this.lineWaiters = [];
    for (const w of waiters) w();
  }

  /** The settings the port is open with right now, if it is open. */
  get openConnection(): ScaleConnection | null {
    return this.openWith;
  }
}

export const scaleLink = new ScaleLink();

/** The state of the port and the latest line; re-renders only when what is shown changes. */
export function useScaleLink(): LinkSnapshot {
  return useSyncExternalStore(scaleLink.subscribe, scaleLink.getSnapshot);
}

/** The raw lines of the port, newest first. */
export function useScaleLines(): RawLine[] {
  return useSyncExternalStore(scaleLink.subscribeLines, scaleLink.getLines);
}
