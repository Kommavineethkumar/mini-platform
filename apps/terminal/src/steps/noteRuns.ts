// Labs, Work through a note's commands: what goes back into the note when the person presses Save. Pure. One line on how it went, and
// one for each step that did not simply pass. Never what a command printed, and values that look like secrets are covered whether or
// not Cover secrets is on: a note is read by others later, and by agents.
import { asSteps } from "../cmdLog";
import { took } from "../cmdStatus";
import { coverText, plainText, secretsIn } from "../commandShare";
import { tally, wasStopped, type Progress } from "./progress";

export const RUNS_HEADING = "Runs";
const SHOWN_MAX = 200;

/** A command as code on one line, with nothing in it that should not be written down. */
function shown(command: string): string {
  const covered = coverText(plainText(command)).text;
  if (!covered.trim()) return "a changed command";
  if (secretsIn(covered, "") > 0) return "a command that may hold a secret, so it is not written here";
  const [first = "", ...more] = covered.trim().split("\n");
  const line = first.length > SHOWN_MAX ? `${first.slice(0, SHOWN_MAX).replace(/[\ud800-\udbff]$/, "")} …` : more.length ? `${first} …` : first;
  return asSteps([line]).replace(/^1\. /, "");
}

export const runTime = (at: number, locale?: string): string => new Date(at).toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** `commands`: what each step was when it ran, its blanks filled in. */
export function runEntry(commands: readonly string[], p: Progress, now: number, locale?: string): string {
  const t = tally(p), done = `${t.done} of ${t.total} ${t.total === 1 ? "step" : "steps"} done`;
  const time = t.took >= 1000 ? `. The commands took ${took(t.took)}` : "";
  const lines = p.steps.flatMap((s, i): string[] => {
    const command = shown(s.ran === undefined ? commands[i] ?? "" : s.ran), n = `Step ${i + 1}`;
    const changed = s.ran === undefined ? "" : ", changed first";
    switch (s.state) {
      case "failed": return [`- ${n} ${wasStopped(s) ? "was stopped" : `failed with exit code ${s.exit}`}${changed}: ${command}`];
      case "skipped": return [`- ${n} was skipped: ${command}`];
      case "running": return [`- ${n} was still running${changed}: ${command}`];
      case "done": return s.ran !== undefined ? [`- ${n} was changed first. This ran: ${command}`] : [];
      default: return [];
    }
  });
  return [`**${runTime(now, locale)}**: ${done}${time}.`, ...lines].join("\n");
}
