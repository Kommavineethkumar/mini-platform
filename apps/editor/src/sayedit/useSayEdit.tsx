// Change code by saying so (Labs, `labsSayEdit`): the Editor's half. App.tsx calls it once and places what it returns: the button for
// the bar over a selection, and the panels, which draw into the text. Off, nothing is loaded, kept or shown.
import { mini } from "@mini/sdk";
import { formatShortcut, isApplePlatform } from "@mini/kit";
import type { ModelHost } from "@mini/kit/src/askModelParts";
import type { JSX, RefObject } from "preact";
import { flushSync } from "preact/compat";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import type { Indents } from "../indent/keep";
import { defaultIndent } from "../indent/detect";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import { autosaveOn } from "../settings";
import type { Engine } from "../names/engine";
import type { Lang } from "../paths";
import type { Desk, FileNow } from "./desk";
import type { Known } from "./context";

type Parts = typeof import("./load");
let loaded: Parts | null = null;
const load = async (): Promise<Parts> => { loaded ??= await import("./load"); return loaded; };

export const SAY_KEY = "Mod+Shift+I";
const ASK_KEY = "mini.editor.ask.v1";
/** What was said yes to is one record for the whole Editor: a yes to one thing keeps the others. */
const host: ModelHost = {
  app: "Editor", catalog: () => mini.model.catalog(), complete: (req, opts) => mini.model.complete(req, opts),
  load: () => mini.kv.get<unknown>(ASK_KEY), save: async (v) => { const was = await mini.kv.get<unknown>(ASK_KEY).catch(() => null); await mini.kv.set(ASK_KEY, { ...(was && typeof was === "object" ? was : {}), ...(v as object) }); },
  openModels: () => { try { mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } } as never); } catch { mini.ui.toast("Open Settings, then Models"); } },
};

interface OpenTab { path: string; name: string; lang: Lang; kind: string; draft?: boolean; mtime: number }
export interface SayDeps {
  view: RefObject<EditorView>;
  active: RefObject<string | null>;
  front: string | null;
  tabs: readonly OpenTab[];
  tabsRef: RefObject<readonly OpenTab[]>;
  /** The file's own text is what shows. */
  editing(): boolean;
  indents(): Indents | undefined;
  names: { on: boolean; engine(): Promise<Engine> };
  files(): Promise<readonly string[]>;
  openFile(path: string): Promise<string>;
  openDraft(d: { text: string; title: string; saveAs: string }): void;
  /** The lists and menus over the text go first. */
  clearWay(): void;
}
export interface SayEdit { on: boolean; open(): void; /** Its key, as this computer writes it. */ key: string; /** A question is open in the file in front. */ up: boolean; panels: JSX.Element | null }

export function useSayEdit(d: SayDeps): SayEdit {
  const on = useLabSwitch("labsSayEdit");
  const now = useRef(d); now.current = d;
  const [parts, setParts] = useState<Parts | null>(loaded), [up, setUp] = useState(false);
  // There before the key is pressed, so that what is typed right after it goes to the field and not into the code.
  const wanted = on && !!d.front;
  useEffect(() => { if (wanted && !parts) void load().then(setParts, () => { /* tried again when it is asked for */ }); }, [wanted, parts]);

  const desk = useMemo<Desk | null>(() => {
    if (!on || !parts) return null;
    const file = (): FileNow | null => { const t = now.current.tabsRef.current?.find((x) => x.path === now.current.active.current); return t?.kind === "text" && now.current.editing() ? { path: t.path, name: t.name, lang: t.lang, draft: !!t.draft } : null; };
    const known = async (names: readonly string[], text: string, at: number, path: string): Promise<Known[]> => {
      const v = now.current.view.current, tree = v ? loadedEditorCore()?.treeOf(v.state) ?? null : null, [e, { signature, MAX_NAMES }, { holdsSecrets }] = await Promise.all([now.current.names.engine(), import("./context"), import("./cover")]);
      const all = await Promise.all(names.slice(0, MAX_NAMES + 4).map(async (name): Promise<Known | null> => {
        const found = new RegExp(String.raw`(?<![\w$])${name.replace(/\$/g, "\\$")}(?![\w$])`).exec(text.slice(at));
        if (!found) return null;
        const a = await e.glance({ path, text, pos: at + found.index, tree }).catch(() => null);
        if (a?.kind !== "at" || holdsSecrets(a.place.path)) return null;
        // A few lines from its own file, never more; one of this file only when it is not among the lines sent anyway.
        if (a.place.path === path && Math.abs(a.place.line - text.slice(0, at).split("\n").length) < 60) return null;
        const code = await e.lookAt(a.place, 12);
        return code && { name, from: a.place.path === path ? "this file" : a.place.path, code: signature(code.text) };
      }));
      return all.filter((k) => k !== null);
    };
    return parts.makeDesk(() => ({
      view: () => now.current.view.current, file,
      indent: (path) => now.current.indents()?.now(path)?.indent ?? defaultIndent(file()?.lang ?? null),
      known: now.current.names.on ? known : null, complete: host.complete,
      files: () => now.current.files(), open: (path) => now.current.openFile(path),
      draft: async (path) => {
        const before = now.current.active.current;
        now.current.openDraft({ text: "", title: path.slice(path.lastIndexOf("/") + 1), saveAs: path });
        const at = now.current.active.current;
        if (!at || at === before) throw new Error("The new file did not open.");
        return at;
      },
      toast: (words) => mini.ui.toast(words), saves: () => autosaveOn(),
    }));
  }, [on, parts]);
  // The Editor itself only needs to know whether there is a question in front.
  useEffect(() => {
    if (!desk) { setUp(false); return; }
    const look = () => setUp(!!desk.front());
    look();
    return desk.subscribe(look);
  }, [desk, d.front]);
  // Turned off, or the Editor closed: what is on its way is dropped, and the text is as it was.
  useEffect(() => (desk ? () => { desk.clear(); desk.close(); } : undefined), [desk]);
  const stamp = d.tabs.map((t) => `${t.path}\0${t.mtime}`).join("\n");
  useEffect(() => { desk?.settle(new Set(now.current.tabs.map((t) => t.path))); }, [desk, d.front, stamp]);

  const wish = useRef(false);
  const open = () => {
    if (!on || !now.current.editing()) return;
    // Drawn at once: the next letter is for the field.
    if (desk) { now.current.clearWay(); flushSync(() => { desk.open(); }); return; }
    // Pressed before it had loaded: it opens as soon as it has.
    wish.current = true;
    void load().then(setParts, () => { wish.current = false; mini.ui.toastError("Could not open this. Try again."); });
  };
  const openNow = useRef(open); openNow.current = open;
  useEffect(() => { if (desk && wish.current) { wish.current = false; openNow.current(); } }, [desk]);
  useEffect(() => {
    if (!on) return;
    const apple = isApplePlatform();
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.altKey || !e.shiftKey || !(apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
      if (e.code !== "KeyI" && (e.code || e.key.toLowerCase() !== "i")) return;
      if (document.querySelector('[aria-modal="true"]') || !now.current.editing()) return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) openNow.current();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on]);

  return { on, open, key: formatShortcut(SAY_KEY), up, panels: desk && parts ? <parts.SayPanels desk={desk} host={host} names={d.names.on} /> : null };
}
