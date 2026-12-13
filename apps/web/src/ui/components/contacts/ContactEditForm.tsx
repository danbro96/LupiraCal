import { useState } from 'react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import CloseIcon from '@mui/icons-material/Close';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetMeQueryKey,
  useClearContactDeceased,
  useMarkContactDeceased,
  useReviseContact,
  useAddResidency,
  useMoveOutOfResidency,
  useRemoveResidency,
  useReviseResidency,
  useSearchContacts,
  useSetContactChannels,
  useSetContactProfiles,
  useSetContactTags,
  useSetEmergencyContacts,
} from '@lupira/cal-api/query/contact';
import { getGetContactContextQueryKey } from '@lupira/cal-api/query/bff-contacts';
import type {
  ContactDto,
  ContactReachChannel,
  ContactSocialProfileInput,
  FuzzyDate,
  ResidencyDto,
  ReviseContactRequest,
} from '@lupira/cal-api/models';
import { ContactAddressType, DisplayNameFormat, ReachMedium } from '@lupira/cal-api/models';
import { DISPLAY_NAME_FORMAT_LABELS as NAME_FORMAT_LABELS } from '@danbro96/lupira-domain-contacts/contactNames';
import { visibleTags, withPinPreserved } from '@lupira/cal-domain/contactTiers';
import { residencySaveError, type ResidencyRowState } from '@lupira/cal-domain/addressDraft';
import { residencyPeriodError, sortAddresses } from '@lupira/cal-domain/residencyOrder';
import { fromStored, type PlaceSelection } from '@lupira/cal-domain/placeSelection';
import { AddressForm } from '../places/AddressForm';
import { errText } from '../../errText';
import { useSnackbar } from '@danbro96/lupira-web-mui/SnackbarHost';
import { fuzzyToInput, parseFuzzyInput, residencyStatus } from '@danbro96/lupira-domain-contacts/fuzzyDate';
import { addressTypeLabel } from '@danbro96/lupira-domain-contacts/residents';
import { birthdayFields, birthdayFromFields, partialDateKey, withYearKnown } from '@lupira/cal-domain/partialDate';
import { contactNameError } from '@danbro96/lupira-domain-contacts/contactNames';
import { CHANNEL_TYPES, PROFILE_SERVICES } from '@lupira/cal-domain/reach';
import { WrapRow } from '../WrapRow';
import { BirthdayMonthDay } from './BirthdayMonthDay';

// A residency as edited: id null until saved; place null until one is resolved (save skips rows left empty).
type ResidencyDraft = {
  id: string | null;
  place: PlaceSelection | null;
  type: ContactAddressType;
  label: string;
  movedInText: string;
  movedOutText: string;
};

type AddressValues = { placeId: string; type: ContactAddressType; label: string | null; movedIn: FuzzyDate | null; movedOut: FuzzyDate | null };

type ContactFormValues = {
  givenName: string;
  middleName: string;
  familyName: string;
  nickname: string;
  displayNameFormat: DisplayNameFormat;
  birthdayYearKnown: boolean;
  birthday: string;
  birthdayMonth: string;
  birthdayDay: string;
  channels: ContactReachChannel[];
  tags: string[];
  addresses: ResidencyDraft[];
  profiles: ContactSocialProfileInput[];
  emergency: string[];
  deceased: boolean;
  deathDate: string;
};

/** Null-vs-undefined and key-order insensitive shape for the residency change diff. */
function residencyKey(a: { placeId: string; type: string; label?: string | null; movedIn?: FuzzyDate | null; movedOut?: FuzzyDate | null }) {
  return JSON.stringify([a.placeId, a.type, a.label ?? null, fuzzyToInput(a.movedIn), fuzzyToInput(a.movedOut)]);
}

function AddressStatusHint({ movedInText, movedOutText }: { movedInText: string; movedOutText: string }) {
  const status = residencyStatus(
    movedInText.trim() ? parseFuzzyInput(movedInText) : null,
    movedOutText.trim() ? parseFuzzyInput(movedOutText) : null,
  );
  return status === 'active' ? null : <Typography variant="caption" sx={{ color: 'text.secondary' }}>{status === 'former' ? 'former' : 'upcoming'}</Typography>;
}

const norm = (s?: string | null) => (s ?? '').trim();
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

// Re-typed against the generated enum: a new format the shared labels lack stops compiling here.
const DISPLAY_NAME_FORMAT_LABELS: Record<DisplayNameFormat, string> = NAME_FORMAT_LABELS;

/** Add/remove editor for a simple string list (tags). */
function ChipList({ label, values, onChange, placeholder, inputType = 'text' }: {
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  inputType?: string;
}) {
  const [draft, setDraft] = useState('');
  const commit = () => {
    const v = draft.trim();
    if (v && !values.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...values, v]);
    setDraft('');
  };
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
      <label>{label}</label>
      {values.length > 0 && (
        <WrapRow>
          {values.map((v, i) => (
            <Chip key={`${v}-${i}`} label={v} onDelete={() => onChange(values.filter((_, j) => j !== i))} />
          ))}
        </WrapRow>
      )}
      <WrapRow>
        <TextField
          type={inputType}
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
        />
        <Button variant="outlined" onClick={commit} disabled={!draft.trim()}>
          Add
        </Button>
      </WrapRow>
    </Box>
  );
}

/** Inline editor for a contact's fields. Scalars go through the merge update; the multi-valued fields use the
 *  wholesale-replace endpoints so entries can be removed; residencies are their own records, each added, revised or
 *  removed on its own. A single Save fans out only to what changed. */
export function ContactEditForm({ contact, residencies, onDone }: { contact: ContactDto; residencies: ResidencyDto[]; onDone: () => void }) {
  const queryClient = useQueryClient();
  const showSnack = useSnackbar();
  const revise = useReviseContact({ skipInvalidation: true });
  const setChannels = useSetContactChannels({ skipInvalidation: true });
  const setTags = useSetContactTags({ skipInvalidation: true });
  const addResidency = useAddResidency({ skipInvalidation: true });
  const reviseResidency = useReviseResidency({ skipInvalidation: true });
  const moveOutOfResidency = useMoveOutOfResidency({ skipInvalidation: true });
  const removeResidency = useRemoveResidency({ skipInvalidation: true });
  const setProfiles = useSetContactProfiles({ skipInvalidation: true });
  const setEmergency = useSetEmergencyContacts({ skipInvalidation: true });
  const markDeceased = useMarkContactDeceased({ skipInvalidation: true });
  const clearDeceased = useClearContactDeceased({ skipInvalidation: true });
  // Emergency contacts may live in any book you can read.
  const { data: readable } = useSearchContacts({});

  const birthday = birthdayFields(contact.birthday);
  const {
    control,
    handleSubmit,
    getValues,
    setValue,
    setError,
    clearErrors,
    formState: { isSubmitting, errors },
  } = useForm<ContactFormValues>({
    defaultValues: {
      givenName: contact.givenName ?? '',
      middleName: contact.middleName ?? '',
      familyName: contact.familyName ?? '',
      nickname: contact.nickname ?? '',
      displayNameFormat: contact.displayNameFormat ?? DisplayNameFormat.Full,
      birthdayYearKnown: birthday.yearKnown,
      birthday: birthday.date,
      birthdayMonth: birthday.month,
      birthdayDay: birthday.day,
      channels: contact.channels.map((c) => ({ ...c })),
      tags: visibleTags(contact.tags),
      // Residency dates are edited as text ("2015", "2015-06", "2015-06-12" — precision = certainty) and
      // parsed at save; a filled moved-out marks the address as former.
      addresses: sortAddresses(residencies).map((r) => ({
        id: r.id,
        place: fromStored(r.placeId, null),
        type: r.type,
        label: r.label ?? '',
        movedInText: fuzzyToInput(r.movedIn),
        movedOutText: fuzzyToInput(r.movedOut),
      })),
      profiles: contact.profiles.map((p) => ({ ...p })),
      emergency: [...contact.emergencyContactIds],
      deceased: !!contact.deceased,
      deathDate: contact.deathDate ?? '',
    },
  });
  const { fields: channelFields, append: appendChannel, remove: removeChannel } = useFieldArray({ control, name: 'channels' });
  const { fields: addressFields, append: appendAddress, remove: removeAddress } = useFieldArray({ control, name: 'addresses' });
  const { fields: profileFields, append: appendProfile, remove: removeProfile } = useFieldArray({ control, name: 'profiles' });
  const birthdayYearKnown = useWatch({ control, name: 'birthdayYearKnown' });
  const birthdayMonth = useWatch({ control, name: 'birthdayMonth' });
  const birthdayDay = useWatch({ control, name: 'birthdayDay' });
  const toggleBirthdayYear = (yearKnown: boolean) => {
    const v = getValues();
    const b = withYearKnown({ yearKnown: v.birthdayYearKnown, date: v.birthday, month: v.birthdayMonth, day: v.birthdayDay }, yearKnown);
    setValue('birthdayYearKnown', b.yearKnown, { shouldDirty: true });
    setValue('birthday', b.date, { shouldDirty: true });
    setValue('birthdayMonth', b.month, { shouldDirty: true });
    setValue('birthdayDay', b.day, { shouldDirty: true });
  };
  const watchedChannels = useWatch({ control, name: 'channels' });
  const watchedAddresses = useWatch({ control, name: 'addresses' });
  const deceased = useWatch({ control, name: 'deceased' });

  const [rowStates, setRowStates] = useState<Record<string, ResidencyRowState>>({});
  const trackRowState = (fieldId: string, state: ResidencyRowState | null) =>
    setRowStates((prev) => {
      const next = { ...prev };
      if (state) next[fieldId] = state;
      else delete next[fieldId];
      return next;
    });

  const id = contact.id;
  const nameOf = (cid: string) => readable?.find((c) => c.id === cid)?.displayName ?? cid.slice(0, 8);

  const save = handleSubmit(async (v) => {
    clearErrors('root');
    const nameError = contactNameError(v);
    if (nameError) {
      setError('root', { message: nameError });
      return;
    }
    const unfinished = residencySaveError(Object.values(rowStates));
    if (unfinished) {
      setError('root', { message: unfinished });
      return;
    }

    // Check before the first write, so a bad residency date can't leave the form half-saved.
    const cleanAddresses: (AddressValues & { id: string | null })[] = [];
    for (const a of v.addresses) {
      if (!a.place) continue;
      const movedIn = a.movedInText.trim() ? parseFuzzyInput(a.movedInText) : null;
      const movedOut = a.movedOutText.trim() ? parseFuzzyInput(a.movedOutText) : null;
      if ((a.movedInText.trim() && !movedIn) || (a.movedOutText.trim() && !movedOut)) {
        setError('root', { message: 'Residency dates must be YYYY, YYYY-MM, or YYYY-MM-DD.' });
        return;
      }
      const periodError = residencyPeriodError(movedIn, movedOut);
      if (periodError) {
        setError('root', { message: periodError });
        return;
      }
      cleanAddresses.push({ id: a.id, placeId: a.place.placeId, type: a.type, label: a.label.trim() || null, movedIn, movedOut });
    }

    try {
      await persistContact(v, contact, residencies, cleanAddresses, {
        revise, setChannels, setTags, addResidency, reviseResidency, moveOutOfResidency, removeResidency, setProfiles, setEmergency, markDeceased,
        clearDeceased,
      });
      onDone();
    } catch (e) {
      showSnack(errText(e) ?? 'Save failed.');
    } finally {
      // One refresh for the whole save, even a partial one: each step above skips its own.
      queryClient.invalidateQueries({ queryKey: getGetMeQueryKey().slice(0, 1) });
      queryClient.invalidateQueries({ queryKey: getGetContactContextQueryKey(contact.id).slice(0, 2) });
    }
  });

  return (
    <Box onSubmit={(e) => void save(e).catch((err: unknown) => showSnack(errText(err) ?? 'Request failed.'))} component="form" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <Controller name="givenName" control={control} render={({ field }) => <TextField label="Given name" {...field} />} />
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <Controller name="middleName" control={control} render={({ field }) => <TextField label="Middle name" {...field} />} />
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <Controller name="familyName" control={control} render={({ field }) => <TextField label="Family name" {...field} />} />
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <Controller name="nickname" control={control} render={({ field }) => <TextField label="Nickname" {...field} />} />
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <Controller
          name="displayNameFormat"
          control={control}
          render={({ field }) => (
            <TextField select label="Display as" {...field}>
              {Object.values(DisplayNameFormat).map((f) => (
                <MenuItem key={f} value={f}>
                  {DISPLAY_NAME_FORMAT_LABELS[f]}
                </MenuItem>
              ))}
            </TextField>
          )}
        />
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <label>Birthday</label>
        <Controller
          name="birthdayYearKnown"
          control={control}
          render={({ field }) => (
            <Typography variant="caption" sx={{ color: 'text.secondary' }} component="label">
              <input
                type="checkbox"
                checked={field.value}
                onChange={(e) => toggleBirthdayYear(e.target.checked)}
              />{' '}
              Enter year
            </Typography>
          )}
        />
        {birthdayYearKnown ? (
          <Controller name="birthday" control={control} render={({ field }) => <TextField type="date" {...field} />} />
        ) : (
          <WrapRow>
            <BirthdayMonthDay
              month={birthdayMonth}
              day={birthdayDay}
              onChange={(m, d) => {
                setValue('birthdayMonth', m, { shouldDirty: true });
                setValue('birthdayDay', d, { shouldDirty: true });
              }}
            />
          </WrapRow>
        )}
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <label>Reach channels</label>
        {channelFields.map((f, i) => (
          <WrapRow key={f.id}>
            <Controller
              name={`channels.${i}.medium`}
              control={control}
              render={({ field }) => (
                <TextField select {...field}>
                  {Object.values(ReachMedium).map((m) => (
                    <MenuItem key={m} value={m}>
                      {m}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <Controller
              name={`channels.${i}.value`}
              control={control}
              render={({ field }) => (
                <TextField
                  placeholder={watchedChannels[i]?.medium === ReachMedium.Phone ? '+46…' : 'name@example.com'}
                  {...field}
                />
              )}
            />
            <Controller
              name={`channels.${i}.type`}
              control={control}
              render={({ field }) => (
                <TextField
                  select
                  value={field.value ?? ''}
                  onChange={(e) => field.onChange(e.target.value || null)}
                  slotProps={{ select: { displayEmpty: true } }}
                >
                  <MenuItem value="">(no type)</MenuItem>
                  {withCurrent(CHANNEL_TYPES, field.value).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                </TextField>
              )}
            />
            <Controller
              name={`channels.${i}.preferred`}
              control={control}
              render={({ field }) => (
                <Typography variant="caption" sx={{ color: 'text.secondary' }} component="label">
                  <input
                    type="checkbox"
                    checked={field.value}
                    onChange={(e) => {
                      field.onChange(e.target.checked);
                      if (e.target.checked) {
                        const medium = getValues(`channels.${i}.medium`);
                        getValues('channels').forEach((x, j) => {
                          if (j !== i && x.medium === medium) setValue(`channels.${j}.preferred`, false); // ≤1 preferred per medium
                        });
                      }
                    }}
                  />{' '}
                  preferred
                </Typography>
              )}
            />
            <Tooltip title="Remove channel">
              <IconButton onClick={() => removeChannel(i)}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </WrapRow>
        ))}
        <Button
          variant="text"
          onClick={() => appendChannel({ medium: ReachMedium.Email, value: '', type: null, preferred: false })}
        >
          + Add channel
        </Button>
      </Box>

      <Controller
        name="tags"
        control={control}
        render={({ field }) => <ChipList label="Tags" values={field.value} onChange={field.onChange} placeholder="work, family…" />}
      />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <label>Addresses</label>
        {addressFields.map((f, i) => (
          <Box key={f.id} sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
            <Controller
              name={`addresses.${i}.place`}
              control={control}
              render={({ field }) => (
                <AddressForm
                  value={field.value}
                  onResolved={field.onChange}
                  context={{ kind: 'residency', contactId: id, householdContactIds: [] }}
                  onStateChange={(state) => trackRowState(f.id, state)}
                />
              )}
            />
            <WrapRow>
              <Controller
                name={`addresses.${i}.type`}
                control={control}
                render={({ field }) => (
                  <TextField select value={field.value ?? ContactAddressType.Home} onChange={field.onChange}>
                    {Object.values(ContactAddressType).map((t) => (
                      <MenuItem key={t} value={t}>
                        {addressTypeLabel(t)}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              />
              <Controller
                name={`addresses.${i}.label`}
                control={control}
                render={({ field }) => <TextField placeholder="Label (Summer house…)" {...field} />}
              />
              <Controller
                name={`addresses.${i}.movedInText`}
                control={control}
                render={({ field }) => (
                  <Tooltip title="Moved in — YYYY, YYYY-MM, or YYYY-MM-DD; as precise as actually known">
                    <TextField placeholder="Moved in" {...field} />
                  </Tooltip>
                )}
              />
              <Controller
                name={`addresses.${i}.movedOutText`}
                control={control}
                render={({ field }) => (
                  <Tooltip title="Moved out — filling this marks the address as former">
                    <TextField placeholder="Moved out" {...field} />
                  </Tooltip>
                )}
              />
              <AddressStatusHint
                movedInText={watchedAddresses[i]?.movedInText ?? ''}
                movedOutText={watchedAddresses[i]?.movedOutText ?? ''}
              />
              <Tooltip title="Remove address (entered by mistake — a move is a moved-out date)">
                <IconButton
                  onClick={() => {
                    trackRowState(f.id, null);
                    removeAddress(i);
                  }}
                >
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </WrapRow>
          </Box>
        ))}
        <Button
          variant="text"
          onClick={() => appendAddress({ id: null, type: ContactAddressType.Home, place: null, label: '', movedInText: '', movedOutText: '' })}
        >
          + Add address
        </Button>
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <label>Social profiles</label>
        {profileFields.map((f, i) => (
          <WrapRow key={f.id}>
            <Controller
              name={`profiles.${i}.service`}
              control={control}
              render={({ field }) => (
                <TextField select value={field.value ?? ''} onChange={field.onChange} slotProps={{ select: { displayEmpty: true } }}>
                  <MenuItem value="" disabled>Service…</MenuItem>
                  {withCurrent(PROFILE_SERVICES, field.value).map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                </TextField>
              )}
            />
            <Controller
              name={`profiles.${i}.handle`}
              control={control}
              render={({ field }) => (
                <TextField placeholder="handle" value={field.value ?? ''} onChange={field.onChange} />
              )}
            />
            <Controller
              name={`profiles.${i}.preferred`}
              control={control}
              render={({ field }) => (
                <Typography variant="caption" sx={{ color: 'text.secondary' }} component="label">
                  <input type="checkbox" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} /> preferred
                </Typography>
              )}
            />
            <Tooltip title="Remove profile">
              <IconButton onClick={() => removeProfile(i)}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </WrapRow>
        ))}
        <Button variant="text" onClick={() => appendProfile({ service: '', handle: '', preferred: false })}>
          + Add profile
        </Button>
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <label>Emergency contacts</label>
        <Typography variant="caption" sx={{ color: 'text.secondary' }} component="p">In priority order — who to call about this person.</Typography>
        <Controller
          name="emergency"
          control={control}
          render={({ field }) => {
            const emergencyPickable = (readable ?? []).filter((c) => c.id !== id && !field.value.includes(c.id));
            return (
              <>
                {field.value.map((cid, i) => (
                  <Box key={cid} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: '6px', borderBottom: 1, borderColor: 'divider' }}>
                    <Chip variant="outlined" label={i + 1} />
                    <Box component="span" sx={{ flex: 1 }}>{nameOf(cid)}</Box>
                    <Tooltip title="Remove">
                      <IconButton onClick={() => field.onChange(field.value.filter((x) => x !== cid))}>
                        <CloseIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Box>
                ))}
                {emergencyPickable.length > 0 && (
                  <TextField
                    select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) field.onChange([...field.value, e.target.value]);
                    }}
                    slotProps={{ select: { displayEmpty: true } }}
                  >
                    <MenuItem value="">Add emergency contact…</MenuItem>
                    {emergencyPickable.map((c) => (
                      <MenuItem key={c.id} value={c.id}>
                        {c.displayName}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              </>
            );
          }}
        />
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: '4px', '& > label': { fontSize: 12, color: 'text.subtle' } }}>
        <Controller
          name="deceased"
          control={control}
          render={({ field }) => (
            <Typography variant="caption" sx={{ color: 'text.secondary' }} component="label">
              <input type="checkbox" checked={field.value} onChange={(e) => field.onChange(e.target.checked)} /> Deceased
            </Typography>
          )}
        />
        {deceased && (
          <Controller name="deathDate" control={control} render={({ field }) => <TextField type="date" {...field} />} />
        )}
      </Box>

      {errors.root && <Typography variant="body2" component="p" sx={{ my: 0.5, color: 'error.main' }}>{errors.root.message}</Typography>}
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button variant="contained" type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="outlined" onClick={onDone} disabled={isSubmitting}>
          Cancel
        </Button>
      </Box>
    </Box>
  );
}

/** The shared choices, plus a value already stored that isn't one of them — the API takes free strings, and
 *  an edit must not silently drop what an import wrote. */
function withCurrent(options: readonly string[], current: string | null | undefined): string[] {
  return current && !options.includes(current) ? [...options, current] : [...options];
}

type ContactWrites = {
  revise: ReturnType<typeof useReviseContact>;
  setChannels: ReturnType<typeof useSetContactChannels>;
  setTags: ReturnType<typeof useSetContactTags>;
  addResidency: ReturnType<typeof useAddResidency>;
  reviseResidency: ReturnType<typeof useReviseResidency>;
  moveOutOfResidency: ReturnType<typeof useMoveOutOfResidency>;
  removeResidency: ReturnType<typeof useRemoveResidency>;
  setProfiles: ReturnType<typeof useSetContactProfiles>;
  setEmergency: ReturnType<typeof useSetEmergencyContacts>;
  markDeceased: ReturnType<typeof useMarkContactDeceased>;
  clearDeceased: ReturnType<typeof useClearContactDeceased>;
};

async function persistContact(
  v: ContactFormValues,
  contact: ContactDto,
  residencies: ResidencyDto[],
  cleanAddresses: (AddressValues & { id: string | null })[],
  writes: ContactWrites,
): Promise<void> {
  const id = contact.id;
  const rev: ReviseContactRequest = {};
  if (norm(v.givenName) !== norm(contact.givenName)) rev.givenName = v.givenName;
  if (norm(v.middleName) !== norm(contact.middleName)) rev.middleName = v.middleName;
  if (norm(v.familyName) !== norm(contact.familyName)) rev.familyName = v.familyName;
  if (norm(v.nickname) !== norm(contact.nickname)) rev.nickname = v.nickname;
  if (v.displayNameFormat !== (contact.displayNameFormat ?? DisplayNameFormat.Full)) rev.displayNameFormat = v.displayNameFormat;
  const nextBirthday = birthdayFromFields({
    yearKnown: v.birthdayYearKnown, date: v.birthday, month: v.birthdayMonth, day: v.birthdayDay,
  });
  if (partialDateKey(nextBirthday) !== partialDateKey(contact.birthday)) rev.birthday = nextBirthday;
  if (Object.keys(rev).length > 0) await writes.revise.mutateAsync({ id, data: rev });

  const cleanChannels = v.channels.filter((c) => c.value.trim()).map((c) => ({ ...c, value: c.value.trim() }));
  if (JSON.stringify(cleanChannels) !== JSON.stringify(contact.channels)) await writes.setChannels.mutateAsync({ id, data: { channels: cleanChannels } });
  const nextTags = withPinPreserved(v.tags, contact.tags);
  if (!sameList(nextTags, contact.tags ?? [])) await writes.setTags.mutateAsync({ id, data: { tags: nextTags } });

  const kept = new Set(cleanAddresses.flatMap((a) => (a.id ? [a.id] : [])));
  for (const r of residencies.filter((x) => !kept.has(x.id))) await writes.removeResidency.mutateAsync({ id: r.id });
  for (const { id: residencyId, ...data } of cleanAddresses) {
    if (!residencyId) {
      await writes.addResidency.mutateAsync({ id, data });
      continue;
    }
    const stored = residencies.find((r) => r.id === residencyId)!;
    if (residencyKey(data) === residencyKey(stored)) continue;
    // An end date entered on an open residency, nothing else changed, is a move rather than a correction.
    if (data.movedOut && !stored.movedOut && residencyKey({ ...data, movedOut: null }) === residencyKey(stored))
      await writes.moveOutOfResidency.mutateAsync({ id: residencyId, data: { movedOut: data.movedOut } });
    else await writes.reviseResidency.mutateAsync({ id: residencyId, data });
  }

  const cleanProfiles = v.profiles.filter((p) => norm(p.service) && norm(p.handle));
  if (JSON.stringify(cleanProfiles) !== JSON.stringify(contact.profiles))
    await writes.setProfiles.mutateAsync({ id, data: { profiles: cleanProfiles } });

  if (!sameList(v.emergency, contact.emergencyContactIds))
    await writes.setEmergency.mutateAsync({ id, data: { contactIds: v.emergency } });

  if (v.deceased !== !!contact.deceased || (v.deceased && v.deathDate !== (contact.deathDate ?? ''))) {
    if (v.deceased) await writes.markDeceased.mutateAsync({ id, data: { deathDate: v.deathDate || null } });
    else await writes.clearDeceased.mutateAsync({ id });
  }
}

