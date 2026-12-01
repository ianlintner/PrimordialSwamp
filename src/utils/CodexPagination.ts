/**
 * Pure Codex page maths. Kept out of the Phaser scene so pagination can be
 * unit-tested (see test/utils/CodexPagination.test.ts).
 */
export interface CodexPage {
  /** Clamped zero-based page index. */
  page: number;
  /** Always at least 1, even for an empty codex. */
  pageCount: number;
  /** Index of the first entry on this page. */
  start: number;
  /** Index just past the last entry on this page. */
  end: number;
}

export function getCodexPage(total: number, page: number, pageSize: number): CodexPage {
  if (!Number.isInteger(total) || total < 0) throw new RangeError('total must be a non-negative integer');
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new RangeError('pageSize must be a positive integer');
  if (!Number.isInteger(page)) throw new RangeError('page must be an integer');

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(page, 0), pageCount - 1);
  const start = current * pageSize;
  return { page: current, pageCount, start, end: Math.min(start + pageSize, total) };
}
