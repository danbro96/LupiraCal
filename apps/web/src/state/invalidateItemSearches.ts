import type { QueryClient } from '@tanstack/react-query';
import { getSearchItemsInfiniteQueryKey, getSearchItemsQueryKey } from '@lupira/cal-api/query/cal';

/** The generated infinite key leads with `'infinite'`, so the plain search key doesn't prefix it. */
export function invalidateItemSearches(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: getSearchItemsQueryKey() }),
    queryClient.invalidateQueries({ queryKey: getSearchItemsInfiniteQueryKey() }),
  ]);
}
