// Offline forms need to stay available even on a busy computer. Prefer a
// separate idle slot per import, with one deadline for the entire queue.
// Explicit navigation always calls the shared route loader directly.
export function prepareOfflinePages(register: boolean, preload: (path: string) => Promise<unknown> | undefined) {
  const paths = register ? ["/records/new", "/on-site", "/waiting"] : ["/on-site", "/waiting"];
  let idle: number | undefined;
  const hasIdle = typeof window.requestIdleCallback === "function";
  const deadline = window.setTimeout(() => {
    if (idle !== undefined) window.cancelIdleCallback(idle);
    idle = undefined;
    for (const path of paths.splice(0)) void preload(path);
  }, hasIdle ? 4000 : 1500);
  function next() {
    if (!paths.length) return;
    idle = window.requestIdleCallback(() => {
      idle = undefined;
      const path = paths.shift();
      if (!path) return;
      const loading = preload(path);
      if (!paths.length) window.clearTimeout(deadline);
      else if (loading) void loading.then(next, next);
      else next();
    });
  }
  if (hasIdle) next();
  return () => {
    paths.length = 0;
    window.clearTimeout(deadline);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}
