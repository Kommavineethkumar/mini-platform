// Review and commit (Labs, `labsCommit`): the messages being written, one for each repository and branch, kept on this device. Each
// is used or thrown away by the person; the oldest go first when there are many. Pure.
import { textHash } from "../undo";

export interface Drafts { v: 2; drafts: Record<string, { text: string; at: number }> }
export const MOST_DRAFTS = 20;
const MOST_CHARS = 64 * 1024;

/** The repository by a hash, so its folder's path is not written down again. No branch is a place of its own. */
export const draftKey = (repo: string, branch: string | null): string => `${textHash(repo)}/${branch ?? ""}`;

/** What was kept. Before there was one for each branch it was one text, which is for the branch that is open now (`here`). */
export function readDrafts(raw: unknown, here: string, now: number): Drafts {
  if (typeof raw === "string") return raw.trim() ? { v: 2, drafts: { [here]: { text: raw, at: now } } } : { v: 2, drafts: {} };
  const all = (raw as Partial<Drafts> | null | undefined)?.drafts, out: Drafts["drafts"] = {};
  if (all && typeof all === "object") for (const [k, d] of Object.entries(all)) if (d && typeof d.text === "string" && d.text.trim() && typeof d.at === "number") out[k] = { text: d.text, at: d.at };
  return { v: 2, drafts: out };
}
export function withDraft(d: Drafts, key: string, text: string, now: number): Drafts {
  const { [key]: _was, ...rest } = d.drafts;
  const all = Object.entries(text.trim() && text.length <= MOST_CHARS ? { ...rest, [key]: { text, at: now } } : rest);
  return { v: 2, drafts: Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, MOST_DRAFTS)) };
}
/** The other branches' messages of the same repository, newest first. */
export const otherDrafts = (d: Drafts, key: string): string[] => {
  const repo = key.slice(0, key.indexOf("/") + 1);
  return Object.entries(d.drafts).filter(([k]) => k !== key && k.startsWith(repo)).sort((a, b) => b[1].at - a[1].at).map(([, x]) => x.text);
};
