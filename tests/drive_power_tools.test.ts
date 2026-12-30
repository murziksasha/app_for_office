import { describe, expect, it } from 'vitest';
import { buildBatchRenamePlan } from '../src/drive/BatchRenameDialog';

describe('drive batch rename', () => {
  it('applies find/replace, prefix/suffix numbering, and detects collisions', () => {
    const plan = buildBatchRenamePlan(
      ['draft 1.txt', 'draft 2.txt'],
      ['draft 1.txt', 'draft 2.txt', 'taken_1.txt'],
      {
        find: 'draft ',
        replace: 'final_',
        useRegex: false,
        prefix: 'doc_',
        suffix: '_{n}',
        startNumber: 1,
      },
    );
    expect(plan).toEqual([
      { from: 'draft 1.txt', to: 'doc_final_1_1.txt', conflict: false },
      { from: 'draft 2.txt', to: 'doc_final_2_2.txt', conflict: false },
    ]);

    const collision = buildBatchRenamePlan(
      ['a.txt'],
      ['a.txt', 'taken_1.txt'],
      {
        find: 'a',
        replace: 'taken_{n}',
        useRegex: false,
        prefix: '',
        suffix: '',
        startNumber: 1,
      },
    );
    // {n} is expanded in prefix/suffix, not replace; test direct collision
    const directCollision = buildBatchRenamePlan(
      ['a.txt'],
      ['a.txt', 'taken_1.txt'],
      {
        find: 'a',
        replace: 'taken',
        useRegex: false,
        prefix: '',
        suffix: '_{n}',
        startNumber: 1,
      },
    );
    expect(collision[0].conflict).toBe(false);
    expect(directCollision[0].conflict).toBe(true);
  });
});
