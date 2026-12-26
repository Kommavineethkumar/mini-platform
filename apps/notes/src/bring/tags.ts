// Tags and folders of other tools as Notes keeps them: `#tags` in the text. Notes has no folders, so a folder can become a tag
// with its parts between slashes (`#work/plans`). Pure.
import { TAG_BODY, extractTags } from "../core";

const TAG = new RegExp(`^${TAG_BODY}$`, "u");

/** A tag as another tool wrote it (`"#tax"`, `Home Office`) as a Notes tag, or null when Notes could not read it back as one. */
export function noteTag(raw: string): string | null {
  // Far longer than any tag: not worth tidying, and a very long one would hold the window up.
  if (raw.length > 1_000) return null;
  const tag = raw.trim().replace(/^#/, "").replace(/[\s.&+]+/g, "-").replace(/[,;:!?'"()]+/g, "").replace(/^[-/]+|[-/]+$/g, "");
  return tag.length <= 80 && TAG.test(tag) ? tag : null;
}

/** The tag for a note's folders, or null for a name with letters a tag cannot hold. */
export const folderTag = (folders: readonly string[]): string | null => (folders.length ? noteTag(folders.map((f) => f.replace(/\//g, " ").trim()).join("/")) : null);

/** `text` with `tags` on a last line, those it does not already hold. A tag Notes cannot use stays as words, so it is not lost. */
export function withTags(text: string, tags: readonly string[]): string {
  const have = new Set(extractTags(text)), add: string[] = [], words: string[] = [];
  for (const raw of tags) {
    const tag = noteTag(raw);
    if (!tag) { const said = raw.replace(/\s+/g, " ").trim(); if (said && !words.includes(said)) words.push(said); continue; }
    if (have.has(tag.toLowerCase())) continue;
    have.add(tag.toLowerCase());
    add.push(`#${tag}`);
  }
  const lines = [...(words.length ? [`Tags: ${words.join(", ")}`] : []), ...(add.length ? [add.join(" ")] : [])];
  return lines.length ? `${text.trimEnd()}\n\n${lines.join("\n")}` : text;
}
