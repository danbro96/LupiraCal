import { openNodeDb } from '@danbro96/lupira-expo-sqlite/node';
import type { Db } from '@danbro96/lupira-expo-sqlite/types';
import { ApiError } from '@danbro96/lupira-http/apiError';
import { createSyncEngine } from '@danbro96/lupira-sync-engine/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientOp } from '../../domain/ops';
import { placeEntryModule } from './placeEntry';
import { residencyModule } from './residency';

const cmd = (n: number) => `0198c0de-0000-7000-8000-${String(n).padStart(12, '0')}`;
const start: ClientOp = {
  kind: 'contact.residency.start', residencyId: 'r-1', contactId: 'anna', sourceKey: 'k',
  residency: { placeId: 'p-1', type: 'Home', label: null, movedIn: null, movedOut: null },
  commandId: cmd(1), occurredAt: '2026-08-01T12:01:00.000Z', aggregate: 'contact.residency', aggregateId: 'r-1',
};
const setCode: ClientOp = {
  kind: 'contact.placeEntry.setCode', placeId: 'p-1', contactId: 'anna', codeId: 'k-1', label: 'Port', code: '1234', note: null,
  commandId: cmd(2), occurredAt: '2026-08-01T12:02:00.000Z', aggregate: 'contact.placeEntry', aggregateId: 'p-1',
};

let db: Db;
let offline: boolean;
const replayed: string[] = [];

const residency = {
  ...residencyModule,
  replay: async (op: ClientOp) => {
    replayed.push(op.kind);
    if (offline) throw new ApiError(0, 'offline');
  },
};
const placeEntry = {
  ...placeEntryModule,
  replay: async (op: ClientOp) => {
    replayed.push(op.kind);
  },
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-08-01T00:00:00Z'), toFake: ['Date'] });
  db = openNodeDb();
  offline = true;
  replayed.length = 0;
});

afterEach(() => vi.useRealTimers());

describe('placeEntry module', () => {
  it('holds a door code behind its resident\'s new address while that address is backed off', async () => {
    const e = createSyncEngine({ openDb: async () => db, modules: [residency, placeEntry], cacheVersion: 1, onChange: () => {} });
    await e.enqueue([start, setCode]);
    await e.push();
    await e.push();

    expect(replayed).toEqual(['contact.residency.start']);
    expect(await db.all('SELECT kind, hold_key FROM outbox ORDER BY seq')).toEqual([
      { kind: 'contact.residency.start', hold_key: 'anna' },
      { kind: 'contact.placeEntry.setCode', hold_key: 'anna' },
    ]);

    offline = false;
    vi.setSystemTime(new Date('2026-08-01T01:00:00Z'));
    await e.push();
    expect(replayed).toEqual(['contact.residency.start', 'contact.residency.start', 'contact.placeEntry.setCode']);
  });
});
