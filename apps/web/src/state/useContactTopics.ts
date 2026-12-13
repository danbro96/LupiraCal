import { useListTopicsInfinite } from '@lupira/cal-api/query/comms';
import { SETTLED_TOPIC_STATUSES } from '@lupira/cal-domain/topics';

export const TOPIC_PAGE_SIZE = 50;

/** A contact's finished topics, newest activity first. comms pages on lastActivity, so the cursor is
 *  the last row's — not an offset. */
export function useContactTopics(contactId: string) {
  const params = { contactId, status: [...SETTLED_TOPIC_STATUSES], limit: TOPIC_PAGE_SIZE };
  const query = useListTopicsInfinite(params, {
    query: {
      initialPageParam: undefined,
      getNextPageParam: (last) => (last.length === TOPIC_PAGE_SIZE ? last[last.length - 1].lastActivity : undefined),
    },
  });

  return {
    topics: query.data?.pages.flat() ?? [],
    isLoading: query.isLoading,
    error: query.error,
    hasNextPage: query.hasNextPage,
    fetchNextPage: query.fetchNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
  };
}
