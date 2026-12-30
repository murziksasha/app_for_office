export interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  leftLine: number | null;
  rightLine: number | null;
  text: string;
}

export interface BinaryDiffResult {
  identical: boolean;
  leftSize: number;
  rightSize: number;
  firstDiffOffset: number | null;
  diffByteCount: number;
  samples: Array<{ offset: number; leftByte: number | null; rightByte: number | null }>;
}

export function computeTextDiff(leftText: string, rightText: string, maxLines = 2000): DiffLine[] {
  const a = leftText.replace(/\r\n/g, '\n').split('\n').slice(0, maxLines);
  const b = rightText.replace(/\r\n/g, '\n').split('\n').slice(0, maxLines);
  const m = a.length;
  const n = b.length;

  // For large files, fall back to linear line-by-line comparison to avoid O(m*n) memory blowup
  if (m * n > 250_000) {
    const out: DiffLine[] = [];
    const max = Math.max(m, n);
    for (let i = 0; i < max; i += 1) {
      if (i < m && i < n && a[i] === b[i]) {
        out.push({ kind: 'same', leftLine: i + 1, rightLine: i + 1, text: a[i] });
      } else {
        if (i < m) out.push({ kind: 'removed', leftLine: i + 1, rightLine: null, text: a[i] });
        if (i < n) out.push({ kind: 'added', leftLine: null, rightLine: i + 1, text: b[i] });
      }
    }
    return out;
  }

  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', leftLine: i + 1, rightLine: j + 1, text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'removed', leftLine: i + 1, rightLine: null, text: a[i] });
      i += 1;
    } else {
      out.push({ kind: 'added', leftLine: null, rightLine: j + 1, text: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    out.push({ kind: 'removed', leftLine: i + 1, rightLine: null, text: a[i] });
    i += 1;
  }
  while (j < n) {
    out.push({ kind: 'added', leftLine: null, rightLine: j + 1, text: b[j] });
    j += 1;
  }
  return out;
}

export function computeBinaryDiff(left: Uint8Array, right: Uint8Array, maxSamples = 64): BinaryDiffResult {
  const maxLen = Math.max(left.length, right.length);
  let firstDiffOffset: number | null = null;
  let diffByteCount = 0;
  const samples: Array<{ offset: number; leftByte: number | null; rightByte: number | null }> = [];

  for (let i = 0; i < maxLen; i += 1) {
    const lb = i < left.length ? left[i] : null;
    const rb = i < right.length ? right[i] : null;
    if (lb !== rb) {
      if (firstDiffOffset === null) firstDiffOffset = i;
      diffByteCount += 1;
      if (samples.length < maxSamples) {
        samples.push({ offset: i, leftByte: lb, rightByte: rb });
      }
    }
  }

  return {
    identical: diffByteCount === 0,
    leftSize: left.length,
    rightSize: right.length,
    firstDiffOffset,
    diffByteCount,
    samples,
  };
}
