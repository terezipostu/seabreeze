import { canPrepareRead } from "./entry-hint";
import { useEffect, useState, type ComponentType } from "react";
import { RouteSkeleton } from "@/components/sb/motion-skeleton";
import { routeResource, routeModulePath } from "./route-resource";

const routes = new Map<string, () => Promise<unknown> | undefined>();

/**
 * React's Suspense fallback can remain visible for ~300 ms even for cached
 * imports. Subscribe only the mounted page to its import and show it as soon
 * as it resolves. Route guards still own rendering and all data access.
 */
export function routePage(load: () => Promise<{ default: ComponentType }>, path?: string, Loading?: ComponentType) {
  const resource = routeResource(load);
  if (path) routes.set(path, () => resource.current() ? undefined : resource.load());

  function RoutePage() {
    const [module, setModule] = useState(resource.current);
    const [failure, setFailure] = useState<{ error: unknown }>();
    useEffect(() => {
      if (module) return;
      let active = true;
      resource.load().then(
        next => { if (active) setModule(next); },
        error => { if (active) setFailure({ error }); },
      );
      return () => { active = false; };
    }, [module]);
    if (failure) throw failure.error;
    if (module) {
      const Page = module.default;
      return <Page />;
    }
    if (Loading) return <Loading />;
    return <RouteSkeleton path={path} />;
  }
  return Object.assign(RoutePage, { preload: () => resource.load().catch(() => undefined) });
}

export function preloadRoute(path: string) {
  const key = routeModulePath(path, routes);
  return key ? routes.get(key)?.()?.catch(() => undefined) : undefined;
}

/** Warm only a link the user is about to follow. Avoid sweeping across
 * the whole sidebar when the pointer is just travelling past it. */
export function useRouteIntent(prepare?: (path: string, hasSearch: boolean, activated: boolean) => void) {
  useEffect(() => {
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    let timer: number | undefined;
    let pending: HTMLElement | undefined;
    function cancel() {
      window.clearTimeout(timer);
      pending = undefined;
    }
    function leave(e: PointerEvent) {
      if (pending && !(e.relatedTarget instanceof Node && pending.contains(e.relatedTarget))) cancel();
    }
    function intent(event: Event) {
      if (!(event.target instanceof Element) || !canPrepareRead()) return;
      if (event instanceof MouseEvent && (event.button > 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey)) return;
      const item = event.target.closest<HTMLElement>("a[href], [data-panel-route]");
      if (!item || item.hasAttribute("download") || item.getAttribute("target")==="_blank") return;
      if (event.type === "pointerover" && item === pending) return;
      const href = item.getAttribute("href");
      const path = item.dataset.panelRoute ?? (href?.startsWith(base + "/") ? href.slice(base.length).split(/[?#]/)[0] : undefined);
      if (!path || !routeModulePath(path, routes)) return;
      cancel();
      const warm = () => {
        pending = undefined;
        if (!item.isConnected || !canPrepareRead()) return;
        void preloadRoute(path);
        prepare?.(path, !!href?.includes("?"), event.type === "pointerdown" || event.type === "click");
      };
      if (event.type === "pointerover") {
        pending = item;
        timer = window.setTimeout(warm, 90);
      } else warm();
    }
    document.addEventListener("pointerover", intent);
    document.addEventListener("pointerout", leave);
    document.addEventListener("pointerdown", intent);
    document.addEventListener("focusin", intent);
    document.addEventListener("click", intent, true);
    return () => {
      cancel();
      document.removeEventListener("pointerover", intent);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("pointerdown", intent);
      document.removeEventListener("focusin", intent);
      document.removeEventListener("click", intent, true);
    };
  }, [prepare]);
}
