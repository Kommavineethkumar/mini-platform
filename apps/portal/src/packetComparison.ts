import type { PacketView } from "./collab";

const columns = ["title", "note", "excerpt", "evidence", "capturedAt", "by"] as const;
type Column = typeof columns[number];
type Entry = { entry: PacketView; position: number };
type Unmatched = Entry & { ambiguous: boolean };
type Matched = { before: Entry; after: Entry; changed: Column[]; reordered: boolean };

const indexed = (entries: readonly PacketView[]): Entry[] => entries.map((entry, i) => ({ entry, position: i + 1 }));
const signature = ({ entry }: Entry) => JSON.stringify(columns.map((key) => entry[key]));

function byUrl(entries: readonly Entry[]) {
  const groups = new Map<string, Entry[]>();
  for (const row of entries) {
    const url = row.entry.url;
    const group = groups.get(url) ?? [];
    group.push(row);
    groups.set(url, group);
  }
  return groups;
}

/** Use only the contents of the two authorized immutable snapshots. A duplicate URL is not a move or edit by itself. */
export function comparePacketEntries(before: readonly PacketView[], after: readonly PacketView[]) {
  const previous = byUrl(indexed(before)), current = byUrl(indexed(after));
  const removed: Unmatched[] = [], added: Unmatched[] = [], matched: Matched[] = [];
  if (before.length === after.length
    && before.every((entry, i) => entry.url === after[i]?.url && columns.every((key) => entry[key] === after[i]?.[key]))) {
    return { removed, added, changed: matched };
  }
  const match = (a: Entry, b: Entry) => matched.push({
    before: a, after: b, changed: columns.filter((key) => a.entry[key] !== b.entry[key]), reordered: false,
  });
  for (const url of new Set([...previous.keys(), ...current.keys()])) {
    const old = previous.get(url) ?? [], next = current.get(url) ?? [];
    const [original] = old, [revision] = next;
    if (old.length === 1 && next.length === 1 && original && revision) { match(original, revision); continue; }
    const ambiguous = old.length > 0 && next.length > 0;
    const consumed = new Set<Entry>();
    for (const a of old) {
      const sig = signature(a);
      const candidates = next.filter((b) => signature(b) === sig);
      const [candidate] = candidates;
      if (candidates.length === 1 && candidate && old.filter((row) => signature(row) === sig).length === 1) {
        consumed.add(candidate);
        match(a, candidate);
      } else removed.push({ ...a, ambiguous });
    }
    for (const row of next) if (!consumed.has(row)) added.push({ ...row, ambiguous });
  }
  const originalOrder = [...matched].sort((a, b) => a.before.position - b.before.position);
  matched.sort((a, b) => a.after.position - b.after.position);
  matched.forEach((row, i) => { row.reordered = row !== originalOrder[i]; });
  added.sort((a, b) => a.position - b.position);
  removed.sort((a, b) => a.position - b.position);
  return { added, removed, changed: matched.filter((r) => r.changed.length || r.reordered) };
}
