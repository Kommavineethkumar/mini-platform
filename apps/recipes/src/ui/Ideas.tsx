// "Ideas from what you repeat" (Labs, `labsRecipeIdeas`): a quiet fold at the top of the Recipes tab with at most three habits
// the activity log shows (../ideas.ts), each one press from a filled-in editor. The log is read when Recipes opens with the
// lab on, at most once a day, and again after a change of workspace; what is kept is action ids and counts. When there is nothing, nothing shows.
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { type Idea, type IdeaNote, type IdeaRow, type KeptIdeas, LOOK_BACK_MS, OWN_PRESS, dayAndMinute, findIdeas, hasRecipe, ideaForm, ideaWords, placeOf, readKept, toShow, withSkip } from "../ideas";
import type { ActionInfo } from "./api";
import type { RecipeForm } from "./Editor";

/** Where it is kept: Recipes' own storage on this device. */
export const IDEAS_KEY = "recipe-ideas";
const PAGE = 1000;
const PAGES = 3;

const tzAt = (ms: number): number => -new Date(ms).getTimezoneOffset();
const placeNow = (): string => { try { return placeOf(mini.context); } catch { return placeOf(null); } };

/** The rows that can count: the person's own, and the few presses in an app's own view. Newest first, at most a few pages. */
async function readRows(now: number): Promise<IdeaRow[]> {
  const list = async (args: Record<string, unknown>) => (await mini.cap<{ items?: IdeaRow[] }>("activity.read", "list", { since: now - LOOK_BACK_MS, ...args }))?.items ?? [];
  const mine = async () => {
    const rows: IdeaRow[] = [];
    let before: number | undefined;
    for (let i = 0; i < PAGES; i++) {
      const page = await list({ actor: "user", limit: PAGE, ...(before === undefined ? {} : { before }) });
      rows.push(...page);
      before = page[page.length - 1]?.at;
      if (page.length < PAGE || before === undefined) break;
    }
    return rows;
  };
  return (await Promise.all([mine(), ...OWN_PRESS.map((o) => list({ actor: "app", app: o.appId, q: o.action, limit: PAGE }))])).flat();
}

export function Ideas({ recipes, actions, ready, hidden, onMake }: {
  recipes: Recipe[] | null; actions: ActionInfo[]; /** The list of actions was read. */ ready: boolean; hidden: boolean;
  onMake: (form: RecipeForm, note: IdeaNote) => void;
}) {
  const [place, setPlace] = useState(placeNow);
  const [shown, setShown] = useState<Idea[]>([]);
  const [open, setOpen] = useState(false);
  /** Put away since this opened: the row stays, with Undo. */
  const [away, setAway] = useState<ReadonlySet<string>>(() => new Set());
  const loaded = useRef<string | null>(null);
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const root = useRef<HTMLDetailsElement>(null);
  const focus = useRef<string | null>(null);
  const latest = useRef({ recipes, actions });
  latest.current = { recipes, actions };

  /** One change of what is kept at a time, over what is there now (another Recipes view may have changed it). */
  const change = (fn: (k: KeptIdeas) => KeptIdeas) => {
    line.current = line.current.then(async () => { await mini.kv.set(IDEAS_KEY, fn(readKept(await mini.kv.get<unknown>(IDEAS_KEY)))); }).catch(() => undefined);
    return line.current;
  };

  useEffect(() => {
    try { return mini.on("context", () => setPlace(placeNow())); } catch { return undefined; }
  }, []);
  // In another workspace, what was found in the last one goes at once.
  useEffect(() => { if (loaded.current !== null && loaded.current !== place) { loaded.current = null; setShown([]); setAway(new Set()); } }, [place]);

  const can = ready && recipes !== null && actions.length > 0;
  useEffect(() => {
    if (!can || loaded.current === place) return;
    let live = true;
    void (async () => {
      const now = Date.now();
      const today = dayAndMinute(now, tzAt).day;
      let kept = readKept(await mini.kv.get<unknown>(IDEAS_KEY));
      if (kept.day !== today || kept.place !== place) {
        const rows = await readRows(now);
        if (!live) return;
        const ideas = findIdeas(rows, { now, tzAt, place, actions: latest.current.actions });
        kept = { ...kept, day: today, place, ideas };
        void change((k) => ({ ...k, day: today, place, ideas }));
      }
      if (!live) return;
      loaded.current = place;
      setOpen(kept.open);
      setShown(toShow(kept.ideas, { actions: latest.current.actions, skipped: kept.skipped, recipes: latest.current.recipes ?? [] }));
    })().catch(() => undefined); // the log or the storage can't be read: no ideas, and Recipes is as it was
    return () => { live = false; };
  }, [can, place]);

  // The button that was pressed goes away, so the focus goes to the one that takes it back (or the other way round).
  useEffect(() => {
    const id = focus.current;
    if (id === null) return;
    focus.current = null;
    [...(root.current?.querySelectorAll<HTMLElement>("[data-idea]") ?? [])].find((e) => e.dataset.idea === id)?.querySelector<HTMLElement>("button")?.focus();
  }, [away]);

  const rows = useMemo(() => shown.filter((i) => i.actions.every((id) => actions.some((a) => a.id === id)) && !hasRecipe(i, recipes ?? [])), [shown, actions, recipes]);
  if (hidden || !rows.length) return null;

  const putAway = (id: string, skip: boolean) => {
    focus.current = id;
    setAway((c) => { const next = new Set(c); if (skip) next.add(id); else next.delete(id); return next; });
    void change((k) => withSkip(k, id, skip));
  };
  const left = rows.filter((i) => !away.has(i.id)).length;
  return (
    <details ref={root} class="rc-more ri" open={open} data-mini-region="recipe-ideas" data-mini-region-label="Ideas from what you repeat"
      onToggle={(e) => { const now = (e.currentTarget as HTMLDetailsElement).open; if (now === open) return; setOpen(now); void change((k) => ({ ...k, open: now })); }}>
      <summary>Ideas from what you repeat{left > 0 && <span class="rc-sub"> {left}</span>}</summary>
      <ul class="ri-list">
        {rows.map((i) => {
          const { line: said, how } = ideaWords(i, actions);
          return (
            <li key={i.id} class="ri-row" data-idea={i.id}>
              {away.has(i.id) ? (
                <>
                  <div class="ri-what rc-sub">This idea will not be shown again.</div>
                  <Button size="sm" kind="ghost" label={`Undo: ${said}`} onClick={() => putAway(i.id, false)}>Undo</Button>
                </>
              ) : (
                <>
                  <div class="ri-what"><span class="ri-line">{said}</span><span class="rc-sub">{how}</span></div>
                  <div class="ri-acts">
                    <Button size="sm" label={`Make a recipe: ${said}`} onClick={() => { const { form, note } = ideaForm(i, actions); onMake(form, note); }}>Make a recipe</Button>
                    <Button size="sm" kind="ghost" label={`Not this one: ${said}`} onClick={() => putAway(i.id, true)}>Not this one</Button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p class="rc-sub ri-about">Found on this device, from the names of actions you did yourself.</p>
    </details>
  );
}
