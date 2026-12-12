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
