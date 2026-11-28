/**
 * Development build only — never part of a production bundle (loaded behind
 * `import.meta.env.DEV` in `main.tsx`) and never visible on screen.
 *
 * A stand-in for the indicator's serial port, so that the screens which need a
 * weight can be checked by a script on a machine with no indicator. It is
 * driven from the browser console / a test script through `window.__sbScale`:
 *
 *   await __sbScale.attach()              // the stand-in becomes "the port"
 *   __sbScale.show({ kg: 23450 })         // the indicator shows a stable gross 23 450 kg
 *   __sbScale.show({ kg: 23450, status: "US" })   // … the same, still moving
 *   __sbScale.show({ kg: 9800, mode: "NT" })      // … a net weight
 *   __sbScale.silent()                    // port open, the indicator sends nothing
 *   __sbScale.feed("53542c…0d0a")         // raw bytes as hex, once
 *   __sbScale.lineError("ParityError")    // the port reports a line error
 *   __sbScale.unplug()                    // the cable is pulled
 *   await __sbScale.detach()              // back to the real port
 */
import { cas22Frame, type FrameMode, type FrameStatus } from "@workspace/scale/testing";
import { hexToBytes } from "@workspace/scale";
import { scaleLink, type PortDriver } from "./scale";

type Shown = { kg: number; status?: FrameStatus; mode?: FrameMode; hold?: boolean };

const STREAM_EVERY_MS = 100;

let deliver: ((chunk: Uint8Array) => void) | null = null;
let fail: ((name: string) => void) | null = null;
let finish: ((how: "lost" | "closed") => void) | null = null;
let streaming: ReturnType<typeof setInterval> | null = null;
let failOpen = false;

function stopStream(): void {
  if (streaming) clearInterval(streaming);
  streaming = null;
}

const driver: PortDriver = {
  async open() {
    if (failOpen) throw new Error("Failed to open serial port.");
  },
  read(onBytes, onPortError) {
    deliver = onBytes;
    fail = onPortError;
    return new Promise((resolve) => {
      finish = resolve;
    });
  },
  async write() {
    // the stand-in streams; a request byte changes nothing
  },
  async close() {
    stopStream();
    deliver = null;
    fail = null;
    finish?.("closed");
    finish = null;
  },
};

const api = {
  attach: (options: { failOpen?: boolean } = {}) => {
    failOpen = !!options.failOpen;
    return scaleLink.attachDriver(driver);
  },
  detach: () => scaleLink.attachDriver(null),
  show(shown: Shown) {
    stopStream();
    const bytes = cas22Frame({ data: String(shown.kg), status: shown.status, mode: shown.mode, hold: shown.hold, zero: shown.kg === 0 });
    const send = () => deliver?.(bytes);
    send();
    streaming = setInterval(send, STREAM_EVERY_MS);
  },
  silent: stopStream,
  feed(hex: string) {
    const bytes = hexToBytes(hex.replace(/\s/g, ""));
    if (!bytes) throw new Error("hex expected");
    deliver?.(bytes);
  },
  /** The stream stops with the error, as it does when the cable is disturbed. */
  lineError(name: string) {
    stopStream();
    fail?.(name);
  },
  unplug() {
    stopStream();
    deliver = null;
    fail = null;
    finish?.("lost");
    finish = null;
  },
};

(window as unknown as { __sbScale: typeof api }).__sbScale = api;
