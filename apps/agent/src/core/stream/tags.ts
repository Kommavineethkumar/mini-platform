// Stream's Lists: the #tags in an entry, read by the same rules as the Notes app (apps/notes/src/core.ts `extractTags`), so a
// list here counts what Notes counts. Apps cannot import each other, so the rules are copied, and test/stream-tags.test.ts
// holds the cases that must agree.

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** Each line with whether it is inside (or delimits) a fenced code block: nothing in there is a tag or a link. */
export function scanLines(text: string): { text: string; code: boolean }[] {
  const out: { text: string; code: boolean }[] = [];
  let fence: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(FENCE);
    const run = marker?.[1] ?? "";
    if (fence) {
      if (run && run[0] === fence[0] && run.length >= fence.length && !(marker?.[2] ?? "").trim()) fence = null;
      out.push({ text: line, code: true });
    } else if (run) {
      fence = run;
      out.push({ text: line, code: true });
    } else out.push({ text: line, code: false });
  }
  return out;
}

/** A line with its `code spans` blanked out. */
export const stripCodeSpans = (line: string): string => line.replace(/(`+)[\s\S]*?\1/g, " ");

/** A tag starts a word, in any script: `#plan`, `#work/q3`, `#घर`. Not `# Heading`, not `a#b`, `&#39;` or a link's `#fragment`. */
const TAG = /(^|[^\w&/#])#(\p{L}[\p{L}\p{M}\p{N}_/-]*)/gu;

/** The `#tags` of an entry, lower-cased, each once, in the order they first appear. Code blocks and code spans are skipped. */
export function tagsOf(text: string): string[] {
  const seen = new Set<string>();
  for (const l of scanLines(text)) {
    if (l.code) continue;
    for (const m of stripCodeSpans(l.text).matchAll(TAG)) seen.add((m[2] ?? "").replace(/[/-]+$/, "").toLowerCase());
  }
  seen.delete("");
  return [...seen];
}

export interface TagCount { tag: string; count: number }

/** Every tag across the entries with how many carry it: most used first, then A to Z. */
export function tagCounts(entries: readonly { tags: readonly string[] }[]): TagCount[] {
  const counts = new Map<string, number>();
  for (const e of entries) for (const t of e.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** The entries in one list: all of them for `null`, else those carrying the tag. */
export function inList<T extends { tags: readonly string[] }>(entries: readonly T[], tag: string | null): T[] {
  if (!tag) return [...entries];
  const t = tag.toLowerCase();
  return entries.filter((e) => e.tags.includes(t));
}
