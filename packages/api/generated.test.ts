import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(new URL('.', import.meta.url).pathname, 'src/generated');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const queryFiles = walk(join(root, 'query'));
// A key is its path as split segments; path parameters read as `{}`.
const keys = queryFiles.flatMap((f) =>
  [...readFileSync(f, 'utf8').matchAll(/return \[\s*([\s\S]*?)\s*\] as const/g)]
    // An infinite variant shares its path's key under a leading 'infinite'.
    .filter((m) => !m[1].startsWith("'infinite'"))
    .map(
      (m) =>
        '/' +
        m[1]
          .split('...')[0]
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => t.match(/^'(.*)'$/)?.[1] ?? '{}')
          .join('/'),
    ),
);

// The mutations in a generated file whose invalidation omits `target`.
function mutationsMissing(file: string, target: string): string[] {
  const text = readFileSync(join(root, 'query', file), 'utf8');
  const blocks = [...text.matchAll(/export const get(\w+)MutationOptions[\s\S]*?return\s+\{\s*\.\.\.mutationOptions/g)];
  expect(blocks.length).toBeGreaterThan(3);
  return blocks.filter((m) => !m[0].includes(target)).map((m) => m[1]);
}

describe('generated client', () => {
  // The reason the merge exists. Before it, orval derived keys from the path alone, so /pingz was
  // one key across four clients and /items across two — managed by prose in CLAUDE.md and
  // hand-prefixed keys at the call sites. Prefixed paths make them distinct by construction.
  it('has keys to check', () => {
    expect(keys.length).toBeGreaterThan(50);
  });

  it("contact-api mutations also refresh the BFF's contact context", () => {
    expect(mutationsMissing('contact/contact.ts', "['api','contacts']")).toEqual([]);
  });

  it('has no duplicate react-query keys', () => {
    const dupes = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect([...new Set(dupes)]).toEqual([]);
  });

  it('keeps the formerly-colliding routes apart', () => {
    const endingIn = (tail: string) => keys.filter((k) => k.endsWith(tail)).sort();
    expect(endingIn('/pingz')).toEqual([]); // stripped outright, not disambiguated
    expect(endingIn('/sync/containers')).toEqual(['/api/sync/containers', '/contact-api/sync/containers']);
    expect(endingIn('/me')).toEqual(['/contact-api/me']);
  });

  // Anything not under a cluster prefix is an endpoint the BFF declares itself, which is how one
  // migrates off the proxy.
  it('routes every proxied key through a cluster prefix', () => {
    const prefixes = ['/api/', '/contact-api/', '/geo-api/', '/tasks-api/', '/photo-api/', '/comms-api/'];
    expect(keys.filter((k) => !prefixes.some((p) => k.startsWith(p)))).toEqual(['/auth/user']);
  });

  it('generates both flavours over one set of models', () => {
    const tags = ['bff-contacts', 'cal', 'comms', 'contact', 'geo', 'lupira-cal-bff', 'photo', 'tasks'];
    for (const dir of ['query', 'fetch']) {
      // Directories only: orval also writes an index.ts barrel beside them.
      const entries = readdirSync(join(root, dir), { withFileTypes: true });
      expect(entries.filter((e) => e.isDirectory()).map((e) => e.name).sort()).toEqual(tags);
    }
    // Both import types from the shared models dir rather than carrying their own copy.
    for (const f of [...queryFiles, ...walk(join(root, 'fetch'))]) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/from '\.\.\/\.\.\/\.\.\/models/);
    }
  });
});
