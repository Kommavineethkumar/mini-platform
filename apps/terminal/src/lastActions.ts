// What the person's press does with a session's last command: run it again, or ask the Agent about it. App.tsx makes one of these and
// calls it from More, the right-click menu, the shortcuts, the line after a failure and Mini's bar. The rules are in rerun.ts and
// askLast.ts. Nothing here happens without a press, and what goes to the Agent is prefilled there, not sent.
import type { UiHandlerCtx } from "@mini/sdk";
import type { LiveSession } from "./live";
import { rerunPlan } from "./rerun";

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
  send(intent: ReturnType<typeof import("./askLast").askLastIntent>): void;
  toast(text: string): void;
  toastError(text: string): void;
}

/** A call from Mini's bar comes from the person; one from an agent, an app or a run does not. */
export const byPerson = (ctx: Pick<UiHandlerCtx, "actor" | "task"> | undefined): boolean => !ctx?.task && (!ctx?.actor || ctx.actor.kind === "user");

export interface LastActions {
  /** Run the last command again. Null when it runs (or waits at the prompt), else why not. */
  again(id?: string | null): Promise<string | null>;
  /** Labs, Run again when you save: the same run, with nobody pressing now. It moves no focus and shows nothing. Null when it was typed. */
  repeat(id: string, command: string, cwd: string, taken: boolean): string | null;
  /** Ask the Agent about it. False when no command has finished here. */
  ask(id?: string | null): boolean;
}

export function lastActions(d: LastActionsDeps): LastActions {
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
    ask(id = d.activeId()) {
      const s = id ? d.session(id) : undefined, entry = s?.last.entry;
      if (!id || !s || !entry || entry.running) return false;
      const output = s.last.lines(entry), title = d.view(id)?.title ?? "Terminal";
      void import("./askLast").then((m) => d.send(m.askLastIntent({ entry, output, title, session: id })), () => d.toastError("Could not read the last command. Try again."));
      return true;
    },
  };
}
