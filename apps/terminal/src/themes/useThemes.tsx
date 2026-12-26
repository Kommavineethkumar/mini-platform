// Terminal's themes in the app: which are kept, which is in use, and the windows that change either. The terminals themselves only ask
// the registry; `repaint` has them ask again.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { TermSettings } from "../settings";
import { writeTheme, type ExportKind, type Found } from "./files";
import { changeKept, readKept, THEMES_KEY, type Kept } from "./keep";
import { NAME_MAX, freeName, newId, type Theme } from "./model";
import { type GalleryItem, type Picks, galleryItems, picks, picksToSave, registry, themeName } from "./registry";
import type { Line } from "./sample";
import type { EditStart } from "./ThemeEditor";
import type { GalleryPlace } from "./ThemeGallery";
import { TrialBar } from "./TrialBar";
import "./trial.css";

export type ThemesView = { kind: "gallery" } | { kind: "edit"; start: EditStart } | { kind: "import" };
type Dialogs = typeof import("./ThemesDialogs").ThemesDialogs;

export interface ThemesDeps {
  settings: () => TermSettings;
  repaint: () => void;
  /** The terminal in front, back to typing. */
  focus: () => void;
  /** What the terminal in front shows now, for the pictures. */
  yourLines: () => readonly Line[] | null;
  save: (file: string, text: string) => void;
}
export interface ThemesApp {
  dark: boolean;
  state: "loading" | "ready" | "unavailable";
  own: readonly Theme[];
  /** What was in use when the gallery opened, once that has changed. */
  before: Picks | null;
  gone: { theme: Theme; at: number } | null;
  /** The terminals lighten or darken text that is hard to read (the setting "Minimum text contrast"). */
  lifts: boolean;
  yourLines: ThemesDeps["yourLines"];
  choose(p: Picks): Promise<boolean>;
  goBack(): Promise<boolean>;
  save(t: Theme): Promise<boolean>;
  duplicate(i: GalleryItem): Promise<string | null>;
  addAll(found: readonly Found[]): Promise<string[] | null>;
  remove(id: string): Promise<boolean>;
  undoRemove(): Promise<string | null>;
  reload(): Promise<void>;
  edit(start: EditStart): void;
  import(): void;
  export(i: GalleryItem, kind: ExportKind): void;
  tryOut(id: string, among: readonly string[], mode: "light" | "dark" | null): void;
  close(): void;
}

const same = (a: Picks, b: Picks) => a.light === b.light && a.dark === b.dark;
const words = (e: unknown) => (e instanceof Error && e.message ? e.message : "Mini could not save this. Try again.");

export function useThemes(deps: ThemesDeps): { open: () => void; /** The settings changed, or Mini's light or dark mode did. */ refresh: () => void; ui: ComponentChildren; bar: ComponentChildren } {
  const now = useRef(deps);
  now.current = deps;
  const [, setTick] = useState(0);
  const [state, setState] = useState<ThemesApp["state"]>("loading");
  const [view, setView] = useState<ThemesView | null>(null);
  const [View, setDialogs] = useState<{ it: Dialogs } | null>(null);
  const [place, setPlaceState] = useState<GalleryPlace>({ query: "", tone: "all", sample: "tests", mode: "dark", split: false });
  const [opened, setOpened] = useState<Picks | null>(null);
  const [gone, setGone] = useState<ThemesApp["gone"]>(null);
  const [trial, setTrial] = useState<{ id: string; among: readonly string[]; mode: "light" | "dark" | null } | null>(null);
  const alive = useRef(true);
  const turn = useRef(0);
  const line = useRef<Promise<unknown>>(Promise.resolve());

  const self = useMemo(() => {
    const show = () => { if (!alive.current) return; now.current.repaint(); setTick((n) => n + 1); };
    const take = (k: Kept) => { registry.setOwn(k.own, k.picks); setState("ready"); show(); };
    const reload = async () => {
      const mine = ++turn.current;
      try { const k = readKept(await mini.kv.get<unknown>(THEMES_KEY)); if (alive.current && mine === turn.current) take(k); }
      catch { if (alive.current && mine === turn.current) { setState((s) => (s === "ready" ? s : "unavailable")); } }
    };
    /** One change at a time, each on what is stored when its turn comes. */
    const change = (fn: (k: Kept) => Kept): Promise<boolean> => {
      const go = line.current.then(async () => {
        try { const k = await changeKept(mini.kv, fn); turn.current++; if (alive.current) take(k); return true; }
        catch (e) { if (alive.current) mini.ui.toastError(words(e)); return false; }
      });
      line.current = go;
      return go;
    };
    const choose = async (p: Picks): Promise<boolean> => {
      const was = now.current.settings(), next = picksToSave(p);
      if ((next.own.light || next.own.dark) && !(await change((k) => ({ ...k, picks: { ...k.picks, ...next.own } })))) return false;
      // On screen at once; the host's answer only has to agree.
      registry.setSetting(next.setting);
      show();
      try { await mini.updateSettings({ ...next.setting }); return true; }
      catch { registry.setSetting(was); show(); mini.ui.toastError("Mini could not save the theme. Try again."); return false; }
    };
    const names = () => galleryItems(false, false).map((i) => i.name);
    const add = async (list: readonly { name: string; colors: Theme["colors"] }[]): Promise<string[] | null> => {
      const taken = names();
      const themes = list.map((t) => { const name = freeName(t.name.slice(0, NAME_MAX), taken); taken.push(name); return { id: newId(), name, colors: t.colors }; });
      return (await change((k) => ({ ...k, own: [...k.own, ...themes] }))) ? themes.map((t) => t.id) : null;
    };
    const refresh = () => {
      const was = picks();
      registry.setSetting(now.current.settings());
      if (same(was, picks())) setTick((n) => n + 1); else show(); // another setting: no terminal has to draw itself again
    };
    return { show, refresh, reload, change, choose, add };
  }, []);

  useEffect(() => {
    alive.current = true;
    registry.setSetting(now.current.settings());
    void self.reload();
    const offs = [
      mini.on("context", () => { void self.reload(); }),
      mini.on("storage.changed", (e: unknown) => { if ((e as { key?: unknown } | undefined)?.key === THEMES_KEY) void self.reload(); }),
    ];
    return () => { alive.current = false; registry.try(null); for (const off of offs) (off as (() => void) | undefined)?.(); };
  }, [self]);

  const go = (v: ThemesView) => {
    setView(v);
    if (!View) void import("./ThemesDialogs").then((m) => { if (alive.current) setDialogs({ it: m.ThemesDialogs }); }, () => { setView(null); mini.ui.toastError("Themes could not open. Try again."); });
  };
  const dark = mini.theme === "dark";
  const open = () => {
    const at = picks();
    setOpened(at); setGone(null);
    setPlaceState((p) => ({ ...p, query: "", tone: "all", split: at.light !== at.dark, mode: dark ? "dark" : "light", focus: at[dark ? "dark" : "light"], said: undefined }));
    if (state === "unavailable") void self.reload();
    go({ kind: "gallery" });
  };
  const setTry = (t: typeof trial) => { registry.try(t?.id ?? null); setTrial(t); now.current.repaint(); };
  const app: ThemesApp = {
    dark, state, own: registry.own, gone, lifts: deps.settings().minContrast > 1, yourLines: deps.yourLines,
    before: opened && !same(opened, picks()) ? opened : null,
    choose: self.choose, reload: self.reload,
    goBack: async () => { if (!opened) return false; const ok = await self.choose(opened); if (ok) setPlaceState((p) => ({ ...p, split: opened.light !== opened.dark, focus: opened[dark ? "dark" : "light"], said: undefined })); return ok; },
    save: (t) => self.change((k) => ({ ...k, own: k.own.some((x) => x.id === t.id) ? k.own.map((x) => (x.id === t.id ? t : x)) : [...k.own, t] })),
    duplicate: async (i) => (await self.add([{ name: `${i.name.slice(0, NAME_MAX - 5)} copy`, colors: i.colors }]))?.[0] ?? null,
    addAll: self.add,
    remove: async (id) => {
      const at = registry.own.findIndex((t) => t.id === id), theme = registry.own[at];
      if (!theme || !(await self.change((k) => ({ ...k, own: k.own.filter((t) => t.id !== id) })))) return false;
      // The choice still names it, so Undo brings it back into use too; until then Mini's own colours stand in.
      setGone({ theme, at });
      return true;
    },
    undoRemove: async () => {
      if (!gone || !(await self.change((k) => (k.own.some((t) => t.id === gone.theme.id) ? k : { ...k, own: [...k.own.slice(0, gone.at), gone.theme, ...k.own.slice(gone.at)] })))) return null;
      setGone(null);
      return gone.theme.id;
    },
    edit: (start) => go({ kind: "edit", start }),
    import: () => go({ kind: "import" }),
    export: (i, kind) => { const f = writeTheme(kind, i.name, i.colors); deps.save(f.file, f.text); },
    tryOut: (id, among, mode) => { setView(null); setTry({ id, among, mode }); },
    close: () => { setView(null); requestAnimationFrame(() => now.current.focus()); },
  };
  const setPlace = (p: Partial<GalleryPlace>) => { if ("said" in p && !p.said) setGone(null); setPlaceState((was) => ({ ...was, ...p })); };

  const ui = view && View && !trial ? <View.it app={app} view={view} place={place} setPlace={setPlace} back={() => setView({ kind: "gallery" })} /> : null;
  const bar = trial && (
    <TrialBar id={trial.id} more={trial.among.length > 1}
      onStep={(by) => { const n = trial.among.length, at = trial.among.indexOf(trial.id); setTry({ ...trial, id: trial.among[(at + by + n) % n]! }); }}
      onKeep={() => { const { id, mode } = trial; void self.choose(mode ? { ...picks(), [mode]: id } : { light: id, dark: id }).then((ok) => { registry.try(null); setTrial(null); self.show(); if (ok) mini.ui.toast(`Using “${themeName(id)}”`); }); requestAnimationFrame(() => now.current.focus()); }}
      onBack={() => { const { id } = trial; setTry(null); setPlaceState((p) => ({ ...p, focus: id })); setView({ kind: "gallery" }); }} />
  );
  return { open, refresh: self.refresh, ui, bar };
}
