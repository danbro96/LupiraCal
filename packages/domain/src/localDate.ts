import { parseYmd, ymd } from '@danbro96/lupira-domain-core/time';

/** The calendar day a local-midnight Date names. */
export function plainDateOfLocal(d: Date): Temporal.PlainDate {
  return Temporal.PlainDate.from(ymd(d));
}

export function localDateOf(day: Temporal.PlainDate): Date {
  return parseYmd(day.toString());
}
