import { describe, expect, it } from 'vitest';
import type { ContactDoc, ItemDoc } from './docTypes';
import { emptyContactGuards, emptyItemGuards } from './docTypes';
import type { MirrorContact, MirrorItem } from './mirrorReducers';
import { applyContactGroupOp, applyContactOp, applyItemOp, applyPlaceEntryOp, applyResidencyOp, continuationOf } from './mirrorReducers';
import type { ClientOp } from './ops';

const T = (m: number) => `2026-07-01T12:${String(m).padStart(2, '0')}:00.000Z`;
const cmd = (n: number) => `0198c0de-0000-7000-8000-${String(n).padStart(12, '0')}`;

const baseItem = (): MirrorItem => ({
  doc: {
    id: 'item-1', title: 'Original', isAllDay: false, startsAt: '2026-08-01T09:00:00Z',
    calendars: [{ calendarId: 'cal-1', status: 'Accepted' }],
  } as ItemDoc,
  guards: emptyItemGuards(),
});

const revise = (title: string, minute: number, n: number): ClientOp => ({
  aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.revise', itemId: 'item-1', occurredAt: T(minute), commandId: cmd(n),
  core: { title, isAllDay: false, startsAt: '2026-08-01T09:00:00Z' },
});

describe('applyItemOp', () => {
  it('applies a newer core revise and stamps the guard', () => {
    const after = applyItemOp(baseItem(), revise('Edited', 5, 1))!;
    expect(after.doc.title).toBe('Edited');
    expect(after.guards.core).toEqual({ ts: T(5), cmd: cmd(1) });
  });

  it('rejects a core revise staler than the guard (server-seeded)', () => {
    const state = baseItem();
    state.guards.core = { ts: T(10), cmd: cmd(9) };
    const after = applyItemOp(state, revise('Stale', 5, 1))!;
    expect(after.doc.title).toBe('Original');
  });

  it('keeps sections independent: a core guard never blocks metadata', () => {
    const state = baseItem();
    state.guards.core = { ts: T(10), cmd: cmd(9) };
    const after = applyItemOp(state, {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.metadata', itemId: 'item-1', occurredAt: T(5), commandId: cmd(1), patch: { note: 'x' },
    })!;
    expect(after.doc.metadata).toEqual({ note: 'x' });
  });

  it('files per-calendar with independent guards', () => {
    const state = baseItem();
    state.guards.filing['cal-1'] = { ts: T(10), cmd: cmd(9) };
    const stale = applyItemOp(state, {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.unfile', itemId: 'item-1', calendarId: 'cal-1', occurredAt: T(5), commandId: cmd(1),
    })!;
    expect(stale.doc.calendars[0].status).toBe('Accepted');   // stale unfile lost

    const other = applyItemOp(stale, {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.file', itemId: 'item-1', calendarId: 'cal-2', entryStatus: 'proposed', occurredAt: T(5), commandId: cmd(2),
    })!;
    expect(other.doc.calendars).toContainEqual({ calendarId: 'cal-2', status: 'Proposed' });
  });

  it('delete absorbs later revisions', () => {
    const deleted = applyItemOp(baseItem(), { aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.delete', itemId: 'item-1', occurredAt: T(5), commandId: cmd(1) });
    expect(deleted).toBeNull();
    expect(applyItemOp(deleted, revise('Zombie', 20, 2))).toBeNull();
  });

  it('create is an idempotent hit over a live item', () => {
    const state = baseItem();
    const after = applyItemOp(state, {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.create', itemId: 'item-1', sourceKey: 'k', calendarId: 'cal-9',
      occurredAt: T(5), commandId: cmd(1), core: { title: 'Dupe', isAllDay: false },
    });
    expect(after).toBe(state);
  });
});

const baseContact = (): MirrorContact => ({
  doc: {
    id: 'c-1', addressBookId: 'book-1', givenName: 'Jane', familyName: 'Doe',
    channels: [{ medium: 'Email', value: 'jane@x', preferred: true }],
    tags: ['friend'],
  } as ContactDoc,
  guards: emptyContactGuards(),
});

describe('applyContactOp', () => {
  it('revise merges (null keeps, channels/tags union) — mirroring ReviseContact', () => {
    const after = applyContactOp(baseContact(), {
      aggregate: 'contact', aggregateId: 'c-1', kind: 'contact.revise', contactId: 'c-1', occurredAt: T(5), commandId: cmd(1),
      core: { nickname: 'JJ', channels: [{ medium: 'Phone', value: '+4670', preferred: true }], tags: ['ski'] },
    })!;
    expect(after.doc.givenName).toBe('Jane');   // null = keep
    expect(after.doc.nickname).toBe('JJ');
    expect(after.doc.channels).toHaveLength(2);   // union, not replace
    expect(after.doc.tags).toEqual(['friend', 'ski']);
  });

  it('channels/tags wholesale ops share the core guard (one server event type)', () => {
    const first = applyContactOp(baseContact(), {
      aggregate: 'contact', aggregateId: 'c-1', kind: 'contact.channels', contactId: 'c-1', occurredAt: T(10), commandId: cmd(2),
      channels: [{ medium: 'Email', value: 'new@x', preferred: true }],
    })!;
    expect(first.doc.channels).toEqual([{ medium: 'Email', value: 'new@x', preferred: true }]);

    const stale = applyContactOp(first, {
      aggregate: 'contact', aggregateId: 'c-1', kind: 'contact.tags', contactId: 'c-1', occurredAt: T(5), commandId: cmd(1), tags: ['stale'],
    })!;
    expect(stale.doc.tags).toEqual(['friend']);   // lost to the newer channels write on the shared guard
  });

  it('profiles keep their own guard', () => {
    const state = baseContact();
    state.guards.core = { ts: T(10), cmd: cmd(9) };
    const after = applyContactOp(state, {
      aggregate: 'contact', aggregateId: 'c-1', kind: 'contact.profiles', contactId: 'c-1', occurredAt: T(5), commandId: cmd(1),
      profiles: [{ service: 'github', handle: 'jane', preferred: true }],
    })!;
    expect(after.doc.profiles).toHaveLength(1);
  });
});

describe('availability creates', () => {
  it('materializes presence status onto the doc and keeps it off the core fields', () => {
    const state = applyItemOp(null, {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.create', itemId: 'a1', sourceKey: 'k', calendarId: 'avail-cal',
      commandId: '0198c0de-0000-7000-8000-000000000001', occurredAt: '2026-08-01T00:00:00.000Z',
      core: {
        title: 'Vacation', isAllDay: true, startDate: '2026-08-01', endDate: '2026-08-15',
        availability: 'Vacation',
      },
    });
    expect(state?.doc.details).toEqual({ presence: { status: 'Vacation' } });
    expect(state?.doc).not.toHaveProperty('availability');
  });
});

describe('places', () => {
  const withPlace = (placeId: string | null | undefined, location: string | null | undefined, n: number): ClientOp => ({
    aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.revise', itemId: 'item-1', occurredAt: T(n), commandId: cmd(n),
    core: { title: null, isAllDay: false, startsAt: '2026-08-01T09:00:00Z', placeId, location },
  });

  it('sets the place and its label', () => {
    const after = applyItemOp(baseItem(), withPlace('p1', 'Folkets Park', 1))!;
    expect(after.doc).toMatchObject({ placeId: 'p1', locationLabel: 'Folkets Park' });
  });

  it('undefined keeps the place, null clears it', () => {
    const placed = applyItemOp(baseItem(), withPlace('p1', 'Folkets Park', 1))!;
    expect(applyItemOp(placed, withPlace(undefined, undefined, 2))!.doc).toMatchObject({ placeId: 'p1', locationLabel: 'Folkets Park' });
    expect(applyItemOp(placed, withPlace(null, null, 3))!.doc).toMatchObject({ placeId: null, locationLabel: null });
  });

  it('the same place without a label keeps the old one', () => {
    const placed = applyItemOp(baseItem(), withPlace('p1', 'Folkets Park', 1))!;
    expect(applyItemOp(placed, withPlace('p1', null, 2))!.doc.locationLabel).toBe('Folkets Park');
    expect(applyItemOp(placed, withPlace('p2', null, 3))!.doc.locationLabel).toBeNull();
  });

  it('a create carries the place', () => {
    const create: ClientOp = {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.create', itemId: 'item-2', sourceKey: 'sk', calendarId: 'cal-1', occurredAt: T(1), commandId: cmd(1),
      core: { title: 'Picnic', isAllDay: false, placeId: 'p1', location: 'Park' },
    };
    const doc = applyItemOp(null, create)!.doc;
    expect(doc).toMatchObject({ placeId: 'p1', locationLabel: 'Park' });
    expect(doc).not.toHaveProperty('location');
  });

  it('a create with an unresolved label stores it without a place', () => {
    const create: ClientOp = {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.create', itemId: 'item-2', sourceKey: 'sk', calendarId: 'cal-1', occurredAt: T(1), commandId: cmd(1),
      core: { title: 'Picnic', isAllDay: false, location: ' Storgatan 1 ', locationUnresolved: true },
    };
    const doc = applyItemOp(null, create)!.doc;
    expect(doc).toMatchObject({ placeId: null, locationLabel: 'Storgatan 1' });
    expect(doc).not.toHaveProperty('locationUnresolved');
  });

  it('an unresolved revise drops the place; a null one clears both', () => {
    const placed = applyItemOp(baseItem(), withPlace('p1', 'Folkets Park', 1))!;
    const unresolved = (location: string | null, n: number): ClientOp => ({
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.revise', itemId: 'item-1', occurredAt: T(n), commandId: cmd(n),
      core: { title: null, isAllDay: false, startsAt: '2026-08-01T09:00:00Z', location, locationUnresolved: true },
    });
    const relabelled = applyItemOp(placed, unresolved('Kyrkan', 2))!;
    expect(relabelled.doc).toMatchObject({ placeId: null, locationLabel: 'Kyrkan' });
    expect(applyItemOp(relabelled, unresolved(null, 3))!.doc).toMatchObject({ placeId: null, locationLabel: null });
  });
});

describe('colour', () => {
  const withColor = (color: string | null | undefined, n: number): ClientOp => ({
    aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.revise', itemId: 'item-1', occurredAt: T(n), commandId: cmd(n),
    core: { title: null, isAllDay: false, startsAt: '2026-08-01T09:00:00Z', color },
  });

  it('sets the colour; null clears it to the calendar\'s, undefined keeps it', () => {
    const red = applyItemOp(baseItem(), withColor('Red', 1))!;
    expect(red.doc.color).toBe('Red');
    expect(applyItemOp(red, withColor(undefined, 2))!.doc.color).toBe('Red');
    expect(applyItemOp(red, withColor(null, 3))!.doc.color).toBeNull();
  });

  it('a stale colour loses to the guard', () => {
    const red = applyItemOp(baseItem(), withColor('Red', 5))!;
    expect(applyItemOp(red, withColor('Blue', 2))!.doc.color).toBe('Red');
  });

  it('a create carries the colour', () => {
    const create: ClientOp = {
      aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.create', itemId: 'item-2', sourceKey: 'sk', calendarId: 'cal-1', occurredAt: T(1), commandId: cmd(1),
      core: { title: 'Picnic', isAllDay: false, color: 'Teal' },
    };
    expect(applyItemOp(null, create)!.doc.color).toBe('Teal');
  });
});

describe('attendees', () => {
  const invite = (contactIds: string[], n: number): ClientOp => ({ aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.invite', itemId: 'item-1', contactIds, occurredAt: T(n), commandId: cmd(n) });
  const uninvite = (contactId: string, n: number): ClientOp => ({ aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.uninvite', itemId: 'item-1', contactId, occurredAt: T(n), commandId: cmd(n) });

  it('invites once per contact, pending a participation id', () => {
    const once = applyItemOp(baseItem(), invite(['c1', 'c2', 'c1'], 1))!;
    const twice = applyItemOp(once, invite(['c2'], 2))!;
    expect(twice.doc.attendees).toEqual([
      { participationId: '', contactId: 'c1', role: 'RequiredParticipant', status: 'NeedsAction' },
      { participationId: '', contactId: 'c2', role: 'RequiredParticipant', status: 'NeedsAction' },
    ]);
  });

  it('marks the invitees who accept on the spot as going', () => {
    const op: ClientOp = { aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.invite', itemId: 'item-1', contactIds: ['me', 'c1'], accept: ['me'], occurredAt: T(1), commandId: cmd(1) };
    expect(applyItemOp(baseItem(), op)!.doc.attendees?.map((a) => [a.contactId, a.status])).toEqual([
      ['me', 'Accepted'],
      ['c1', 'NeedsAction'],
    ]);
  });

  it('applies in outbox order, with no guard', () => {
    const invited = applyItemOp(baseItem(), invite(['c1'], 5))!;
    const removed = applyItemOp(invited, uninvite('c1', 1))!;
    expect(removed.doc.attendees).toEqual([]);
  });

  it('sets an attendee\'s RSVP and ignores someone not on the item', () => {
    const respond = (contactId: string, n: number): ClientOp => ({ aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.respond', itemId: 'item-1', contactId, status: 'Declined', occurredAt: T(n), commandId: cmd(n) });
    const invited = applyItemOp(baseItem(), invite(['c1', 'c2'], 1))!;
    expect(applyItemOp(invited, respond('c2', 2))!.doc.attendees?.map((a) => [a.contactId, a.status])).toEqual([
      ['c1', 'NeedsAction'],
      ['c2', 'Declined'],
    ]);
    expect(applyItemOp(invited, respond('c3', 2))).toBe(invited);
  });
});

describe('reminders', () => {
  const remind = (contactId: string, minute: number, n: number, minutesBefore: number | null = 30): ClientOp => ({
    aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.reminder', itemId: 'item-1', contactId, occurredAt: T(minute), commandId: cmd(n),
    reminder: minutesBefore === null ? { mode: 'Default', minutesBefore: null } : { mode: 'Before', minutesBefore },
  });
  const withAnna = (): MirrorItem => ({
    ...baseItem(),
    doc: { ...baseItem().doc, attendees: [{ participationId: 'p-anna', contactId: 'anna', role: 'RequiredParticipant', status: 'Accepted' }] },
  });

  it('sets the attendee\'s reminder under a guard of its participation', () => {
    const set = applyItemOp(withAnna(), remind('anna', 5, 5))!;
    expect(set.doc.attendees?.[0].reminder).toEqual({ mode: 'Before', minutesBefore: 30 });
    expect(set.guards.reminders).toEqual({ 'p-anna': { ts: T(5), cmd: cmd(5) } });
  });

  it('loses to a newer write from another device, like the server', () => {
    const newer = applyItemOp(withAnna(), remind('anna', 9, 9, 60))!;
    expect(applyItemOp(newer, remind('anna', 5, 5))).toBe(newer);
  });

  it('stores Default as no reminder', () => {
    const set = applyItemOp(applyItemOp(withAnna(), remind('anna', 5, 5))!, remind('anna', 6, 6, null))!;
    expect(set.doc.attendees?.[0].reminder).toBeNull();
  });

  it('applies unguarded behind an invite still in the outbox, and ignores someone not on the item', () => {
    const op: ClientOp = { aggregate: 'cal.item', aggregateId: 'item-1', kind: 'item.invite', itemId: 'item-1', contactIds: ['me'], accept: ['me'], occurredAt: T(1), commandId: cmd(1) };
    const invited = applyItemOp(baseItem(), op)!;
    const set = applyItemOp(invited, remind('me', 2, 2))!;
    expect(set.doc.attendees?.[0].reminder).toEqual({ mode: 'Before', minutesBefore: 30 });
    expect(set.guards.reminders).toBeUndefined();
    expect(applyItemOp(invited, remind('bo', 2, 2))).toBe(invited);
  });
});

describe('series occurrences', () => {
  const weekly = (over: Partial<ItemDoc> = {}): MirrorItem => ({
    doc: {
      id: 'item-1', title: 'Training', isAllDay: false, startsAt: '2026-08-03T17:00:00Z', endsAt: '2026-08-03T18:00:00Z',
      startTimezone: 'Europe/Stockholm', recurrenceRule: 'FREQ=WEEKLY;COUNT=4',
      calendars: [{ calendarId: 'cal-1', status: 'Accepted' }, { calendarId: 'cal-2', status: 'Removed' }], ...over,
    } as ItemDoc,
    guards: emptyItemGuards(),
  });
  const op = (minute: number, n: number) => ({ aggregate: 'cal.item', aggregateId: 'item-1', itemId: 'item-1', occurredAt: T(minute), commandId: cmd(n) } as const);
  const change = { originalStart: '2026-08-10T17:00:00Z', startsAt: '2026-08-11T17:00:00Z', endsAt: null, title: 'Match', description: null, status: null, locationLabel: 'Typed' };

  it('excludes and changes one occurrence under the core guard', () => {
    const excluded = applyItemOp(weekly(), { ...op(1, 1), kind: 'item.occurrence', originalStart: '2026-08-17T17:00:00Z', edit: { kind: 'exclude' } })!;
    const changed = applyItemOp(excluded, { ...op(2, 2), kind: 'item.occurrence', originalStart: '2026-08-10T17:00:00Z', edit: { kind: 'change', change } })!;
    expect(changed.doc.excludedOccurrences).toEqual(['2026-08-17T17:00:00Z']);
    expect(changed.doc.occurrenceOverrides).toEqual([{ ...change, locationLabel: null }]);
    expect(changed.guards.core).toEqual({ ts: T(2), cmd: cmd(2) });

    const stale = applyItemOp(changed, { ...op(1, 0), kind: 'item.occurrence', originalStart: '2026-08-24T17:00:00Z', edit: { kind: 'exclude' } });
    expect(stale).toBe(changed);
    expect(applyItemOp(changed, { ...op(3, 3), kind: 'item.occurrence', originalStart: '2026-08-12T17:00:00Z', edit: { kind: 'exclude' } })).toBe(changed);
  });

  it('keeps the location label an occurrence already has', () => {
    const labelled = weekly({ occurrenceOverrides: [{ ...change, title: null, startsAt: null }] });
    const after = applyItemOp(labelled, { ...op(1, 1), kind: 'item.occurrence', originalStart: '2026-08-10T17:00:00+00:00', edit: { kind: 'change', change: { ...change, locationLabel: null } } })!;
    expect(after.doc.occurrenceOverrides?.[0].locationLabel).toBe('Typed');
  });

  it('restores a changed occurrence, and leaves an unchanged one and its guard alone', () => {
    const changed = applyItemOp(weekly(), { ...op(1, 1), kind: 'item.occurrence', originalStart: change.originalStart, edit: { kind: 'change', change } })!;
    const restored = applyItemOp(changed, { ...op(2, 2), kind: 'item.occurrence.restore', originalStart: change.originalStart })!;
    expect(restored.doc.occurrenceOverrides).toBeNull();
    expect(applyItemOp(restored, { ...op(3, 3), kind: 'item.occurrence.restore', originalStart: change.originalStart })).toBe(restored);
  });

  it('a split ends the series before the occurrence; from the first one it revises or deletes the whole series', () => {
    const capped = applyItemOp(weekly(), { ...op(1, 1), kind: 'item.split', originalStart: '2026-08-17T17:00:00Z', newItemId: 'item-2', sourceKey: 'k', core: { title: 'New', isAllDay: false } })!;
    expect(capped.doc).toMatchObject({ title: 'Training', recurrenceRule: 'FREQ=WEEKLY;COUNT=2' });

    const first = { ...op(1, 1), kind: 'item.split', originalStart: '2026-08-03T17:00:00Z', newItemId: null, sourceKey: null } as const;
    expect(applyItemOp(weekly(), { ...first, core: null })).toBeNull();
    expect(applyItemOp(weekly(), { ...first, core: { title: 'All', isAllDay: false, startsAt: '2026-08-03T17:00:00Z', recurrenceRule: 'FREQ=WEEKLY;COUNT=4' } })!.doc.title).toBe('All');
    expect(applyItemOp({ ...weekly(), guards: { ...emptyItemGuards(), core: { ts: T(9), cmd: cmd(9) } } }, { ...first, core: null })).not.toBeNull();
  });

  it('a split at a stale key or an extra occurrence leaves the series and its guard alone', () => {
    const series = weekly({ extraOccurrences: ['2026-08-05T17:00:00Z'] });
    const split = (originalStart: string) =>
      ({ ...op(1, 1), kind: 'item.split', originalStart, newItemId: null, sourceKey: null, core: { title: 'All', isAllDay: false } } as const);
    expect(applyItemOp(series, split('2026-08-12T17:00:00Z'))).toBe(series);
    expect(applyItemOp(series, split('2026-08-05T17:00:00Z'))).toBe(series);
    expect(applyItemOp(series, { ...split('2026-08-12T17:00:00Z'), core: null })).toBe(series);
  });

  it('the continuing series copies the original over the following part, re-keying participations', () => {
    const original = weekly({
      attendees: [{ participationId: '6f1c1b1e-1c55-4c9a-9b3b-1b2d3c4d5e6f', contactId: 'anna', role: 'RequiredParticipant', status: 'Accepted' }],
      excludedOccurrences: ['2026-08-10T17:00:00Z', '2026-08-24T17:00:00Z'],
    });
    original.guards.reminders = { '6f1c1b1e-1c55-4c9a-9b3b-1b2d3c4d5e6f': { ts: T(1), cmd: cmd(1) } };
    const core = { title: 'Later', isAllDay: false, startsAt: '2026-08-17T18:00:00Z', endsAt: '2026-08-17T19:00:00Z', startTimezone: 'Europe/Stockholm', recurrenceRule: 'FREQ=WEEKLY;COUNT=2' };
    const next = continuationOf(original, 'item-2', '2026-08-17T17:00:00Z', core, { ts: T(5), cmd: cmd(5) })!;

    expect(next.doc).toMatchObject({
      id: 'item-2', continuesItemId: 'item-1', title: 'Later', startsAt: '2026-08-17T18:00:00Z',
      excludedOccurrences: ['2026-08-24T18:00:00Z'], calendars: [{ calendarId: 'cal-1', status: 'Accepted' }],
    });
    const [anna] = next.doc.attendees!;
    expect(anna.participationId).not.toBe('6f1c1b1e-1c55-4c9a-9b3b-1b2d3c4d5e6f');
    expect(next.guards.reminders).toEqual({ [anna.participationId]: { ts: T(1), cmd: cmd(1) } });
    expect(next.guards.filing).toEqual({ 'cal-1': { ts: T(5), cmd: cmd(5) } });
    expect(continuationOf(original, 'item-2', '2026-08-03T17:00:00Z', core, { ts: T(5), cmd: cmd(5) })).toBeNull();
  });

  it('the continuing series keeps the original\'s colour unless the split sets one', () => {
    const original = weekly({ color: 'Purple' });
    const at = '2026-08-17T17:00:00Z';
    expect(continuationOf(original, 'item-2', at, { title: 'Later', isAllDay: false }, { ts: T(5), cmd: cmd(5) })!.doc.color).toBe('Purple');
    expect(continuationOf(original, 'item-2', at, { title: 'Later', isAllDay: false, color: null }, { ts: T(5), cmd: cmd(5) })!.doc.color).toBeNull();
    expect(continuationOf(original, 'item-2', at, { title: 'Later', isAllDay: false, color: 'Green' }, { ts: T(5), cmd: cmd(5) })!.doc.color).toBe('Green');
  });

  it('the continuing series leaves out attendees who left, with their reminders', () => {
    const original = weekly({
      attendees: [
        { participationId: 'p-anna', contactId: 'anna', role: 'RequiredParticipant', status: 'Accepted' },
        { participationId: 'p-bo', contactId: 'bo', role: 'RequiredParticipant', status: 'Declined', leftAt: '2026-08-05T10:00:00Z' },
      ],
    });
    original.guards.reminders = { 'p-anna': { ts: T(1), cmd: cmd(1) }, 'p-bo': { ts: T(2), cmd: cmd(2) } };
    const next = continuationOf(original, 'item-2', '2026-08-17T17:00:00Z', { title: 'Later', isAllDay: false }, { ts: T(5), cmd: cmd(5) })!;
    expect(next.doc.attendees?.map((a) => a.contactId)).toEqual(['anna']);
    expect(Object.values(next.guards.reminders ?? {})).toEqual([{ ts: T(1), cmd: cmd(1) }]);
  });

  it('moving the series carries its changed occurrences and its end along', () => {
    const bounded = weekly({ recurrenceRule: 'FREQ=WEEKLY;UNTIL=20260824T170000Z', occurrenceOverrides: [change] });
    const moved = applyItemOp(bounded, {
      ...op(1, 1), kind: 'item.revise',
      core: { isAllDay: false, startsAt: '2026-08-03T18:00:00Z', endsAt: '2026-08-03T19:00:00Z', startTimezone: 'Europe/Stockholm', recurrenceRule: 'FREQ=WEEKLY;UNTIL=20260824T170000Z' },
    })!;
    expect(moved.doc.recurrenceRule).toBe('FREQ=WEEKLY;UNTIL=20260824T180000Z');
    expect(moved.doc.occurrenceOverrides?.map((o) => o.originalStart)).toEqual(['2026-08-10T18:00:00Z']);
  });
});

describe('applyResidencyOp', () => {
  const at = { aggregate: 'contact.residency', aggregateId: 'r-1', residencyId: 'r-1', contactId: 'c-1', occurredAt: T(1) } as const;
  const home = { placeId: 'p-1', type: 'Home', label: ' Summer ', movedIn: { year: 2020 }, movedOut: null };
  const started = applyResidencyOp(null, { ...at, kind: 'contact.residency.start', sourceKey: 'k', residency: home, commandId: cmd(1) })!;

  it('starts a residency under the derived id with a trimmed label', () => {
    expect(started.doc).toEqual({ id: 'r-1', contactId: 'c-1', placeId: 'p-1', type: 'Home', label: 'Summer', movedIn: { year: 2020 }, movedOut: null });
    expect(applyResidencyOp(started, { ...at, kind: 'contact.residency.start', sourceKey: 'k', residency: { ...home, placeId: 'p-9' }, commandId: cmd(2) })).toBe(started);
  });

  it('revises wholesale, moves out by date only, and removes', () => {
    const revised = applyResidencyOp(started, { ...at, kind: 'contact.residency.revise', residency: { placeId: 'p-2', type: 'Work' }, commandId: cmd(2) })!;
    expect(revised.doc).toMatchObject({ placeId: 'p-2', type: 'Work', label: null, movedIn: null });

    const moved = applyResidencyOp(revised, {
      ...at, kind: 'contact.residency.moveOut', movedOut: { year: 2026, month: 10, day: 12 }, commandId: cmd(3),
    })!;
    expect(moved.doc).toMatchObject({ placeId: 'p-2', movedOut: { year: 2026, month: 10, day: 12 } });

    expect(applyResidencyOp(moved, { ...at, kind: 'contact.residency.remove', commandId: cmd(4) })).toBeNull();
  });
});

describe('applyContactGroupOp', () => {
  const at = { aggregate: 'contact.group', aggregateId: 'g-1', groupId: 'g-1', occurredAt: T(1) } as const;
  const family = { doc: { id: 'g-1', addressBookId: 'ab', kind: 'Group', name: 'Family', members: [{ contactId: 'anna', role: null, since: null, until: null }] }, guards: null };
  const add = (contactId: string, n: number): ClientOp => ({ ...at, kind: 'contact.group.addMember', contactId, commandId: cmd(n) });
  const remove = (contactId: string, n: number): ClientOp => ({ ...at, kind: 'contact.group.removeMember', contactId, commandId: cmd(n) });

  it('adds a member once and removes one', () => {
    const added = applyContactGroupOp(family, add('bo', 1))!;
    expect(added.doc.members.map((m) => m.contactId)).toEqual(['anna', 'bo']);
    expect(applyContactGroupOp(added, add('bo', 2))).toBe(added);
    expect(applyContactGroupOp(added, remove('anna', 3))!.doc.members.map((m) => m.contactId)).toEqual(['bo']);
  });

  it('leaves a missing group missing', () => {
    expect(applyContactGroupOp(null, add('bo', 1))).toBeNull();
    expect(applyContactGroupOp(null, remove('anna', 2))).toBeNull();
  });
});

describe('applyPlaceEntryOp', () => {
  const at = { aggregate: 'contact.placeEntry', aggregateId: 'p-1', placeId: 'p-1', contactId: 'anna', occurredAt: T(1) } as const;
  const set = (codeId: string, label: string, code: string, n: number, note: string | null = null): ClientOp =>
    ({ ...at, kind: 'contact.placeEntry.setCode', codeId, label, code, note, commandId: cmd(n) });
  const remove = (codeId: string, n: number): ClientOp => ({ ...at, kind: 'contact.placeEntry.removeCode', codeId, commandId: cmd(n) });

  it('starts the entry with its first code, trimmed', () => {
    expect(applyPlaceEntryOp(null, set('k-1', ' Port ', ' 1234 ', 1, '  '))).toEqual({
      doc: { placeId: 'p-1', codes: [{ id: 'k-1', label: 'Port', code: '1234', note: null }] },
      guards: null,
    });
  });

  it('re-adds an edited code at the end, as the server applies it', () => {
    const two = applyPlaceEntryOp(applyPlaceEntryOp(null, set('k-1', 'Port', '1234', 1)), set('k-2', 'Gate', '9', 2));
    const edited = applyPlaceEntryOp(two, set('k-1', 'Port', '4321', 3, 'ring 2nd floor'))!;
    expect(edited.doc.codes).toEqual([
      { id: 'k-2', label: 'Gate', code: '9', note: null },
      { id: 'k-1', label: 'Port', code: '4321', note: 'ring 2nd floor' },
    ]);
  });

  it('removes a code and keeps the emptied entry; a missing entry stays missing', () => {
    const one = applyPlaceEntryOp(null, set('k-1', 'Port', '1234', 1));
    expect(applyPlaceEntryOp(one, remove('k-1', 2))).toEqual({ doc: { placeId: 'p-1', codes: [] }, guards: null });
    expect(applyPlaceEntryOp(null, remove('k-1', 3))).toBeNull();
  });
});
