// Review and commit (Labs, `labsCommit`): "Write it with the Agent". What goes into the Agent's box for a commit message: the
// ticked files' changes and the first lines of the last commits as the example of the repository's own style. Filled in there,
// never sent. By the rules of the other hand-offs (../gitchanges/model.ts): a file that may hold passwords or keys is only
// counted, and as much of the text as fits goes along. Pure.
import { holdsSecrets, mayHoldSecret } from "../comments/policy";
import { reviewAsk } from "../gitchanges/model";
import type { ChangedFile } from "../gitchanges/model";
import { maySecret } from "../gitchanges/secrets";
import { type Change, KIND_WORD } from "./model";
import { filesNamed } from "./stopped";

/** The intent that brings the message back (CONTRACT § 3.8). */
export const MESSAGE_INTENT = "commit.message";
/** How many of the last commits show the style. */
export const MOST_SUBJECTS = 10;
const MAX_SUBJECT = 200;

const secret = (path: string): boolean => maySecret(path) || holdsSecrets(path);
/** The ticked files as the hand-offs know them. */
export const askFiles = (chosen: readonly Change[]): ChangedFile[] => chosen.map((c) => ({
  path: c.path, ...(c.from ? { from: c.from } : {}), kind: c.kind === "repo" ? "folder" : c.kind, ...(c.binary ? { noLines: true } : {}), secret: secret(c.path) || (!!c.from && secret(c.from)),
}));

const LEFT_OUT = "(a line that may hold a password or a key was left out)";
/** The patch without lines that may hold a password or a key, nor what stands inside a private key. */
export function withoutSecretLines(patch: string): string {
  let inText = false, inKey = false;
  return patch.split("\n").map((l) => {
    if (l.startsWith("diff --git ")) { inText = inKey = false; return l; }
    const at = /^@@ [^@]*@@/.exec(l);
    if (at) { inText = true; inKey = false; return mayHoldSecret(l) ? at[0] : l; }
    if (!inText || !l) return l;
    const begins = /-----BEGIN [A-Z ]*PRIVATE KEY/.test(l), out = inKey || begins || mayHoldSecret(l);
    inKey = (inKey || begins) && !/-----END [A-Z ]*PRIVATE KEY/.test(l);
    return out ? `${l[0]}${LEFT_OUT}` : l;
  }).join("\n");
}

const HOW = "Answer with the message alone, in one code block: a first line that says what changed and why, then, only if it helps, an empty line and a few short lines more.";

export interface MessageAsk { patch: string; chosen: readonly Change[]; subjects: readonly string[]; /** Ticked files with edits that are not on disk. */ unsaved: readonly string[]; /** Goes there and back as it is: which workspace this is for. */ ref: string }

/** The `ask.agent` hand-off, or null when nothing of these files may go along. */
export function messageAsk({ patch, chosen, subjects, unsaved, ref }: MessageAsk) {
  const files = askFiles(chosen), open = files.filter((f) => !f.secret), hidden = files.length - open.length;
  if (!open.length) return null;
  const like = subjects.map((s) => s.trim().slice(0, MAX_SUBJECT)).filter((s) => s && !mayHoldSecret(s)).slice(0, MOST_SUBJECTS);
  const question = `Write a commit message for these changes${like.length ? ", in the style of the last commits here" : ""}. ${HOW}`;
  // Pictures and the like have no lines to show: then their names have to do.
  const review = reviewAsk(withoutSecretLines(patch), files, question);
  const names = open.map((f) => `${KIND_WORD[f.kind === "folder" ? "repo" : f.kind]}: ${f.from ? `${f.from} → ` : ""}${f.path}`).join("\n");
  const prompt = review?.data.prompt ?? [question, hidden > 0 && `${hidden === 1 ? "1 more file is" : `${hidden} more files are`} not named, because ${hidden === 1 ? "it" : "they"} may hold passwords or keys.`].filter(Boolean).join(" ");
  const late = unsaved.length ? ` ${filesNamed(unsaved)} ${unsaved.length === 1 ? "has" : "have"} edits that are not saved, so they are not in here.` : "";
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: prompt + late,
      chat: "new",
      reply: { intent: MESSAGE_INTENT, ref },
      attachments: [
        review ? { ...review.data.attachments[0], title: "Changes in this commit" } : { kind: "file", title: "Files in this commit", text: names },
        ...(like.length ? [{ kind: "text", title: "First lines of the last commits", text: like.join("\n") }] : []),
      ],
    },
  };
}

/** The data of `commit.message {text, ref?}`, from outside; null when there is no message in it. */
export function messageGiven(data: unknown): { text: string; ref?: string } | null {
  const d = data as { text?: unknown; ref?: unknown } | null | undefined;
  if (typeof d?.text !== "string" || d.text.length > 20_000) return null;
  // Line ends as the box has them, and nothing a person could not see.
  const text = d.text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b\u2060\u202a-\u202e\u2066-\u2069\ufeff]/gu, "").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  return text.trim() ? { text, ...(typeof d.ref === "string" ? { ref: d.ref } : {}) } : null;
}
