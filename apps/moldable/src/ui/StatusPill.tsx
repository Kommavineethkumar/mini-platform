import { Pill } from "@mini/kit";
import type { ExampleStatus } from "../core/examples";

const LOOK = {
  pass: { kind: "ok", icon: "check", word: "Passed" },
  fail: { kind: "danger", icon: "warn", word: "Failed" },
  running: { kind: "progress", icon: "refresh", word: "Running" },
  idle: { kind: "neutral", icon: "minus", word: "Not run" },
} as const;

/** Icon and word, never colour alone. */
export function StatusPill({ status }: { status: ExampleStatus }) {
  const l = LOOK[status];
  return <Pill kind={l.kind} icon={l.icon}>{l.word}</Pill>;
}
