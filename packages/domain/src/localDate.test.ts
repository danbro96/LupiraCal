import { describe, expect, it } from 'vitest';
import { localDateOf, plainDateOfLocal } from './localDate';

describe('plainDateOfLocal', () => {
  it('reads the local calendar day, not the UTC one', () => {
    expect(plainDateOfLocal(new Date(2026, 0, 1, 0, 30)).toString()).toBe('2026-01-01');
    expect(plainDateOfLocal(new Date(2026, 11, 31, 23, 59)).toString()).toBe('2026-12-31');
  });
});

describe('localDateOf', () => {
  it('is local midnight of the day', () => {
    expect(localDateOf(Temporal.PlainDate.from('2026-03-29'))).toEqual(new Date(2026, 2, 29));
  });

  it('round-trips with plainDateOfLocal', () => {
    const day = Temporal.PlainDate.from('2026-10-25');
    expect(plainDateOfLocal(localDateOf(day)).equals(day)).toBe(true);
  });
});
