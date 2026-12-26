// Bring an earlier chat into this one (`@chat`, Controller.attachChat). What rides along is only what the person said and what
// Mini answered in its newest turns, never tool output, thinking or anything a step read. A chat whose runs, or the sub-agent
// runs under them, may not share (walled in a Room, a private tab, Incognito) is not brought at all, and a run that cannot be
// found cannot be checked, so it is refused too. Pure, tested (test/chat-bring.test.ts).
import { cardLine, runMayShare } from "./run-card";
import type { Conversation, ConversationSummary, Run } from "./types";

/** The most turns carried (single messages: what the person said, what Mini answered), newest kept. */
export const BRING_TURNS = 12;
/** How deep the sub-agent runs under a run are checked, and how many in all (the same caps as the sidebar's kin). */
export const BRING_SUB_DEPTH = 2;
export const BRING_SUB_RUNS = 24;

export type BringWhy = "bot" | "mail" | "work" | "open" | "private" | "missing" | "gone" | "empty";

/** Why a chat stays where it is, in plain words. */
export const BRING_WORDS: Record<BringWhy, string> = {
  bot: "A bot's chat can't be brought into another chat.",
  mail: "A mail chat can't be brought into another chat.",
  work: "A task's chat can't be brought into another chat.",
  open: "This chat is already open.",
  private: "That chat was private or kept in a Room, so it stays there.",
  missing: "Part of that chat is no longer saved, so it can't be brought.",
  gone: "That chat is no longer there.",
  empty: "That chat has no words to bring yet.",
};

const LEFT_OUT = "(Part of that chat is left out.)";

type Summary = Pick<ConversationSummary, "id" | "bot" | "mailOf" | "workOf">;

/**
 * The sub-agent runs a run handed work to: the `subRunId` of each delegate step and of each child of a parallel one. Not a step
 * only simulated (it has no run of its own) or a hand-off to another bot (`subBotId`, out of scope). A sub-agent that worked in a
 * worktree of its own is still named: the sidebar leaves it out because its files belong to another checkout, but it runs with
 * the parent's tools and its report reaches the parent's answer, so it must pass the same check. Deduped, in step order.
 */
export function subRunIds(run: Pick<Run, "steps">): string[] {
  const out = new Set<string>();
  for (const step of run.steps ?? []) {
    if (step?.kind !== "tool" || step.virtual !== "delegate" || step.simulated || step.subBotId) continue;
    for (const id of [step.subRunId, ...(step.children ?? []).map((ch) => ch?.subRunId)]) if (id) out.add(id);
  }
  return [...out];
}

/** Why a chat can never be brought by what the list knows of it (a bot, mail or task chat, the chat that is open), if so. */
export function bringRefusal(c: Summary, currentId?: string): BringWhy | undefined {
  if (c.bot) return "bot";
  if (c.mailOf) return "mail";
  if (c.workOf) return "work";
  if (c.id === currentId) return "open";
  return undefined;
}

/**
 * Whether a chat may be offered in the `@` list. Pass the chat's last run when the list has it: a chat whose last run may not
 * share is then left out of the list, title and all. With no run given this cannot know, so it does not refuse: an older
 * walled run still shows the chat, and `bringChat` (which checks every run, and the sub-agents under them) has the last word.
 */
export function bringable(c: Summary & Pick<ConversationSummary, "lastRunId">, currentId?: string, lastRun?: Pick<Run, "context" | "steps" | "private">): boolean {
  return !bringRefusal(c, currentId) && !(lastRun && !runMayShare(lastRun));
}

export interface BroughtTurn { who: "you" | "mini"; text: string }
export type Brought =
  | { ok: true; label: string; text: string; /** The same turns one by one, for an app that draws them. */ turns: BroughtTurn[]; /** The words were cut to fit `max`. */ cut: boolean; /** How long they were before any cut. */ length: number }
  | { ok: false; why: BringWhy; message: string };

const refuse = (why: BringWhy): Brought => ({ ok: false, why, message: BRING_WORDS[why] });

/**
 * Whether anything keeps a chat where it is: what the list knows of it (`bringRefusal`), then every run of the chat and every
 * sub-agent run under them (`runMayShare`). A run that is not there cannot be checked, so it refuses too. `children` holds the
 * sub-agent runs (as `subRunIds` names them). Shared by `bringChat` (the `@chat` chip) and the model's own look at earlier
 * chats (core/recall.ts), so a chat is walled the same way wherever it would be read.
 */
export function shareRefusal(
  conv: Conversation,
  runs: ReadonlyMap<string, Run>,
  opts: { currentId?: string; children?: ReadonlyMap<string, Run> },
): BringWhy | undefined {
  const early = bringRefusal(conv, opts.currentId);
  if (early) return early;

  const own: Run[] = [];
  for (const item of conv.items ?? []) {
    if (item.kind !== "run") continue;
    const r = runs.get(item.runId);
    if (!r) return "missing";
    if (!runMayShare(r)) return "private";
    own.push(r);
  }

  const seen = new Set<string>();
  const check = (parent: Run, depth: number): BringWhy | undefined => {
    const ids = subRunIds(parent);
    if (ids.length && depth > BRING_SUB_DEPTH) return "missing";
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const child = opts.children?.get(id);
      if (!child || seen.size > BRING_SUB_RUNS) return "missing";
      if (!runMayShare(child)) return "private";
      const deeper = check(child, depth + 1);
      if (deeper) return deeper;
    }
    return undefined;
  };
  for (const r of own) {
    const blocked = check(r, 1);
    if (blocked) return blocked;
  }
  return undefined;
}

/**
 * The words of an earlier chat for a chip: 'Earlier chat "<title>" (<date>)', then its newest turns as 'You: …' and 'Mini: …'
 * (a run's text segments, joined as the loop joins them), at most `max` characters, the newest kept. `runs` holds the chat's own
 * runs and `children` the sub-agent runs under them (as `subRunIds` names them). Every run is checked, not only those whose words
 * are carried: one that may not share, or that is not there, anywhere in the chat or under it, keeps the whole chat.
 */
export function bringChat(
  conv: Conversation,
  runs: ReadonlyMap<string, Run>,
  opts: { currentId?: string; max: number; children?: ReadonlyMap<string, Run> },
): Brought {
  const early = shareRefusal(conv, runs, opts);
  if (early) return refuse(early);

  const all: string[] = [];
  const turns: BroughtTurn[] = [];
  // What was said before the chat came to Mini stands first, in the same two voices; the header says where it is from.
  for (const t of conv.brought?.turns ?? []) {
    all.push(t.who === "you" ? `You: ${t.text}` : `Mini: ${t.text}`);
    turns.push({ who: t.who === "you" ? "you" : "mini", text: t.text });
  }
  for (const item of conv.items ?? []) {
    if (item.kind === "user") {
      const said = String(item.text ?? "").trim();
      if (said) { all.push(`You: ${said}`); turns.push({ who: "you", text: said }); }
    } else if (item.kind === "run") {
      const answer = (runs.get(item.runId)?.segments ?? []).flatMap((s) => (s.type === "text" ? [s.text] : [])).join("\n\n").trim();
      if (answer) { all.push(`Mini: ${answer}`); turns.push({ who: "mini", text: answer }); }
    }
  }
  if (!all.length) return refuse("empty");

  const title = cardLine(conv.title, 80);
  const day = Number.isFinite(conv.updatedAt) ? ` (${new Date(conv.updatedAt).toISOString().slice(0, 10)})` : "";
  const header = `Earlier chat${title ? ` "${title}"` : ""}${day}${conv.brought && conv.brought.from !== "Mini" ? `, which began in ${conv.brought.from}` : ""}`;
  const length = header.length + 2 + all.join("\n\n").length;

  const recent = all.slice(-BRING_TURNS);
  // Room for words: what is left of `max` once the header and the line saying something is left out are paid for.
  const room = Math.max(0, opts.max - header.length - LEFT_OUT.length - 4);
  const kept: string[] = [];
  let used = 0;
  let cut = false;
  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i];
    const size = turn.length + (kept.length ? 2 : 0);
    if (used + size <= room) {
      kept.unshift(turn);
      used += size;
      continue;
    }
    cut = true;
    if (!kept.length && room > 1) kept.unshift(`${turn.slice(0, room - 1)}…`);
    break;
  }
  const leftOut = cut || recent.length < all.length;
  const text = `${header}\n${leftOut ? `${LEFT_OUT}\n` : ""}\n${kept.join("\n\n")}`.slice(0, Math.max(0, opts.max));
  return { ok: true, label: title ? cardLine(conv.title, 40) : "Earlier chat", text, turns: kept.length ? turns.slice(-kept.length).map((t, i) => (i ? t : { ...t, text: (kept[0] ?? "").slice(t.who === "you" ? 5 : 6) })) : [], cut, length };
}
