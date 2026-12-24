// "Preview" before a recipe runs once for each of several things: the preview of one run (../practice.ts) for each ticked thing,
// one after another, and a line under its name with what a run would do. It only reads, as that preview does. Stop ends it.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Recipe, deviceTzOffset } from "../core";
import { type PracticeStep, practise } from "../practice";
import { previewLine } from "../previewWords";
import type { ListItem } from "../runList";
import { afterError } from "../stepFail";
import { type ActionInfo, api, explain } from "./api";
import { findOther } from "./useInnerRuns";
import { useLab } from "./useLab";

const NOTHING_YET = / ?Nothing has changed yet\.$/;

export interface ListPreview {
  on: boolean; running: boolean;
  /** What a run would do for one of them, by its value. */
  says: (value: string) => string | undefined;
  /** The whole of it in a line, or how far it is. */
  line: string;
  error: string | null;
  start: (items: () => ListItem[]) => void; stop: () => void; clear: () => void;
}

export function useListPreview(recipe: Recipe): ListPreview {
  const on = useLab("labsPractice"), failRules = useLab("labsStepRetry");
  const [state, setState] = useState<{ lines: ReadonlyMap<string, string>; line: string; error: string | null } | null>(null);
  const [running, setRunning] = useState(false);
  const going = useRef<AbortController | null>(null);
  const clear = () => { going.current?.abort(); going.current = null; setRunning(false); setState(null); };
  useEffect(() => () => { going.current?.abort(); going.current = null; }, []);
  // Another workspace: what was read here is not what a run there would see.
  const there = state !== null;
  useEffect(() => { if (!there) return; try { return mini.on("context", clear); } catch { return; /* not hosted */ } }, [there]);

  const go = async (items: ListItem[], c: AbortController) => {
    const mine = () => going.current === c, lines = new Map<string, string>(), would: PracticeStep[] = [];
    const actions: ActionInfo[] = await api.actions(), other = findOther();
    let stops = 0;
    for (const [i, item] of items.entries()) {
      if (!mine() || c.signal.aborted) break;
      setState({ lines: new Map(lines), line: `Looking at ${i + 1} of ${items.length}…`, error: null });
      const got = await practise(recipe, item.inputs, {
        now: Date.now(), tz: deviceTzOffset(), signal: c.signal, explain, failRules: (onFail, e) => afterError(onFail, e, failRules),
        list: async () => actions, call: (action, input, signal) => mini.call(action, input, { signal }), recipe: other,
      });
      if (got.stopped) break;
      lines.set(item.value, previewLine(got.steps, got.agent, false, actions).replace(NOTHING_YET, ""));
      if (got.steps.some((s) => (s.fate === "missing" || s.fate === "failed") && !s.carried)) stops++;
      else would.push(...got.steps.filter((s) => s.fate === "held"));
    }
    if (!mine()) return;
    const seen = lines.size, all = would.length ? previewLine(would, null, false, actions) : "Nothing has changed yet.";
    setState({ lines, error: null, line: [seen < items.length ? `You stopped the preview after ${seen} of ${items.length}.` : "", stops ? `${stops} would stop partway.` : "", all].filter(Boolean).join(" ") });
  };
  return {
    on, running, clear, says: (v) => state?.lines.get(v), line: state?.line ?? "", error: state?.error ?? null,
    start(items) {
      if (!on || going.current) return;
      const c = new AbortController(), fail = (error: string) => setState({ lines: new Map(), line: "", error });
      let all: ListItem[];
      try { all = items(); } catch (e) { fail((e as Error).message); return; }
      going.current = c; setRunning(true);
      go(all, c).catch(() => { if (going.current === c) fail("Couldn’t check what this recipe’s steps do, so none of them ran. Try again."); })
        .finally(() => { if (going.current === c) { going.current = null; setRunning(false); } });
    },
    stop: () => going.current?.abort(),
  };
}
