// A list an app or an agent sent for the person to pick from (event `launcher.show`, CONTRACT § 3.17 "A list to pick from"), as a
// step of the launcher. Nothing in it runs until a row is pressed. Copying a text and opening an app do it at once; anything else
// first says in full what it does, every time: the list is never saved, so there is no yes to remember. So does a view opened with
// params: a view may act on them (the Agent sends a prompt it is opened with, the Browser goes to an address), and the title of the
// row need not say so.
import { useEffect, useRef } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import type { LauncherListScreen } from "@mini/types/launcher";
import { readLauncherList, type LauncherShownItem, type LauncherShownList } from "@mini/types/launcherList";
import type { LauncherChange, LauncherOwnCommand, LauncherSettings } from "@mini/types/launcherSettings";
import { protection, showsLock } from "../../state/lock";
import { paletteList } from "../../state/store";
import type { RowAction } from "./Actions";
import { ownId } from "./customize";
import type { Place, PlaceHost } from "./Place";
import { ownSentence, plain, type LaunchData } from "./rows";

export interface ShownDeps {
  host: Pick<PlaceHost, "close" | "copy">;
  settings: LauncherSettings;
  actions: readonly ActionInfo[];
  launch: (data: LaunchData) => void;
  push: (p: Place) => void;
  pop: () => void;
  change: (...c: LauncherChange[]) => Promise<string | null>;
  say: (text: string, icon: "check" | "warn") => void;
}

type Does = LauncherShownItem["command"];
const ICON: Record<Does["do"], string> = { ask: "agent", run: "zap", open: "grid", link: "link", steps: "list", copy: "copy" };
const mainWord = (c: Does): string => (c.do === "steps" ? `Do ${c.steps.length} steps` : { ask: "Ask the agent", run: "Run it", open: "Open it", link: "Open the link", copy: "Copy it" }[c.do]);

/** The list as the screen that is drawn: a row's id is its place in what was sent, and rows of one section stand together. */
export function shownScreen(l: LauncherShownList): LauncherListScreen {
  const sections = new Map<string | undefined, LauncherListScreen["sections"][number]>();
  for (const [i, it] of l.items.entries()) {
    const s = sections.get(it.section) ?? { ...(it.section ? { title: it.section } : {}), items: [] };
    sections.set(it.section, s);
    s.items.push({ id: String(i), title: it.title, icon: it.icon ?? ICON[it.command.do], ...(it.subtitle ? { subtitle: it.subtitle } : {}), ...(it.detail ? { detail: { text: plain(it.detail) } } : {}) });
  }
  return { screen: "list", title: l.title, sections: [...sections.values()] };
}

/** `text` in at most `max` characters, with "…" where it was longer. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const c of text) { if (out.length + c.length > max - 1) break; out += c; }
  return `${out.trimEnd()}…`;
}

/** The place for an event `launcher.show`, or null when it holds no list. `now`: what the launcher can do when a row is pressed. */
export function shownPlace(raw: unknown, now: () => ShownDeps): Extract<Place, { kind: "list" }> | null {
  const list = readLauncherList(raw), by = (raw as { from?: { kind?: unknown; name?: unknown } | null }).from;
  if (!list) return null;
  const from = by && typeof by.name === "string" ? plain(by.name) : null;
  const says = from ? `${by!.kind === "agent" ? "An agent" : "An app"} named “${from}” sent this. ` : "";
  // One press is one step, however fast a second one follows.
  let busy = false;
  const once = (f: () => void) => () => { if (busy) return; busy = true; setTimeout(() => { busy = false; }, 0); f(); };
  const actions = (i: number): RowAction[] => {
    const it = list.items[i];
    if (!it) return [];
    const c = it.command, icon = it.icon ?? ICON[c.do];
    const main = (run: () => void): RowAction => ({ id: "main", title: mainWord(c), icon: ICON[c.do], run: once(run) });
    if (c.do === "copy") return [main(() => { const d = now(); d.host.close(); d.host.copy(c.text); })];
    const go = () => now().launch({ from: "own", own: { id: "shown", title: it.title, icon, ...c } });
    const ask = (more: string, submit: string, done: () => void) => { const d = now(); d.push({ kind: "ask", title: it.title, icon, sentence: `${says}${ownSentence(c, d.actions)}${more}`, submit, done }); };
    const keep = () => ask("\nKeep it in your command bar as a command of your own? Mini will not ask this again.", "Keep it", () => {
      const d = now(), title = cut(it.title, 60);
      const command: LauncherOwnCommand = { id: ownId(title, new Set(d.settings.commands.map((x) => x.id))), title, ...(it.subtitle ? { subtitle: cut(it.subtitle, 120) } : {}), ...(it.icon ? { icon: it.icon } : {}), ...c };
      void d.change({ do: "command", command }).then((no) => { now().pop(); now().say(no ?? `“${title}” is in your command bar now.`, no ? "warn" : "check"); });
    });
    return [
      main(c.do === "open" && !(c.params && Object.keys(c.params).length) ? go : () => ask("", mainWord(c), () => { now().pop(); go(); })),
      { id: "keep", section: "Your command bar", title: "Keep in my command bar", icon: "plus", run: once(keep) },
    ];
  };
  return { kind: "list", title: list.title, from, note: list.note, screen: shownScreen(list), actions };
}

/** Steps into a list as it arrives, over whatever the launcher shows; a newer one takes the place of one still in front. */
export function useShownList(on: boolean, d: ShownDeps, show: (p: Place) => void): void {
  const now = useRef(d);
  now.current = d;
  const sent = on ? paletteList.value : null;
  useEffect(() => {
    if (!sent) return;
    paletteList.value = null;
    const p = showsLock(protection.peek()) ? null : shownPlace(sent, () => now.current);
    if (p) show(p);
  }, [sent]);
}
/** `p` on top of `places`. */
export const overList = (places: readonly Place[], p: Place): Place[] => [...(places.at(-1)?.kind === "list" ? places.slice(0, -1) : places), p];
