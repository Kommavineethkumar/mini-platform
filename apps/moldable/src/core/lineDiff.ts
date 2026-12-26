// What changed between two versions of a text, line by line, for reading. Bounded in what it compares and in what it gives back, so
// that a huge snippet cannot hold up the page. Pure.

export type DiffRow =
  | { how: "same" | "added" | "removed"; text: string }
  /** Lines that did not change and are left out. */
  | { how: "fold"; count: number }
  /** Rows past the most that are given back. */
  | { how: "more"; count: number };

/** Above this many comparisons the part that differs counts as replaced as a whole. */
const CELLS_MOST = 250_000;
export const ROWS_MOST = 400;
/** How many lines that did not change stay around a change. */
const AROUND = 2;

type Line = Extract<DiffRow, { text: string }>;

export function diffRows(before: string, now: string): DiffRow[] {
  const a = before.split("\n"), b = now.split("\n");
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail;
  const rows: Line[] = a.slice(0, head).map((text) => ({ how: "same", text }));
  let i = 0, j = 0;
  if (n * m <= CELLS_MOST) {
    // The longest run of lines both have, filled from the end, so that it can be walked forward.
    const w = m + 1, t = new Uint32Array((n + 1) * w), at = (x: number, y: number) => t[x * w + y] ?? 0;
    for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) t[x * w + y] = a[head + x] === b[head + y] ? at(x + 1, y + 1) + 1 : Math.max(at(x + 1, y), at(x, y + 1));
    while (i < n && j < m) {
      const mine = a[head + i] ?? "", theirs = b[head + j] ?? "";
      if (mine === theirs) { rows.push({ how: "same", text: mine }); i++; j++; }
      else if (at(i + 1, j) >= at(i, j + 1)) { rows.push({ how: "removed", text: mine }); i++; }
      else { rows.push({ how: "added", text: theirs }); j++; }
    }
  }
  for (; i < n; i++) rows.push({ how: "removed", text: a[head + i] ?? "" });
  for (; j < m; j++) rows.push({ how: "added", text: b[head + j] ?? "" });
  for (const text of a.slice(a.length - tail)) rows.push({ how: "same", text });
  return cut(fold(rows));
}

/** Long runs of lines that did not change become one row that counts them. */
function fold(rows: Line[]): DiffRow[] {
  const out: DiffRow[] = [];
  for (let at = 0; at < rows.length;) {
    let end = at;
    while (end < rows.length && rows[end]?.how === "same") end++;
    if (end === at) { out.push(rows[at] as Line); at++; continue; }
    const from = at === 0 ? 0 : at + AROUND, to = end === rows.length ? end : end - AROUND;
    // One line left out would take the place of itself.
    if (to - from < 2) out.push(...rows.slice(at, end));
    else out.push(...rows.slice(at, from), { how: "fold", count: to - from }, ...rows.slice(to, end));
    at = end;
  }
  return out;
}

const cut = (rows: DiffRow[]): DiffRow[] => (rows.length <= ROWS_MOST ? rows : [...rows.slice(0, ROWS_MOST), { how: "more", count: rows.length - ROWS_MOST }]);
