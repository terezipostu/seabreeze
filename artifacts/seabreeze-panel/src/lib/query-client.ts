import { liveFreshness } from './live-updates';
import { QueryClient } from '@tanstack/react-query';

/**
 * One client for the whole panel. Requests wait while the server cannot be
 * reached (see `lib/offline/runtime`) and go out again on their own once it
 * can; a form that is being saved does not wait — it fails at once, so the
 * button never stays pressed for good.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1 },
    mutations: { networkMode: 'always' },
  },
});

// Reopening a view reuses its exact period, direction and page. TanStack
// revalidates stale data in the background and explicit invalidation always
// wins. Do not extend freshness for session, approval, record or edit reads.
for (const endpoint of [
  '/api/dashboard/summary',
  '/api/dashboard/construction',
  '/api/dashboard/shift',
  '/api/hauling/dashboard',
  '/api/cargo/overview',
]) {
  queryClient.setQueryDefaults([endpoint], {
    staleTime: liveFreshness(2_000),
    refetchOnWindowFocus: true,
    refetchOnMount: true,
  });
}
// Repeated fast switches can remount the badges several times per second.
// Only counts share this short freshness window, never lists or decisions.
for (const endpoint of ['/api/devices/count', '/api/bot/requests/count', '/api/cargo/count']) {
  queryClient.setQueryDefaults([endpoint], { staleTime: 2_000 });
}
// The notice is mounted on login, the picker and all four department shells.
queryClient.setQueryDefaults(['/api/notices/current'], { staleTime: 5_000 });

// Bound the many distinct page/search variants retained after their last
// observer goes away. The offline store and unsent operations are separate.
for (const endpoint of [
  '/api/records', '/api/hauling/receipts', '/api/hauling/shifts',
  '/api/warehouse/requests', '/api/bot/requests', '/api/cargo',
]) {
  queryClient.setQueryDefaults([endpoint], { gcTime: 90_000 });
}

// Lists without a live stream keep their previous immediate refetch policy.
for (const endpoint of ['/api/hauling/receipts', '/api/hauling/shifts', '/api/records/on-site']) {
  queryClient.setQueryDefaults([endpoint], { staleTime: liveFreshness() });
}
