import { useMutation, useQueryClient } from '@tanstack/react-query';
import { v7 as uuidv7 } from 'uuid';
import { createItemRelation } from '@lupira/cal-api/fetch/cal';
import { createListItem, listListItems } from '@lupira/cal-api/fetch/tasks';
import { getSearchItemsQueryKey } from '@lupira/cal-api/query/cal';
import { getListItemsQueryKey, getListListsQueryKey } from '@lupira/cal-api/query/tasks';
import { newTaskBody, TASK_RELATION } from '@lupira/cal-domain/tasks';

export type NewTask = { listId: string; title: string; dueDay: string | null; dueTime: string | null; eventId?: string };

/** Adds a LupiraTasks task at the top of its list and, when made from an event, links the event to it. */
export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ listId, title, dueDay, dueTime, eventId }: NewTask) => {
      const task = await createListItem(listId, newTaskBody(uuidv7(), title, { day: dueDay, time: dueTime }, await listListItems(listId)));
      if (eventId) await createItemRelation(eventId, { ...TASK_RELATION, toRef: task.id });
      return task;
    },
    onSettled: (_task, _error, { eventId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: getListListsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListItemsQueryKey() }),
        eventId && queryClient.invalidateQueries({ queryKey: getSearchItemsQueryKey() }),
      ]),
  });
}
