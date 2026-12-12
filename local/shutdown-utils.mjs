/** Wait for the API child to exit after asking it to drain over IPC.
 * Never send a Windows kill signal as a first resort. Only the caller-owned
 * child is eligible for the bounded fallback. An already exited or failed
 * spawn is not treated as a successful drain unless its code is zero.
 */
export function requestApiStop(child, { timeoutMs = 135_000, force }) {
  if (!child?.pid) return Promise.resolve({ code: null, signal: null, forced: false });
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode, forced: false });
  }
  return new Promise((resolve, reject) => {
    let done = false;
    let timer;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.removeListener("exit", onExit);
      resolve(result);
    };
    const onExit = (code, signal) => finish({ code, signal, forced: false });
    child.once("exit", onExit);
    timer = setTimeout(() => {
      // Finish the wait as incomplete BEFORE attempting force; synchronous exit
      // notifications must not accidentally turn a forced stop into success.
      finish({ code: null, signal: null, forced: true });
      try { force(); } catch { /* caller already receives an incomplete result */ }
    }, timeoutMs);
    try {
      if (child.connected) child.send("seabreeze:shutdown", () => {});
      // A disconnected API also listens for parent disconnect. Give it the
      // same bounded grace period rather than killing it immediately.
    } catch {
      // IPC may be closing; continue waiting for exit or the bounded fallback.
    }
  });
}
