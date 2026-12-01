import { describe, expect, it } from 'vitest';
import { getCodexPage } from '@/utils/CodexPagination';

describe('getCodexPage', () => {
  it('computes page count and inclusive start/exclusive end for a full page', () => {
    expect(getCodexPage(33, 0, 9)).toEqual({ page: 0, pageCount: 4, start: 0, end: 9 });
  });

  it('clamps the last page to the entry count', () => {
    expect(getCodexPage(33, 3, 9)).toEqual({ page: 3, pageCount: 4, start: 27, end: 33 });
  });

  it('clamps out-of-range page indices instead of showing blank pages', () => {
    expect(getCodexPage(33, -5, 9).page).toBe(0);
    expect(getCodexPage(33, 99, 9).page).toBe(3);
    expect(getCodexPage(33, 99, 9).start).toBe(27);
  });

  it('keeps an empty codex on a single empty page', () => {
    expect(getCodexPage(0, 0, 9)).toEqual({ page: 0, pageCount: 1, start: 0, end: 0 });
  });

  it('rejects invalid sizes', () => {
    expect(() => getCodexPage(10, 0, 0)).toThrow(/pageSize/);
    expect(() => getCodexPage(-1, 0, 9)).toThrow(/total/);
  });
});
