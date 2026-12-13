import { startOfWeek } from '@danbro96/lupira-domain-core/temporal';
import { addDays, addMonths, fmtMonthTitle, fmtWeekRange, ymd } from '@danbro96/lupira-domain-core/time';
import { localDateOf, plainDateOfLocal } from '@lupira/cal-domain/localDate';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { isTaskRow } from '../../domain/taskRows';
import { usePrefs } from '../../state/prefs-store';
import type { CalRow } from '../../state/useOccurrences';
import type { CalendarJump } from '../calendar/jump';
import { MonthPane } from '../calendar/MonthPane';
import { useCalendarHeader } from '../calendar/useCalendarHeader';
import { WeekView } from '../calendar/WeekView';
import { BridgePrompt } from '../components/BridgePrompt';
import { SyncBanner } from '../components/SyncBanner';
import type { RootStackParamList } from '../navigation/types';
import { useColors } from '../theme';
import { detach } from '@danbro96/lupira-expo-diagnostics/log';

/** Owns what the two modes share — the mode, the anchor date and jumps — and routes taps; each pane owns
 *  its own paging and selection. Month: MonthPane (grid + day sheet). Week: timed lanes with
 *  tap-to-create slots. The header is the period control (useCalendarHeader), and swiping either grid
 *  steps the period, so the grid gets the rows a toolbar would take. */
export function CalendarScreen() {
  const c = useColors();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const mode = usePrefs((p) => p.calendarMode);
  const prefsLoaded = usePrefs((p) => p.loaded);
  const [anchor, setAnchor] = useState(() => new Date());
  const [jump, setJump] = useState<CalendarJump>({ seq: 0, toNow: false });

  const weekStart = localDateOf(startOfWeek(plainDateOfLocal(anchor)));
  const title = mode === 'month' ? fmtMonthTitle(anchor) : fmtWeekRange(weekStart, addDays(weekStart, 6));

  // Functional: two quick swipes can both land before a re-render.
  const step = (dir: 1 | -1) => {
    setAnchor((a) => (mode === 'month' ? addMonths(a, dir) : addDays(a, dir * 7)));
  };
  const jumpTo = (date: Date, how: { toNow?: boolean; select?: boolean }) => {
    setAnchor(date);
    setJump((j) => ({ seq: j.seq + 1, toNow: how.toNow ?? false, day: how.select ? ymd(date) : undefined }));
  };

  useCalendarHeader({
    title,
    mode,
    anchor,
    onToday: () => jumpTo(new Date(), { toNow: true }),
    onPickDate: (d: Date) => jumpTo(d, { select: true }),
    onToggleMode: () => {
      detach(usePrefs.getState().setCalendarMode(usePrefs.getState().calendarMode === 'month' ? 'week' : 'month'), 'prefs:calendarMode');
    },
  });

  const openOccurrence = (row: CalRow) => {
    // Tasks live in LupiraTasks, not the mirror — route to the read-only TaskDetail screen.
    if (isTaskRow(row)) navigation.navigate('TaskDetail', { listId: row.task.listId, itemId: row.task.itemId });
    else if (row.source === 'birthday') navigation.navigate('ContactDetail', { contactId: row.source_id });
    else if (row.source === 'subscribed') navigation.navigate('SubscribedEventDetail', { eventId: row.source_id, start: row.start_utc });
    // A holiday has nothing more to show than its row.
    else if (row.source === 'holiday') return;
    else navigation.navigate('ItemDetail', { itemId: row.source_id, occurrence: row.original_start ?? undefined });
  };
  const createSlot = (day: string, time: string) => {
    navigation.navigate('ItemEdit', { day, time });
  };

  return (
    <View style={[styles.root, { backgroundColor: c.bg }]}>
      <SyncBanner />
      <BridgePrompt />
      {/* Until prefs load the mode is a guess; mounting month first would flash it and fetch its grid. */}
      {!prefsLoaded ? null : mode === 'month' ? (
        <MonthPane anchor={anchor} jump={jump} onStep={step} onOpenOccurrence={openOccurrence} />
      ) : (
        <View style={styles.area}>
          <WeekView
            weekStart={weekStart}
            jump={jump}
            onStep={step}
            onPressOccurrence={openOccurrence}
            onCreateSlot={createSlot}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  area: { flex: 1, overflow: 'hidden' },
});
