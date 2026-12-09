// Copy as call (labs, core setting `labs.copycall`; design hub frontier.html#copy-as-call, LABS-BUILT.md "Copy as call"): an
// opened tool step shows the `mini call` line of the action it called, so the same call can be made from a terminal, with
// Copy. The shell tells the Agent whether the lab is on (`labs.copycall {on}`, ui/shell/src/frame/callAgent.ts); until it
// does, nothing shows.
//
// The line uses the developer CLI's real syntax (`mini call <action> ['<json input>']`) and the action's input schema from
// the catalog: the keys the step sent that the schema declares, and any required key it left out, each as a placeholder
// (`"<title>"`, `<count>`, `"<a|b>"`). Never a value the Agent sent, so a copied line holds no names, paths or secrets. A
// step whose action is no longer in the catalog, a loop tool (ask, delegate, plan, review, hand-off) and a local agent's own
// report show nothing: a line is never made up. Copying runs nothing.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import type { Step } from "../core/types";

/** The command the shell sends (the same name as `COPYCALL_COMMAND` in the shell). */
export const COPYCALL_COMMAND = "labs.copycall";

let on = false;
const subs = new Set<(v: boolean) => void>();

/** Whether the shell said Copy as call is on. */
export const copyCallOn = (): boolean => on;

/** Set the lab's state (the shell's word; tests). */
export function setCopyCall(v: boolean): void {
  if (v === on) return;
  on = v;
  for (const f of subs) f(v);
}

/** Listen for the shell's word on the lab. Returns the unsubscribe. */
export function watchCopyCall(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd.name !== COPYCALL_COMMAND) return;
    const args = cmd.args as { on?: unknown } | undefined;
    setCopyCall(args?.on === true);
  });
}

/** The lab's state in a component, redrawn when the shell changes it. */
export function useCopyCall(): boolean {
  const [v, set] = useState(on);
  useEffect(() => {
    set(on);
    subs.add(set);
    return () => { subs.delete(set); };
  }, []);
  return v;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Quote a word for a POSIX shell only when it needs it (action ids are dotted words and never do). */
export function shellWord(s: string): string {
  return /^[\w.:@/+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** The placeholder for one schema property: strings and choices in quotes, everything else bare, so the type shows. */
export function placeholderFor(key: string, prop: unknown): string {
  const p = isObj(prop) ? prop : {};
  if (Array.isArray(p.enum) && p.enum.length && p.enum.every((e) => ["string", "number", "boolean"].includes(typeof e))) {
    return JSON.stringify(`<${p.enum.map(String).join("|")}>`);
  }
  const t = Array.isArray(p.type) ? p.type.find((x) => x !== "null") : p.type;
  const structured = t === undefined && !!(p.properties || p.items || p.oneOf || p.anyOf || p.allOf);
  if (t === "string" || (t === undefined && !structured)) return JSON.stringify(`<${key}>`);
  return `<${key}>`;
}

/** Is this a step that called an action of the catalog (not a loop tool, a model turn or a local agent's report)? */
function calledAction(step: Step): string | null {
  if (step.kind !== "tool" || step.virtual || step.virtualKind || step.children?.length) return null;
  const a = step.action;
  return typeof a === "string" && a && !a.startsWith("local_agent.") ? a : null;
}

/**
 * The `mini call` line for the action a tool step called, or null when there is none to show. Keys come from what the step
 * sent and the action's schema; every value is a placeholder.
 */
export function stepCallLine(step: Step, actions: readonly Pick<ActionInfo, "id" | "input">[]): string | null {
  const id = calledAction(step);
  if (!id) return null;
  const def = actions.find((a) => a.id === id);
  if (!def) return null;
  const schema = isObj(def.input) ? def.input : {};
  const props = isObj(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === "string") : []);
  const sent = isObj(step.input) ? step.input : {};
  // Schema order, so the same action always reads the same; a key the schema does not declare stays out (it may be a name).
  const keys = Object.keys(props).filter((k) => (k in sent && sent[k] !== undefined) || required.has(k));
  const input = keys.length ? `{${keys.map((k) => `${JSON.stringify(k)}:${placeholderFor(k, props[k])}`).join(",")}}` : "";
  return `mini call ${shellWord(id)}${input ? ` ${shellWord(input)}` : ""}`;
}

/** Copy the line to the clipboard; true when it was copied. */
async function copyLine(line: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(line); return true; } catch { return false; }
}

/**
 * The line under an opened tool step, while the lab is on: "Run it from a terminal", the line, and Copy. Nothing when the lab
 * is off or the step has no line.
 */
export function StepCallLine({ step, actions }: { step: Step; actions: readonly Pick<ActionInfo, "id" | "input">[] | undefined }) {
  const shown = useCopyCall();
  const [said, setSaid] = useState("");
  const line = shown && actions ? stepCallLine(step, actions) : null;
  useEffect(() => { setSaid(""); }, [line]);
  if (!line) return null;
  const id = `step-call-${step.id}`;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of the step, not a form; a fieldset brings a form's box and disabled semantics
    <div class="step-call" role="group" aria-label={`Command line for ${step.title}`} data-testid="step-call">
      <div class="cap">Run it from a terminal</div>
      <div class="step-call-row">
        <code id={id} class="step-call-line">{line}</code>
        <Button size="sm" kind="ghost" icon="copy" label={`Copy the call line for ${step.title}`} describedBy={id}
          onClick={() => void copyLine(line).then((ok) => setSaid(ok ? "Copied the call line." : "Mini could not copy that. Select the line and copy it."))}>
          Copy
        </Button>
      </div>
      <div class="step-call-note">Placeholders only, never what the Agent sent. Copying runs nothing.</div>
      <div class="step-call-note" role="status">{said}</div>
    </div>
  );
}
