// Above the editor's form when it was filled in from what the Agent did (../fromRun.ts): that nothing is saved yet, what the
// recipe will not do, what stays the same at every run, and which steps ask first.
import type { RunNote } from "../fromRun";

const and = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] ?? "");
const steps = (at: readonly number[], many = "Steps", one = "Step") => `${at.length === 1 ? one : many} ${and(at.map(String))}`;

export function RunIntro({ note }: { note: RunNote }) {
  const { asks, left, wrote, dated, confirm } = note;
  return (
    <div class="ri-intro" role="note" aria-label="Filled in from what the Agent did">
      <div>Filled in from what the Agent did. Nothing is saved or run yet: press Save to keep it.</div>
      <div>It does these steps without the Agent, so it gives no answer in words.{left.length > 0 && <> <b>Not in it: {and(left)}.</b></>}</div>
      {asks.length > 0 && <div>Each run asks you for:<ul>{asks.map((a) => <li key={a.label}>{a.label}{a.value && <>, filled in with “{a.value}”</>}</li>)}</ul></div>}
      {wrote.length > 0 && <div>The Agent wrote the words in {steps(wrote, "steps", "step")}. Every run uses the same words.</div>}
      {dated.length > 0 && <div>{steps(dated)} {dated.length === 1 ? "has" : "have"} a fixed date or time. Change it if it should move.</div>}
      {confirm.length > 0 && <div>{steps(confirm)} {confirm.length === 1 ? "sends or deletes something, so it asks" : "send or delete something, so they ask"} you first on every run.</div>}
    </div>
  );
}
