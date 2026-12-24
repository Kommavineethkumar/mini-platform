// Retry and edit & resend: take a chat back to just before one of the person's messages, so that message can be sent
// again (as it was, or edited). Pure: the controller checks that nothing runs, saves the result and sends.
//
// The chat's items and the model's history are kept separately, and they do not line up one to one: steering messages
// join the history in the middle of a run, a bot's quiet check rolls its turn back out of the history, and compaction
// replaces older history by a summary. So the cut is found from the end: the history's last user-text insertions must be,
// in order, the message and everything the person said after it. When they are not, nothing is cut.
import type { ContentBlock, ContextAttachment, Conversation, ConvItem, ModelMessage, Run } from "../core/types";
import { pickedAgain } from "../core/picked";
import { PRUNED_IMAGE } from "../core/vision";
import { isImageType } from "./images";

export interface Rewind {
  /** What the conversation becomes: the items before the message and the history as it was before it was sent. */
  patch: Pick<Conversation, "items" | "history" | "lastRunId" | "lastStatus" | "todo" | "context">;
  /** What the message carried, so it is sent again with it: its images, and the page, file or terminal text. */
  attachments: ContextAttachment[];
  /** The message was sent as plain text: a "/…" that was not a skill. */
  literal: boolean;
}

export type RewindResult = { ok: true; rewind: Rewind } | { ok: false; reason: string };

interface Insertion { msg: number; block: number; text: string }

/**
 * An image storage or a compaction let go of: "[earlier image]" in the image's place, which is always before the text
 * of its message. (The same words as the last block are what the person typed.)
 */
const isPrunedImage = (b: ContentBlock | undefined, last = false): boolean => b?.type === "text" && b.text === PRUNED_IMAGE && !last;
/** Where one of a message's images is, or was. */
const isImageSlot = (b: ContentBlock | undefined): boolean => b?.type === "image" || isPrunedImage(b);

/** Every text the person (or the loop on their behalf) put into the history, in order. Tool results are not text blocks. */
function insertions(history: readonly ModelMessage[]): Insertion[] {
  const out: Insertion[] = [];
  history.forEach((m, i) => {
    if (m.role !== "user") return;
    if (typeof m.content === "string") out.push({ msg: i, block: -1, text: m.content });
    else m.content.forEach((b, j, all) => { if (b.type === "text" && !isPrunedImage(b, j === all.length - 1)) out.push({ msg: i, block: j, text: b.text }); });
  });
  return out;
}

/** `userContent(text, attachments)` is the text itself, or the attached context followed by a blank line and the text. */
const carries = (content: string, text: string) => content === text || content.endsWith(`\n\n${text}`);

const CONTEXT_RE = /<context kind="(page|terminal|file|text|skill|memory|run|doc)" label="([^"]*)"(?: note-id="([^"]*)")?(?: updated-at="(\d+)")?(?: (task|event|app)-id="([^"]*)")?(?: event-day="([^"]*)")?>\n([\s\S]*?)\n<\/context>/g;

/** The page, file, terminal, text and memory context a message was sent with, read back from what the model was given. */
export function contextsOf(content: string, text: string): { attachments: ContextAttachment[]; skill: boolean } {
  const head = content === text ? "" : content.slice(0, content.length - text.length - 2);
  const attachments: ContextAttachment[] = [];
  let skill = false;
  for (const m of head.matchAll(CONTEXT_RE)) {
    if (m[1] === "skill") { skill = true; continue; } // a skill comes back from the "/name" when the message is sent again
    attachments.push({ kind: m[1] as ContextAttachment["kind"], label: m[2]!, text: m[8]!.replace(/<\\\/context>/gi, "</context>"),
      // A note goes back with its id and when it last changed, so a write to it is still guarded.
      ...(m[3] ? { refId: `beside:note:${m[3]}`, untrusted: true as const, ...(m[4] ? { updatedAt: Number(m[4]) } : {}) } : {}),
      ...(m[5] && m[6] ? pickedAgain(m[5], m[6], m[7], m[2] ?? "") : {}) });
  }
  return { attachments, skill };
}

/**
 * Where to cut the chat so the user message `itemId` (and everything after it) is gone, and what it carried. `runs` are
 * the chat's run records (their steering messages and quiet checks decide what the history holds).
 */
export function rewindTo(conv: Conversation, itemId: string, runs: Readonly<Record<string, Run | undefined>>): RewindResult {
  const idx = conv.items.findIndex((i) => i.id === itemId);
  const item = conv.items[idx];
  if (idx < 0 || !item || item.kind !== "user") return { ok: false, reason: "That message is no longer in this chat." };
  // What the history should end with, oldest first: each message from this one on, and the steering sent during its run.
  const expected: { text: string; target: boolean }[] = [];
  let targetKept = false;
  for (let i = idx; i < conv.items.length; i++) {
    const it = conv.items[i]!;
    if (it.kind !== "user") continue;
    const next = conv.items[i + 1];
    const run = next?.kind === "run" ? runs[next.runId] : undefined;
    if (run?.reason === "quiet_check") continue; // a quiet check leaves the history as it was before it
    if (i === idx) targetKept = true;
    expected.push({ text: it.text, target: i === idx });
    for (const seg of run?.segments ?? []) if (seg.type === "steer") expected.push({ text: seg.text, target: false });
  }
  const all = insertions(conv.history);
  if (expected.length > all.length) return { ok: false, reason: "Earlier messages were summarised, so this one can't be sent again from here." };
  const tail = all.slice(all.length - expected.length);
  if (tail.some((t, k) => !carries(t.text, expected[k]!.text))) return { ok: false, reason: "This chat changed in a way that makes this message hard to take back. Send it as a new message instead." };

  let history: ModelMessage[] = conv.history.slice();
  const images = item.attachments?.filter((a) => a.kind === "image") ?? [];
  // One slot per image of the message, in order: the image the model was shown, or nothing where storage let it go.
  let fromHistory: ({ mediaType: string; data: string } | undefined)[] = [];
  let ctx: { attachments: ContextAttachment[]; skill: boolean } = { attachments: [], skill: false };
  const first = tail[0];
  if (first) {
    const m = conv.history[first.msg]!;
    if (first.block < 0 || typeof m.content === "string") history = conv.history.slice(0, first.msg);
    else {
      let start = first.block;
      // The message's own images (or what is left of them) sit right before its text, and go with it.
      if (targetKept) while (start > 0 && first.block - start < images.length && isImageSlot(m.content[start - 1])) start--;
      fromHistory = m.content.slice(start, first.block).map((b) => (b.type === "image" ? b : undefined));
      const kept = m.content.slice(0, start);
      history = [...conv.history.slice(0, first.msg), ...(kept.length ? [{ role: "user" as const, content: kept }] : [])];
    }
    if (targetKept) ctx = contextsOf(first.text, item.text);
  }

  // An image nobody kept (neither the thread's copy nor the model's) cannot be sent again; the rest go as they were.
  const attachments: ContextAttachment[] = images.map((a, n) => {
    const src = isImageType(a.mediaType) && a.data ? { mediaType: a.mediaType, data: a.data } : fromHistory[n];
    return src && isImageType(src.mediaType) ? { kind: "image" as const, label: a.label, text: "", mediaType: src.mediaType, data: src.data, ...(a.from ? { from: a.from } : {}), ...(a.private ? { private: true as const } : {}) } : undefined;
  }).filter((a): a is NonNullable<typeof a> => !!a);
  // The message itself remembers where each piece came from and whether it is private; the text the model saw only names it.
  const places = (item.attachments ?? []).filter((a) => a.from || a.private || a.askedIn);
  for (const a of ctx.attachments) {
    const at = places.findIndex((p) => p.kind === a.kind && p.label.replace(/["<>]/g, "'") === a.label);
    const was = at < 0 ? undefined : places.splice(at, 1)[0];
    attachments.push(was ? { ...a, ...(was.from ? { from: was.from } : {}), ...(was.private ? { private: true as const } : {}), ...(was.askedIn ? { askedIn: was.askedIn } : {}), ...(was.part ? { part: was.part } : {}) } : a);
  }

  const items = conv.items.slice(0, idx);
  const lastRun = [...items].reverse().find((i): i is Extract<ConvItem, { kind: "run" }> => i.kind === "run");
  const run = lastRun ? runs[lastRun.runId] : undefined;
  return {
    ok: true,
    rewind: {
      patch: { items, history, lastRunId: lastRun?.runId, lastStatus: lastRun ? run?.status ?? "done" : undefined, todo: run?.todo, context: undefined },
      attachments,
      literal: item.text.startsWith("/") && !ctx.skill,
    },
  };
}
