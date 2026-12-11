/**
 * Tərəzi Shell owns the recurring refresh for shared badge/list keys.
 * A page still observes the same query, can perform an initial load if needed
 * and responds to invalidation or explicit retry, without a second timer or
 * a mount-triggered request for already cached data.
 * Do not use for standalone queries or pages without the Tərəzi Shell.
 */
export const sharedShellQueryOptions = {
  refetchInterval: false,
  refetchOnMount: false,
  retry: false,
} as const;
