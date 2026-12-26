// "Use last answers" in a recipe's sheet: what the person typed the last time this recipe ran and worked, offered above its
// inputs. Offered and not filled in by itself: an old address would otherwise run unseen. What is kept, and what never is:
// ../lastAnswers.ts.
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { KEY, type Recipe } from "../core";
import { answersLine, answersToKeep, inputsShape, readAnswers } from "../lastAnswers";

/** The workspace open now, to keep answers where their run was. */
export const workspaceNow = (): string | undefined => { try { return mini.context.workspace; } catch { return undefined; } };

/** Remember these answers for the next time. Only for a recipe that is still there as it ran: a run can end after its recipe is gone. */
export async function keepAnswers(recipe: Recipe, given: Record<string, string>, workspace = workspaceNow()): Promise<void> {
  if (!recipe.inputs.length) return;
  const stored = await mini.kv.get<Recipe>(KEY.recipe + recipe.id, workspace);
  if (recipe.builtin ? stored && inputsShape({ ...stored, builtin: true }) !== inputsShape(recipe) : !stored || inputsShape(stored) !== inputsShape(recipe)) return;
  const kept = answersToKeep(recipe, given);
  if (kept) await mini.kv.set(KEY.last + recipe.id, kept, workspace);
  else await mini.kv.delete(KEY.last + recipe.id, workspace);
}

export interface LastAnswersApi {
  /** A run by hand worked with these inputs. */
  ran(recipe: Recipe, given: Record<string, string>, workspace?: string): void;
  row: JSX.Element | null;
}

/** `place` goes up when the workspace or project changes: another workspace has its own answers. */
export function useLastAnswers(recipe: Recipe, values: Record<string, string>, onFill: (v: Record<string, string>) => void, disabled: boolean, place: number): LastAnswersApi {
  const [kept, setKept] = useState<Record<string, string> | null>(null);
  /** The inputs as they were before the last answers went in. */
  const [before, setBefore] = useState<Record<string, string> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const shape = inputsShape(recipe);
  useEffect(() => {
    let live = true;
    setKept(null); setBefore(null);
    if (recipe.inputs.length) mini.kv.get<unknown>(KEY.last + recipe.id).then((raw) => { if (live) setKept(readAnswers(raw, recipe)); }, () => undefined);
    return () => { live = false; };
  }, [recipe.id, shape, place]);

  /** The button pressed goes away with the press: go on in the first input. */
  const toInputs = () => box.current?.parentElement?.querySelector<HTMLElement>(".rc-last ~ * :is(input, select, textarea)")?.focus();
  const fill = (v: Record<string, string>) => { onFill(v); toInputs(); };

  const ran: LastAnswersApi["ran"] = (r, given, workspace) => {
    void keepAnswers(r, given, workspace).catch(() => undefined);
    if (r.id !== recipe.id) return;
    setKept(answersToKeep(r, given)?.values ?? null); setBefore(null);
  };

  const used = before !== null;
  const offered = !used && kept !== null && Object.keys(kept).some((k) => (values[k] ?? "") !== kept[k]);
  const line = kept ? answersLine(recipe, kept) : "";
  const row = used ? (
    <div ref={box} class="rc-last">
      <span class="grow">Filled in from last time.</span>
      <Button key="clear" size="sm" kind="ghost" disabled={disabled} onClick={() => { const v = before; setBefore(null); if (v) fill(v); }}>Clear</Button>
    </div>
  ) : offered ? (
    <div ref={box} class="rc-last">
      <span class="grow" title={line}>Last time: {line}</span>
      <Button key="use" size="sm" disabled={disabled} onClick={() => { setBefore(values); fill({ ...values, ...kept }); }}>Use last answers</Button>
      <Button key="forget" size="sm" kind="ghost" disabled={disabled} title="Forget these answers on this device" onClick={() => { setKept(null); toInputs(); void mini.kv.delete(KEY.last + recipe.id).catch(() => undefined); }}>Forget</Button>
    </div>
  ) : null;
  return { ran, row };
}
