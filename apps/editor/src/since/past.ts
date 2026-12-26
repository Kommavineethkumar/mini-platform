// "It worked before" (Terminal's "See what changed", `show.changes` with `since`): one file now beside how it was when the command
// last passed. That text came along with the hand-off, or git has it: then it is shown only when it has the very id Terminal saw, so
// nothing is ever compared with another version. Loaded with the review.
import { blobId } from "@mini/kit/src/gitBlob";
import { maySecret, secretName } from "@mini/kit/src/secretPath";
import type { SinceFile, SincePass, Was } from "@mini/sdk/since-pass";
import { fenced, MAX_ASK_CHARS } from "../ask";
import { collapse, type DiffRow, diffLines, type LineRow, splitLines } from "../diff";
import { fsx, isNotText } from "../files";
import type { ChangedFile } from "../gitchanges/files";
import type { Compared } from "../gitchanges/useGitChanges";
import { gitHere } from "../repos/here";

/** `text`: null when the file was not there. */
export type Past = { text: string | null } | { why: string };

const WHY: Record<Extract<Was, { why: string }>["why"], string> = {
  secret: "It may hold passwords or keys, so no copy of it was kept.",
  large: "No copy of it was kept, because it is large or many files had changes that were not committed.",
  nottext: "It is not text, so no copy of it was kept.",
};
const LOST = "Git no longer shows it as it was then.";

export async function pastOf(s: SincePass, f: SinceFile): Promise<Past> {
  const { was } = f;
  if ("text" in was) return { text: was.text };
  if ("none" in was) return { text: null };
  if ("why" in was) return { why: WHY[was.why] };
  for (const at of s.commit ? [s.commit, null] : [null]) {
    const got = await gitHere.show(f.path, at, s.top).catch(() => null);
    if (typeof got?.text === "string" && (await blobId(new TextEncoder().encode(got.text))) === was.blob) return { text: got.text };
  }
  return { why: LOST };
}

/** The file on disk: null when it is not there. Throws when it is not text. */
export async function textNow(path: string): Promise<string | null> {
  if ((await fsx.stat(path)).exists === false) return null;
  return fsx.read(path);
}

/** `text` with the line breaks the file has on disk: git may keep others than the ones it writes there. */
export const asOnDisk = (text: string, now: string | null): string => (now?.includes("\r\n") && !/(?<!\r)\n/.test(now) && !text.includes("\r") ? text.replace(/\n/g, "\r\n") : text);

/** All of a text on one side, for a file that was not there or is gone. */
const oneSide = (text: string, kind: "add" | "del"): LineRow[] => splitLines(text.replace(/\r?\n$/, "")).map((line, i) => (kind === "add" ? { kind, b: i + 1, text: line } : { kind, a: i + 1, text: line }));
export const rowsBetween = (past: string | null, now: string | null): DiffRow[] => {
  if (past === null) return now ? oneSide(now, "add") : [];
  if (now === null) return past ? oneSide(past, "del") : [];
  return collapse(diffLines(past, now));
};

export interface Beside extends Compared { past: Past; now: string | null; /** It reads as it did then. */ same: boolean }

export async function besidePast(s: SincePass, f: SinceFile): Promise<Beside> {
  const past = await pastOf(s, f);
  let now: string | null;
  try { now = await textNow(f.path); } catch (e) {
    if (!isNotText(e)) throw e;
    return { past, now: null, same: false, mark: "", rows: [], title: "Its lines can't be compared", note: "It is not text now." };
  }
  if ("why" in past) return { past, now, same: false, mark: "", rows: [], title: "It changed, and how it was is not known", note: past.why };
  const same = past.text === now || (past.text !== null && now !== null && asOnDisk(past.text, now) === now), rows = same ? [] : rowsBetween(past.text, now);
  return { past, now, same, mark: "", rows, ...(rows.length ? {} : same ? { title: past.text === null ? "It is not there, as when it passed" : "The same as when it passed" } : { title: past.text === null ? "The file is new and empty" : now === null ? "The file was empty" : "Only the line breaks changed" }) };
}

export const maskedPath = (path: string): boolean => maySecret(path) || secretName(path);
export const asChanged = (f: SinceFile): ChangedFile => ({ path: f.path, kind: "none" in f.was ? "new" : f.gone ? "deleted" : "changed", secret: maskedPath(f.path) });

/** The rows as a patch says them. */
const patchOf = (path: string, rows: readonly DiffRow[]): string =>
  [`--- ${path}, when it passed`, `+++ ${path}, now`, ...rows.map((r) => (r.kind === "gap" ? `@@ ${r.count} unchanged ${r.count === 1 ? "line" : "lines"} @@` : `${r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}${r.text}`))].join("\n");

/** The `ask.agent` hand-off: the command, what failed, and these changes. Filled in, not sent. */
export function sinceAsk(s: SincePass, ago: string, seen: readonly { file: SinceFile; is: Beside | null }[]) {
  const parts: string[] = [], out: string[] = [], secrets: string[] = [];
  let room = MAX_ASK_CHARS - 200;
  for (const { file, is } of seen) {
    if (maskedPath(file.path)) { secrets.push(file.path); continue; }
    if (is?.same) continue;
    const text = is?.rows.length ? patchOf(file.path, is.rows) : null;
    if (text === null || text.length + 2 > room) { out.push(file.path); continue; }
    parts.push(text); room -= text.length + 2;
  }
  const some = (list: string[]) => (list.length > 6 ? `${list.slice(0, 6).join(", ")} and ${list.length - 6} more` : list.join(", "));
  const notes = [
    out.length > 0 && `Changed too, but not attached: ${some(out)}.`,
    secrets.length > 0 && `Not attached, because ${secrets.length === 1 ? "it" : "they"} may hold passwords or keys: ${some(secrets)}.`,
    s.more && `${s.more} more changed files are not listed.`,
  ].filter(Boolean);
  const command = s.command.includes("`") || s.command.includes("\n") ? "This command" : `\`${s.command}\``;
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: [`${command} passed ${ago} and fails now. Find out which of the changes since then broke it, and fix that.`, ...notes].join(" "),
      attachments: [
        ...(s.failed ? [{ kind: "terminal", title: s.failed.title, text: s.failed.text, ...(s.failed.ran === undefined ? {} : { ran: s.failed.ran }) }] : []),
        ...(parts.length ? [{ kind: "file", title: "Changes since it passed", text: fenced(parts.join("\n\n"), "diff") }] : []),
      ],
    },
  };
}
