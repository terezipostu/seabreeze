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
