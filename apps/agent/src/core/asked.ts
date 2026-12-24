// Who a run is working for, as an action hears it in `unattended` (loop.ts): true when nobody is in the run, false when it is
// the person's own chat answering what they just asked, and nothing at all in between. An action that must be asked for by
// the person (People's lookup, Articles' two looks) takes the false only, so a kind of run that nobody
// thought of here is refused by it, and so is a call that another app passed on without it. Pure.
import { onlyWhenAsked } from "./one-question";
import type { ActionInfo, Conversation, Run, RunOptions } from "./types";

type Chat = Pick<Conversation, "bot" | "mailOf" | "workOf">;
type Options = Pick<RunOptions, "personAsked" | "cause" | "triggerSource" | "mail" | "work" | "rulesNarrowed" | "roleSpec">;

/**
 * The person's own chat, on its answer to them. That they sent the message has to be said (`personAsked`): only a chat's own
 * session says it (session.ts `Queued.asked`), so a prompt that another app opened the Agent with, ready to send, is not
 * theirs, and neither is a run that a view starts by itself, though its `origin` is "ui" too. Not a bot or a chat
 * of its mail or work, whoever writes in it: what is read stays in that chat, and its next run by itself would have it. Not a
 * sub-agent, a message on a schedule (`cause`), anything a trigger or the night crew (`rulesNarrowed`) started, nor a run that has gone on by itself toward a goal (`driven`).
 */
export function askedByPerson(run: Pick<Run, "origin">, chat: Chat, opts: Options, o: { sub: boolean; driven: boolean }): boolean {
  return opts.personAsked === true && run.origin === "ui" && !o.sub && !o.driven && !chat.bot && !chat.mailOf && !chat.workOf
    && !opts.cause && !opts.triggerSource && !opts.mail && !opts.work && !opts.rulesNarrowed && !opts.roleSpec?.id.startsWith("bot:");
}

/** The words to a call that takes `unattended`, without what the model wrote there: that is never its to say. */
export function sayAttended(input: Record<string, unknown>, run: Pick<Run, "origin">, asked: boolean): Record<string, unknown> {
  const { unattended: _said, ...rest } = input;
  return run.origin === "worker" ? { ...rest, unattended: true } : asked ? { ...rest, unattended: false } : rest;
}

/**
 * What a run is told in place of the actions that are only for the person's question (one-question.ts `onlyWhenAsked`), when it
 * is not one but the person may read its answer: an app sent the words, or Voice, or the menu bar. Then the Agent can say how to
 * ask. `shut`: those actions. A bot, a helper, mail, a task and a schedule are told nothing, since nobody asked them.
 */
export function typeItHere(shut: readonly Pick<ActionInfo, "id" | "appName">[], chat: Chat, opts: Options, sub: boolean): string {
  const apps = [...new Set(shut.filter(onlyWhenAsked).map((a) => a.appName))];
  if (!apps.length || !askedByPerson({ origin: "ui" }, chat, { ...opts, personAsked: true }, { sub, driven: false })) return "";
  return `Mini: what is in ${apps.join(" and ")} can be looked up only when the person types the question in this chat. This message came another way. If it needs that, say so and ask them to type it here.`;
}
