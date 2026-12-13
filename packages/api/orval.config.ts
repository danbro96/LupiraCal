import { defineConfig } from 'orval';
import { bffClients, resourceInvalidation } from '@danbro96/lupira-config-orval';

// One spec — the merged BFF surface — in two flavours, because the split is per call site, not per
// app. `query` is for anything read straight off the server; `fetch` is for callers that own their
// own caching: the mobile sync engine (cal + contact are mirrored into SQLite and rebase offline
// edits) and the event photo strip. Both call `@danbro96/lupira-http`'s transport seam, which each
// app fills in; models are generated once and shared.
//
// A mutation refreshes its own service; the BFF's `/api/contacts/{id}/context` also reads contact-api.
const service = resourceInvalidation();

export default defineConfig(
  bffClients('../../openapi/LupiraCalBff.json', {
    operations: {
      SearchItems: { query: { useInfinite: true, useInfiniteQueryParam: 'skip' } },
      ListTopics: { query: { useInfinite: true, useInfiniteQueryParam: 'cursor' } },
    },
    query: {
      mutationInvalidates: (context) => [
        ...service(context),
        {
          onMutations: context.mutations.filter((m) => m.path.startsWith('/contact-api/')).map((m) => m.operationName),
          invalidates: ['getContactContext'],
        },
      ],
    },
  }),
);
