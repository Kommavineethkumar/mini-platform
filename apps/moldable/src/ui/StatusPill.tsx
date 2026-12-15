import { Icon } from "@mini/kit";
import type { ExampleStatus } from "../core/examples";
import "./status.css";

const LOOK = {
  pass: { icon: "check", word: "Passed" },
  fail: { icon: "warn", word: "Failed" },
  running: { icon: "refresh", word: "Running" },
  idle: { icon: "minus", word: "Not run" },
} as const;

/** The plain word for an example's status ("Not run", not "idle"). */
export const statusWord = (s: ExampleStatus): string => LOOK[s].word;

/** Icon and word, never colour alone; only a failure is coloured. */
export function StatusPill({ status }: { status: ExampleStatus }) {
  const l = LOOK[status];
  return <span class="mo-status" data-status={status}><Icon name={l.icon} size={12} /> {l.word}</span>;
}
