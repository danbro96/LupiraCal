import { useQuery } from '@tanstack/react-query';
import { residencyStatus, type FuzzyDate } from '@danbro96/lupira-domain-contacts/fuzzyDate';
import { parentsHomes, type ContactAddressRow, type ParentsHome } from '@danbro96/lupira-domain-contacts/residents';
import { mirrorQuery } from '@danbro96/lupira-expo-query/mirrorQuery';
import { contactResidencies, residenciesOfContact } from '../data/queries/residencies';
import { Aggregate } from '../domain/aggregates';
import type { PlaceEntryDoc, ResidencyDoc } from '../domain/docTypes';
import { engine, readyDb } from '../sync/engine';
import { useContactRelations } from './useContactList';

const parseFuzzy = (raw: string | null): FuzzyDate | null => (raw ? (JSON.parse(raw) as FuzzyDate) : null);

/** Every live contact's residencies from the mirror, as `@danbro96/lupira-domain-contacts/residents` rows. One
 *  query serves the map, the place picker, quick places and contact cards, so they agree and share one place
 *  lookup. */
export function useResidencyRows(enabled = true): ContactAddressRow[] {
  const q = useQuery({
    ...mirrorQuery([Aggregate.residency], async (): Promise<ContactAddressRow[]> =>
      (await contactResidencies(await readyDb())).map((r) => ({
        contactId: r.contact_id,
        displayName: r.display_name,
        placeId: r.place_id,
        addressType: r.address_type,
        label: r.label,
        movedIn: parseFuzzy(r.moved_in),
        movedOut: parseFuzzy(r.moved_out),
      }))),
    enabled,
  });
  return q.data ?? NO_ROWS;
}

const NO_ROWS: ContactAddressRow[] = [];

/** Where the contact's parents live now — derived from Parent relationships and their residencies, never stored. */
export function useParentsHomes(contactId: string | null, rows: readonly ContactAddressRow[]): ParentsHome[] {
  const { data: relations } = useContactRelations(contactId ?? '');
  if (!contactId) return [];
  const parents = (relations ?? []).filter((r) => r.kind === 'Parent' && !r.ended).map((r) => ({ contactId: r.otherId, displayName: r.displayName }));
  return parentsHomes(contactId, parents, rows);
}

/** A place's door codes from the mirror, kept only while the mirror still has someone living there now (`canAdd`) — a
 *  move-out date passing changes nothing on the server's feed until the next full sync. */
export function usePlaceEntry(placeId: string | null | undefined, rows: readonly ContactAddressRow[]): { codes: PlaceEntryDoc['codes']; canAdd: boolean } {
  const q = useQuery({
    ...mirrorQuery([Aggregate.placeEntry, placeId], () => engine.doc<PlaceEntryDoc, null>(Aggregate.placeEntry, placeId!)),
    enabled: !!placeId,
  });
  const canAdd = !!placeId && rows.some((r) => r.placeId === placeId && residencyStatus(r.movedIn, r.movedOut) === 'active');
  return { codes: canAdd ? (q.data?.doc?.codes ?? []) : [], canAdd };
}

/** One contact's residencies from the mirror, as the docs its editor starts its rows from; undefined while loading. */
export function useContactResidencies(contactId: string | undefined): ResidencyDoc[] | undefined {
  const q = useQuery({
    ...mirrorQuery([Aggregate.residency, 'of', contactId], async () => residenciesOfContact(await readyDb(), contactId!)),
    enabled: !!contactId,
  });
  return q.data?.map((r) => ({
    id: r.id,
    contactId: contactId!,
    placeId: r.place_id,
    type: r.address_type,
    label: r.label,
    movedIn: parseFuzzy(r.moved_in),
    movedOut: parseFuzzy(r.moved_out),
  }));
}
