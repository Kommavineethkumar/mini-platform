// A person's own check-ins as one Markdown file: a heading with the day and the health for each, then its text as it was written. Pure.
import { authorId, newestFirst } from "./checkinBody";
import { healthLabel, type Update } from "./core";

/** The check-ins this person wrote, newest first. `me` is their id in a shared project; alone, all of them are theirs. */
export const ownCheckins = (feed: readonly Update[], me: string | "only-me"): Update[] => newestFirst(feed).filter((u) => me === "only-me" || authorId(u) === me);

/** In a check-in the parts are headings of the same level as here, so they go down a level, or as many as asked; a "#" inside a code fence is no heading. */
export function lowered(body: string, by = 1): string {
  let fence = "";
  return body.replace(/\r\n?/g, "\n").trim().split("\n").map((line) => {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) { fence = fence ? "" : mark; return line; }
    return !fence && /^#{1,5}\s/.test(line) ? `${"#".repeat(by)}${line}` : line;
  }).join("\n");
}

export function checkinsMarkdown(own: readonly Update[], dayOf: (at: number) => string): string {
  return `# My check-ins\n\n${own.map((u) => `## ${dayOf(u.createdAt)}, ${healthLabel(u.health).toLowerCase()}\n\n${lowered(u.body)}`).join("\n\n")}\n`;
}
