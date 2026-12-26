// What the person's press does with a session's last command: run it again, or ask the Agent about it. App.tsx makes one of these and
// calls it from More, the right-click menu, the shortcuts, the line after a failure and Mini's bar. The rules are in rerun.ts and
// askLast.ts. Nothing here happens without a press, and what goes to the Agent is prefilled there, not sent.
import type { UiHandlerCtx } from "@mini/sdk";
import type { LiveSession } from "./live";
import { rerunPlan } from "./rerun";
import type { SameChat } from "./sameChat";

/** `chat` of `ask.agent` for a chat of its own, instead of the one the Agent shows (CONTRACT § 3.8). */
export const NEW_CHAT = "new";

export interface LastActionsDeps {
  /** The pane with the keyboard. */
  activeId(): string | null;
  session(id: string): LiveSession | undefined;
  /** What the app knows of the session: its title, whether a coding agent runs in it, its folder. */
  view(id: string): { title: string; agent: boolean; cwd: string } | undefined;
  /** The person took the shells back: the banner says why nothing happened. True when they did. */
  held(): boolean;
  /** Chat is showing in the pane: show its terminal. */
  showTerminal(id: string): void;
  /** `replyTo`: only for the app whose chat waits for this command. */
  send(intent: { intent: "ask.agent"; data: { prompt: string; chat?: string; attachments: unknown[] }; replyTo?: string }): void;
  /** The chats that wait for a command. */
  same: SameChat;
  toast(text: string): void;
  toastError(text: string): void;
}

/** A call from Mini's bar comes from the person; one from an agent, an app or a run does not. */
export const byPerson = (ctx: Pick<UiHandlerCtx, "actor" | "task"> | undefined): boolean => !ctx?.task && (!ctx?.actor || ctx.actor.kind === "user");

export interface LastActions {
  /** Run the last command again. Null when it runs (or waits at the prompt), else why not. */
  again(id?: string | null): Promise<string | null>;
  /** Run only the tests of the last command that failed (testTries.ts): on the person's press, by the rules of `again`. Null when it runs. */
  only(id: string, command: string, cwd: string): string | null;
  /** Put a command that follows from the last one at its prompt, never with Enter. Null when it is there. */
  put(id: string, command: string, cwd: string): string | null;
  /** Labs, Run again when you save: the same run, with nobody pressing now. It moves no focus and shows nothing. Null when it was typed. */
  repeat(id: string, command: string, cwd: string, taken: boolean): string | null;
  /** Ask the Agent about it, in the chat that waits for this command when one does. False when no command has finished here. */
  ask(id?: string | null): boolean;
  /** ... in a new chat, whether or not one waits. */
  askNew(id?: string | null): boolean;
}

export function lastActions(d: LastActionsDeps): LastActions {
  const ask = (id: string | null, fresh: boolean): boolean => {
    const s = id ? d.session(id) : undefined, entry = s?.last.entry;
    const live = entry?.running ? s?.errorsNow?.said : undefined; // a server that printed an error can be asked about while it runs
    if (!id || !s || !entry || (entry.running && !live)) return false;
    const output = s.last.lines(entry), title = d.view(id)?.title ?? "Terminal", tell = fresh || live ? null : d.same.tell(id);
    const about = { entry, output, title, session: id, ...(live ? { live } : {}) };
    void Promise.all([import("./askLast"), tell && import("./stillFails")]).then(([m, still]) => {
      if (tell && still) {
        const { intent, data, errors } = still.stillIntent(about, tell);
        d.same.tellSent(id, entry, errors);
        d.send({ intent, data, replyTo: tell.from });
        return;
      }
      const { intent, data } = m.askLastIntent(about);
      // Whether another chat waited for it is over: this goes on in the new one.
      if (!live) d.same.asked(id, entry, output && m.errorKeys(entry, output.lines));
      d.send({ intent, data: fresh ? { ...data, chat: NEW_CHAT } : data });
    }, () => d.toastError("Could not read the last command. Try again."));
    return true;
  };
  return {
    async again(id = d.activeId()) {
      const s = id ? d.session(id) : undefined;
      if (!id || !s) return "No terminal session is open";
      if (!s.ended && d.held()) return "The Terminal can no longer run commands here";
      const plan = rerunPlan(s.last.entry, s.rerunNow(d.view(id)?.agent ?? false), s.cwd || (d.view(id)?.cwd ?? ""));
      if (plan.do === "no") return plan.say;
      d.showTerminal(id);
      if (plan.do === "run") {
        if (s.runAgain(plan.command) && plan.say) d.toast(plan.say);
        s.focus();
        return null;
      }
      // Without bracketed paste a shell runs each line as it arrives, and this must only put them there.
      if (!s.term.modes.bracketedPasteMode) return "This command has several lines, and this shell would run them at once. Press the up arrow in the terminal to bring it back";
      if (await s.pasteText(plan.command)) d.toast("It has several lines, so it is at the prompt. Press Enter to run it");
      s.focus();
      return null;
    },
    only(id, command, cwd) {
      const s = d.session(id), entry = s?.last.entry ?? null;
      if (!s) return "No terminal session is open";
      if (!s.ended && d.held()) return "The Terminal can no longer run commands here";
      const here = s.cwd || (d.view(id)?.cwd ?? "");
      // The files in the command are named from the folder it ran in.
      if (cwd && here && cwd !== here) return "This terminal is in another folder now. Go back there to run only these again";
      const plan = rerunPlan(entry && { ...entry, command }, s.rerunNow(d.view(id)?.agent ?? false), here);
      if (plan.do !== "run") return plan.do === "no" ? plan.say : "These names can't be typed in one line. Use Run again";
      d.showTerminal(id);
      s.runAgain(plan.command);
      s.focus();
      return null;
    },
    put(id, command, cwd) {
      const s = d.session(id), entry = s?.last.entry ?? null;
      if (!s) return "No terminal session is open";
      if (!s.ended && d.held()) return "The Terminal can no longer run commands here";
      const here = s.cwd || (d.view(id)?.cwd ?? "");
      if (cwd && here && cwd !== here) return "This terminal is in another folder now. Go back there first";
      const plan = rerunPlan(entry && { ...entry, command }, s.rerunNow(d.view(id)?.agent ?? false), here);
      if (plan.do === "no") return plan.say;
      d.showTerminal(id);
      if (s.typedNow !== command && !s.seamPaste(command)) return "The command could not be put at the prompt";
      s.focus();
      return null;
    },
    repeat(id, command, cwd, taken) {
      const s = d.session(id), entry = s?.last.entry ?? null;
      if (!s || s.ended) return "The terminal session has ended";
      if (taken) return "The Terminal can no longer run commands here";
      if (entry?.command !== command) return "Another command ran in its terminal";
      if (s.cwd !== cwd) return "Its terminal is in another folder now";
      const plan = rerunPlan(entry, s.rerunNow(d.view(id)?.agent ?? false), s.cwd);
      if (plan.do === "no") return plan.say;
      return plan.do === "run" && s.runAgain(plan.command) ? null : "The terminal is not ready for it";
    },
    ask: (id = d.activeId()) => ask(id, false),
    askNew: (id = d.activeId()) => ask(id, true),
  };
}
