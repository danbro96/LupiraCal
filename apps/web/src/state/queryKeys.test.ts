import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('query keys', () => {
  it('are never written as path literals', () => {
    const offenders = Object.entries(sources)
      .filter(([, text]) => /queryKey:\s*\[\s*['"]\//.test(text))
      .map(([file]) => file);
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    expect(offenders).toEqual([]);
  });
});
