import { describe, expect, it } from 'vitest';
import { Aggregate } from './aggregates';
import { opForDisplay, stamp, type ClientOp } from './ops';

describe('opForDisplay', () => {
  it('masks a door code and keeps the rest of the op', () => {
    const op: ClientOp = {
      ...stamp(Aggregate.placeEntry, 'p1'), kind: 'contact.placeEntry.setCode',
      placeId: 'p1', contactId: 'c1', codeId: 'k1', label: 'Port', code: '1234', note: 'Back door',
    };
    expect(opForDisplay(op)).toEqual({ ...op, code: '••••' });
    expect(op.code).toBe('1234');
  });

  it('shows other ops as they are', () => {
    const op: ClientOp = { ...stamp(Aggregate.placeEntry, 'p1'), kind: 'contact.placeEntry.removeCode', placeId: 'p1', contactId: 'c1', codeId: 'k1' };
    expect(opForDisplay(op)).toBe(op);
  });
});
