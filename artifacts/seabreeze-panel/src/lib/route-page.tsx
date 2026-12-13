import { useEffect, useState, type ComponentType } from "react";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { routeResource } from "./route-resource";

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
    return (
      <div className="sb-route-loading space-y-3" data-testid="page-loading" role="status" aria-label={t("app.loading")}>
        <SkeletonBlock className="h-10 w-[min(260px,100%)]" />
        <SkeletonBlock className="h-[320px]" />
      </div>
    );
  }
  return Object.assign(RoutePage, { preload: () => resource.load().catch(() => undefined) });
}

export function preloadRoute(path: string) {
  return routes.get(path)?.()?.catch(() => undefined);
}

/** Warm only a link the user is about to follow. Avoid sweeping across
 * the whole sidebar when the pointer is just travelling past it. */
export function useRouteIntent() {
  useEffect(() => {
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    let timer: number | undefined;
    const cancel = () => window.clearTimeout(timer);
    function intent(event: Event) {
      if (!(event.target instanceof Element)) return;
      const item = event.target.closest<HTMLElement>("a[href], [data-panel-route]");
      if (!item) return;
      const href = item.getAttribute("href");
      const path = item.dataset.panelRoute ?? (href?.startsWith(base + "/") ? href.slice(base.length).split(/[?#]/)[0] : undefined);
      if (!path || !routes.has(path)) return;
      cancel();
      if (event.type === "pointerover") timer = window.setTimeout(() => preloadRoute(path), 45);
      else preloadRoute(path);
    }
    document.addEventListener("pointerover", intent);
    document.addEventListener("pointerout", cancel);
    document.addEventListener("pointerdown", intent);
    document.addEventListener("focusin", intent);
    return () => {
      cancel();
      document.removeEventListener("pointerover", intent);
      document.removeEventListener("pointerout", cancel);
      document.removeEventListener("pointerdown", intent);
      document.removeEventListener("focusin", intent);
    };
  }, []);
}
