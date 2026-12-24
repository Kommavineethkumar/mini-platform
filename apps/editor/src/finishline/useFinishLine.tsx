// Suggestions as you write (Labs, `labsFinishLine`): the Editor's half. Off, nothing is loaded or kept. On, the rest of a line shows
// faintly after a pause, from words that are here already; a model is only asked once the person has picked one for it.
import { mini } from "@mini/sdk";
import { modelKey, textModels, type TextModel } from "@mini/kit/src/askModel";
import type { JSX, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import type { Engine } from "../names/engine";
import type { Lang } from "../paths";
import type { Finisher } from "./finisher";
import { type Chosen, dayOf, KEY, readChosen } from "./model";

type Parts = typeof import("./load");
let loaded: Parts | null = null;
export interface FinishDeps {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  front: string | null;
  tabsRef: RefObject<readonly { path: string; name: string; lang: Lang; kind: string }[]>;
  editing(): boolean;
  /** A question about some lines is open (../sayedit). */
  busy: boolean;
  names: { on: boolean; engine(): Promise<Engine> };
}
export interface Finish {
  chosen: Chosen;
  /** How often a model was asked today. */
  asked(): number;
  model: TextModel | null;
  paused: boolean;
  catalog(): Promise<Parameters<typeof textModels>[0]>;
  pick(model: TextModel | null): void;
  again(): void;
  openModels(): void;
}
/** Written down this long after the last question, not with each one. */
const SAVE_MS = 4_000;

export function useFinishLine(d: FinishDeps): JSX.Element | null {
  const on = useLabSwitch("labsFinishLine");
  const now = useRef(d); now.current = d;
  const [parts, setParts] = useState<Parts | null>(loaded), [chosen, setChosen] = useState<Chosen>(() => readChosen(null, dayOf(Date.now())));
  const [model, setModel] = useState<TextModel | null>(null), [paused, setPaused] = useState(false);
  /** As it is this moment: the count goes up without drawing the Editor again. */
  const live = useRef({ chosen, model });
  const saving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), begun = useRef<Engine | null>(null);
  const wanted = on && !!d.front;
  useEffect(() => { if (wanted && !parts) void import("./load").then((m) => { loaded = m; setParts(m); }, () => { /* the next file tries again */ }); }, [wanted, parts]);

  const catalog = () => mini.model.catalog();
  // What was picked, and that model as it is known now. One that is gone is not replaced by another: the words here are used.
  useEffect(() => {
    if (!wanted) return;
    let here = true;
    void mini.kv.get<unknown>(KEY).catch(() => null).then(async (raw) => {
      const c = readChosen(raw, dayOf(Date.now()));
      const m = c.model ? textModels(await catalog().catch(() => ({}))).find((x) => modelKey(x) === c.model) ?? null : null;
      if (!here) return;
      const next = m || !c.model ? c : { ...c, model: null };
      live.current = { chosen: next, model: m }; setChosen(next); setModel(m);
    });
    return () => { here = false; };
  }, [wanted]);
  const save = (c: Chosen, soon = false) => { clearTimeout(saving.current); const go = () => { void mini.kv.set(KEY, c).catch(() => {}); }; if (soon) saving.current = setTimeout(go, SAVE_MS); else go(); };

  const finisher = useMemo<Finisher | null>(() => (on && parts ? parts.makeFinisher(() => ({
    view: () => now.current.view.current,
    file: () => { const t = now.current.tabsRef.current?.find((x) => x.path === now.current.active.current); return t?.kind === "text" && now.current.editing() ? { path: t.path, name: t.name, lang: t.lang } : null; },
    model: () => live.current.model, busy: () => now.current.busy,
    names: async (start) => {
      const { names, active } = now.current;
      if (!names.on) return [];
      const e = await names.engine();
      // Read once for each folder, a little at a time, and never waited for here.
      if (begun.current !== e) { begun.current = e; void e.begin(active.current ?? "").catch(() => {}); }
      if (e.index.now().state !== "ready") return [];
      const out: string[] = [];
      for (const n of e.index.names()) if (n.startsWith(start) && out.push(n) >= 200) break;
      return out;
    },
    complete: (req, opts) => mini.model.complete(req, opts), tabLeaves: (v) => !!loadedEditorCore()?.tabLeaves(v),
    asked: () => { const day = dayOf(Date.now()), c = live.current.chosen, next = { ...c, day, asked: (c.day === day ? c.asked : 0) + 1 }; live.current.chosen = next; save(next, true); },
    paused: setPaused,
  })) : null), [on, parts]);
  useEffect(() => (finisher ? () => finisher.close() : undefined), [finisher]);
  useEffect(() => { const v = now.current.view.current; if (finisher && v && d.front) finisher.into(v); }, [finisher, d.front]);

  if (!on || !parts || !d.front) return null;
  return <parts.FinishItem finish={{
    chosen, model, paused, catalog, asked: () => live.current.chosen.asked,
    pick: (m) => { const next = { ...live.current.chosen, model: m ? modelKey(m) : null }; live.current = { chosen: next, model: m }; setChosen(next); setModel(m); save(next); finisher?.again(); },
    again: () => finisher?.again(),
    openModels: () => { mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } } as never); },
  }} />;
}
