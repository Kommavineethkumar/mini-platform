// What a step finds, under it in the editor, as steps are added: the same preview as in a recipe's sheet (../practice.ts), so a
// step is only really called when it is one of Mini's own that was checked to read and change nothing, and the host's own
// questions and rules apply to it. Every other step shows what it would write.
//
// It starts when the person adds a step here, never by opening a recipe to look at it (then it waits for "Show what it finds").
// The same step with the same input is read once while the editor is open: typing in a note's text reads nothing again.
import { Button, Icon, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Recipe, type RecipeStep, deviceTzOffset } from "../core";
import { type ListedAction, type PracticeStep, listedOf, practiceRight, practise } from "../practice";
import { whatFound } from "../previewWords";
import { pathsIn } from "../stepWords";
import { afterError } from "../stepFail";
import { explain } from "./api";
import { Found, Would } from "./Practice";

const WAIT_MS = 350;

/** The steps before the first that needs an answer given only at a run: that one can't be shown here, nor what follows it. */
export function shownSteps(recipe: Pick<Recipe, "steps" | "inputs">): RecipeStep[] {
  const blank = new Set(recipe.inputs.filter((i) => !i.default).map((i) => i.name));
  const at = recipe.steps.findIndex((s) => pathsIn([s.input, s.each, s.when?.value]).some((p) => blank.has(p.replace(/^inputs\./, "").split(".")[0] ?? "")));
  return at < 0 ? recipe.steps : recipe.steps.slice(0, at);
}

export interface Finds { steps: PracticeStep[]; on: boolean; busy: boolean; start: () => void }

/** `recipe`: as it is now, or null while a step's text can't be read. */
export function useFinds(recipe: Recipe | null, actions: readonly ListedAction[], allowed: boolean, begin: boolean): Finds {
  const [asked, setAsked] = useState(false);
  const [steps, setSteps] = useState<PracticeStep[]>([]);
  const [busy, setBusy] = useState(false);
  const kept = useRef(new Map<string, Promise<unknown>>());
  // One moment for as long as the editor is open, so "a week ago" does not make every look a new one.
  const [now] = useState(() => Date.now());
  const on = allowed && (begin || asked);
  const seen = JSON.stringify(recipe && [recipe.mode, recipe.actions, recipe.inputs, shownSteps(recipe).map(({ label: _l, ...s }) => s)]);
  useEffect(() => {
    if (!on || !recipe?.steps.length || !actions.length) { setSteps([]); return; }
    const c = new AbortController();
    setBusy(true);
    const timer = setTimeout(() => {
      const values = Object.fromEntries(recipe.inputs.map((i) => [i.name, i.default ?? ""]));
      practise({ ...recipe, prompt: "", steps: shownSteps(recipe) }, values, {
        now, tz: deviceTzOffset(), signal: c.signal, explain, failRules: (f, e) => afterError(f, e, true), list: async () => actions,
        call: (action, input) => {
          const key = JSON.stringify([action, input]);
          const had = kept.current.get(key);
          if (had) return had;
          const answer = mini.call(action, input);
          answer.catch(() => undefined);
          kept.current.set(key, answer);
          return answer;
        },
      }).then((r) => { if (!c.signal.aborted) { setSteps(r.steps); setBusy(false); } }, () => { if (!c.signal.aborted) { setSteps([]); setBusy(false); } });
    }, WAIT_MS);
    return () => { clearTimeout(timer); c.abort(); setBusy(false); };
  }, [on, seen, actions]);
  return { steps, on, busy, start: () => { kept.current.clear(); setAsked(true); } };
}

/** Is there a step here that can be read before the recipe runs? */
export const canShow = (steps: readonly { action: string }[], actions: readonly ListedAction[]): boolean => {
  const list = listedOf(actions);
  return steps.some((s) => { const l = list.get(s.action); return !!l && practiceRight(s.action, l) === "read"; });
};

/** Text was made, and there is nothing in it. */
const nothing = (v: unknown): boolean => typeof v === "object" && v !== null && ((v as { text?: unknown }).text === "" || (v as { count?: unknown }).count === 0);
const many = (v: unknown): number | undefined => (Array.isArray(v) ? v.length : undefined);

export function StepFinds({ n, at, finds, needsAnswer }: { n: number; at: number; finds: Finds; /** It uses an answer that is only given at a run. */ needsAnswer: boolean }) {
  if (!finds.on) return null;
  const s = finds.steps[at];
  if (!s) return needsAnswer ? <div class="rc-sub">What it does shows once you run it, with your answers.</div> : finds.busy ? <div class="rc-finds-h"><Spinner size={12} /> Looking…</div> : null;
  if (s.fate === "read") {
    const f = whatFound(s.output, s.input), count = nothing(s.output) ? 0 : many(f.list);
    return (
      <div class="rc-finds" aria-busy={finds.busy || undefined}>
        <div class="rc-finds-h"><Icon name="eye" size={12} />{count === 0 ? "It finds nothing now" : count ? `It finds ${count.toLocaleString("en-US")} now` : "What it gives now"}</div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long one scrolls, and has to with the keyboard too */}
        {count !== 0 && <section class="rc-finds-b" tabIndex={0} aria-label={`What step ${n} finds`}><Found output={s.output} asked={s.input} plain /></section>}
      </div>
    );
  }
  if (s.fate === "held" || s.fate === "asks") {
    if (!s.input || typeof s.input !== "object" || !Object.keys(s.input).length) return null;
    return (
      <div class="rc-finds" aria-busy={finds.busy || undefined}>
        <div class="rc-finds-h"><Icon name="edit" size={12} />How it would look. Nothing is changed yet.</div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: as above */}
        <section class="rc-finds-b" tabIndex={0} aria-label={`What step ${n} would do`}><Would input={s.input} /></section>
      </div>
    );
  }
  if (s.fate === "failed" || (s.fate === "skipped" && s.quiet)) return <div class="rc-finds-h"><Icon name={s.fate === "failed" ? "warn" : "minus"} size={12} />{s.fate === "failed" ? s.why.replace(/^.*?: /, "It could not be read: ") : "There is nothing for it to do now."}</div>;
  return null;
}

/** The same on a step's folded line. */
export function foundWords(finds: Finds, at: number): string | undefined {
  const s = finds.on ? finds.steps[at] : undefined;
  if (s?.fate !== "read") return undefined;
  const count = nothing(s.output) ? 0 : many(whatFound(s.output, s.input).list);
  return count === undefined ? undefined : count ? `Finds ${count.toLocaleString("en-US")} now` : "Finds nothing now";
}

/** For a recipe opened to change: reading starts only when asked for. */
export function ShowFinds({ finds }: { finds: Finds }) {
  return finds.on ? null : <Button size="sm" kind="ghost" icon="eye" title="Reads what the steps read now. It changes nothing" onClick={finds.start}>Show what they find</Button>;
}
