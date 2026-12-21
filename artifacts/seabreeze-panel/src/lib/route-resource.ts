/** A route's code is shared by hover, focus and navigation. Never store user data here. */
export function routeResource<T>(load: () => Promise<T>) {
  let ready: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    current: () => ready,
    load() {
      if (!pending) {
        pending = load().then(
          value => (ready = value),
          error => {
            pending = undefined;
            throw error;
          },
        );
      }
      return pending;
    },
  };
}

/** Resolve module names only. Do not carry IDs, filters or personal data into a cache. */
export function routeModulePath(target: string, known: { has(path: string): boolean }) {
  const path = target.split(/[?#]/,1)[0]!.replace(/(.+)\/$/, "$1");
  if (known.has(path)) return path;
  const record = /^\/(records|vehicles|drivers)\/[1-9]\d*(\/receipt)?$/.exec(path);
  const key = record ? "/" + record[1] + "/:id" + (record[2] ?? "") :
    /^\/waiting\/[\w-]+$/.test(path) ? "/waiting/:key" : "";
  return key && known.has(key) ? key : undefined;
}
