// Who a run is working for, as an action hears it in `unattended` (loop.ts): true when nobody is in the run, false when it is
// the person's own chat answering what they just asked, and nothing at all in between. An action that must be asked for by
// the person (People's lookup) takes the false only, so a kind of run that nobody thought of here is refused by it, and so is
// a call that another app passed on without it. Pure.
import type { Conversation, Run, RunOptions } from "./types";

type Chat = Pick<Conversation, "bot" | "mailOf" | "workOf">;
type Options = Pick<RunOptions, "cause" | "triggerSource" | "mail" | "work" | "rulesNarrowed" | "roleSpec">;

/**
 * The person's own chat, on its answer to them. Not a bot or a chat of its mail or work, whoever writes in it: what is read
 * stays in that chat, and its next run by itself would have it. Not a sub-agent, a message on a schedule (`cause`), anything a
 * trigger or the night crew (`rulesNarrowed`) started, nor a run that has gone on by itself toward a goal (`driven`).
 */
export function askedByPerson(run: Pick<Run, "origin">, chat: Chat, opts: Options, o: { sub: boolean; driven: boolean }): boolean {
  return run.origin === "ui" && !o.sub && !o.driven && !chat.bot && !chat.mailOf && !chat.workOf
    && !opts.cause && !opts.triggerSource && !opts.mail && !opts.work && !opts.rulesNarrowed && !opts.roleSpec?.id.startsWith("bot:");
}

/** The words to a call that takes `unattended`, without what the model wrote there: that is never its to say. */
export function sayAttended(input: Record<string, unknown>, run: Pick<Run, "origin">, asked: boolean): Record<string, unknown> {
  const { unattended: _said, ...rest } = input;
  return run.origin === "worker" ? { ...rest, unattended: true } : asked ? { ...rest, unattended: false } : rest;
}
