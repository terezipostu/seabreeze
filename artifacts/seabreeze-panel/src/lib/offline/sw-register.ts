/**
 * The service worker keeps the panel's own files (the page, the scripts, the
 * styles, the logo) in the browser, so the panel opens — and opens again
 * after a reload — while the server cannot be reached. It never touches a
 * request to the server's API. Built and registered in the production build
 * only.
 */
let newer = false;

export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  const base = import.meta.env.BASE_URL;
  // A page that is already under a worker gets a new one when a new version is published.
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadWorker) newer = true;
  });
  window.addEventListener("load", () => {
    const register = () => {
      void navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => undefined);
    };
    // A fresh install fills the entire offline cache. Give the initial
    // session and screen priority. Existing offline clients check at once.
    if (hadWorker) register();
    else window.setTimeout(register, 1_200);
  }, { once: true });
}

/** A newer version of the panel has been fetched; the page picks it up with its next full load. */
export function newerVersionReady(): boolean {
  return newer;
}
