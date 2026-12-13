import type { OccurrenceEdit } from '@lupira/cal-domain/seriesOccurrences';
import { v7 as uuidv7 } from 'uuid';
import type { Aggregate } from './aggregates';
import type { ContactDoc, FuzzyDateDto, ItemDoc, ItemGuards, ParticipantReminder, ReachChannel, ResidencyDoc, SocialProfile } from './docTypes';

/** The offline command vocabulary — one op per replayable REST write. Ops are enqueued transactionally with
 *  their optimistic mirror effect and replayed with `Idempotency-Key: commandId` + `occurredAt`, so a
 *  redelivery is a server no-op and a stale one loses its section's LWW instead of clobbering. */

export type OpAggregate =
  | typeof Aggregate.item | typeof Aggregate.contact | typeof Aggregate.residency | typeof Aggregate.contactGroup | typeof Aggregate.placeEntry;

/** `holdKey`: the queue this op replays in order with, when not its own aggregate's — set at enqueue. */
type Base = { commandId: string; occurredAt: string; aggregate: OpAggregate; aggregateId: string; holdKey?: string };

/** Desired core-section state for a calendar item (whole-section write — PUT with every sentinel set).
 *  null on title/description/status/category/tags means "keep" (the REST contract has no clear for those).
 *  `placeId` undefined = keep (writers that can't see places, like the calendar bridge), null = clear;
 *  `location` is the label stored with it. `color` the same: undefined = keep, null = the calendar's colour. */
export type ItemCore = Pick<ItemDoc,
  'title' | 'description' | 'status' | 'isAllDay' | 'startsAt' | 'endsAt' | 'startDate' | 'endDate'
  | 'startTimezone' | 'endTimezone' | 'recurrenceRule' | 'category' | 'color' | 'tags' | 'parentItemId'> & {
  /** Create-only: availability-calendar entries carry their presence status (details.presence.status
   *  server-side). Ignored by revise — details have their own endpoints. */
  availability?: string | null;
  placeId?: string | null;
  location?: string | null;
  /** `location` is a label with no place (null clears both) — text nothing could resolve, like a stock-app edit. */
  locationUnresolved?: boolean;
};

/** Contact fields as ReviseContact interprets them: name/notes/etc null = keep; channels and tags UNION-merge
 *  (the wholesale ops below are the removing counterparts, mirroring the REST surface). */
export type ContactCore = Pick<ContactDoc,
  'givenName' | 'middleName' | 'familyName' | 'nickname' | 'displayNameFormat' | 'kind'
  | 'channels' | 'birthday' | 'tags' | 'notes' | 'pronouns'>;

/** A residency as stated, the whole of what a correction sends. */
export type ResidencyFields = Pick<ResidencyDoc, 'placeId' | 'type' | 'label' | 'movedIn' | 'movedOut'>;

/** The RSVPs a person can be set to; cal-api's ParticipationStatus names. */
export type RsvpStatus = 'Accepted' | 'Tentative' | 'Declined' | 'NeedsAction';

export type ClientOp = Base & (
  | { kind: 'item.create'; itemId: string; sourceKey: string; calendarId: string; core: ItemCore }
  | { kind: 'item.revise'; itemId: string; core: ItemCore }
  | { kind: 'item.metadata'; itemId: string; patch: Record<string, unknown> }
  | { kind: 'item.delete'; itemId: string }
  | { kind: 'item.file'; itemId: string; calendarId: string; entryStatus: 'accepted' | 'proposed' }
  | { kind: 'item.unfile'; itemId: string; calendarId: string }
  /** `accept` = invitees who RSVP yes in the same op — you, adding yourself. */
  | { kind: 'item.invite'; itemId: string; contactIds: string[]; accept?: string[] }
  | { kind: 'item.uninvite'; itemId: string; contactId: string }
  | { kind: 'item.respond'; itemId: string; contactId: string; status: RsvpStatus }
  | { kind: 'item.reminder'; itemId: string; contactId: string; reminder: ParticipantReminder }
  /** One occurrence of a series, named by its unmodified start: excluded, or changed (replacing its previous change). */
  | { kind: 'item.occurrence'; itemId: string; originalStart: string; edit: Exclude<OccurrenceEdit, { kind: 'restore' }> }
  | { kind: 'item.occurrence.restore'; itemId: string; originalStart: string }
  /** "This and following": the series ends before `originalStart` and `newItemId` continues it with `core`; a null
   *  `core` deletes them instead. */
  | { kind: 'item.split'; itemId: string; originalStart: string; newItemId: string | null; sourceKey: string | null; core: ItemCore | null }
  /** The series a split creates, as the split will leave it; queued behind the split, so it replays once that landed. */
  | { kind: 'item.continue'; itemId: string; continuesItemId: string; state: { doc: ItemDoc; guards: ItemGuards } }
  | { kind: 'contact.create'; contactId: string; sourceKey: string; addressBookId: string; core: ContactCore }
  | { kind: 'contact.revise'; contactId: string; core: ContactCore }
  | { kind: 'contact.channels'; contactId: string; channels: ReachChannel[] }
  | { kind: 'contact.tags'; contactId: string; tags: string[] }
  | { kind: 'contact.profiles'; contactId: string; profiles: SocialProfile[] }
  | { kind: 'contact.delete'; contactId: string }
  /** `residencyId` is derived from `sourceKey` scoped to the contact, so follow-up ops reference it offline. */
  | { kind: 'contact.residency.start'; residencyId: string; contactId: string; sourceKey: string; residency: ResidencyFields }
  | { kind: 'contact.residency.revise'; residencyId: string; contactId: string; residency: ResidencyFields }
  | { kind: 'contact.residency.moveOut'; residencyId: string; contactId: string; movedOut: FuzzyDateDto }
  | { kind: 'contact.residency.remove'; residencyId: string; contactId: string }
  | { kind: 'contact.group.addMember'; groupId: string; contactId: string }
  | { kind: 'contact.group.removeMember'; groupId: string; contactId: string }
  /** `codeId` is minted on add, so an edit or remove queued behind it names the same code. */
  | { kind: 'contact.placeEntry.setCode'; placeId: string; contactId: string; codeId: string; label: string; code: string; note: string | null }
  | { kind: 'contact.placeEntry.removeCode'; placeId: string; contactId: string; codeId: string }
);

export type OpKind = ClientOp['kind'];

export function stamp(aggregate: OpAggregate, aggregateId: string, occurredAt = new Date().toISOString()): Base {
  return { commandId: uuidv7(), occurredAt, aggregate, aggregateId };
}

/** Total over the union — adding an op kind without a user-facing label is a compile error. */
export const OP_LABELS: Record<OpKind, string> = {
  'item.create': 'Create event',
  'item.revise': 'Edit event',
  'item.metadata': 'Edit event metadata',
  'item.delete': 'Delete event',
  'item.file': 'File into calendar',
  'item.unfile': 'Remove from calendar',
  'item.invite': 'Invite to event',
  'item.uninvite': 'Remove from event',
  'item.respond': 'Set RSVP',
  'item.reminder': 'Set reminder',
  'item.occurrence': 'Change one event',
  'item.occurrence.restore': 'Revert event to series',
  'item.split': 'Change following events',
  'item.continue': 'Continue series',
  'contact.create': 'Create contact',
  'contact.revise': 'Edit contact',
  'contact.channels': 'Edit contact channels',
  'contact.tags': 'Edit contact tags',
  'contact.profiles': 'Edit contact profiles',
  'contact.delete': 'Delete contact',
  'contact.residency.start': 'Add address',
  'contact.residency.revise': 'Edit address',
  'contact.residency.moveOut': 'Move out',
  'contact.residency.remove': 'Remove address',
  'contact.group.addMember': 'Add to group',
  'contact.group.removeMember': 'Remove from group',
  'contact.placeEntry.setCode': 'Save door code',
  'contact.placeEntry.removeCode': 'Remove door code',
};

export function opForDisplay(op: ClientOp): unknown {
  return op.kind === 'contact.placeEntry.setCode' ? { ...op, code: '••••' } : op;
}
