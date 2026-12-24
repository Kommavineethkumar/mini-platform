// The name a second app is kept under. By itself, because the headless worker names copies too (core/carry.ts).
import { MAX_NAME } from "./draftCreate";

/** The name a duplicate is kept under: "Tally copy", "Tally copy 2", … never the same as an app already kept, and within the name limit. */
export function duplicateName(name: string, taken: readonly string[] = []): string {
  const base = (name.trim() || "Untitled app").replace(/ copy(?: \d+)?$/, "");
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const tag = n === 1 ? " copy" : ` copy ${n}`;
    const candidate = `${base.slice(0, MAX_NAME - tag.length).trimEnd()}${tag}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
