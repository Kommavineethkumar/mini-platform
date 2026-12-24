// The launcher's side of the settings rows: which rows there are for what is typed, and what a press on one does. Written
// against a few callbacks, as `hitMenu` is, so the launcher in the window and the floating one share it.
import { useEffect, useMemo } from "preact/hooks";
import { computed } from "@preact/signals";
import type { PaletteItem } from "../../state/rank";
import { isRuntimeWindow } from "../../state/store";
import type { RowAction } from "../picker/Actions";
import { keyIs } from "../picker/keys";
import { forgetSettingFacts, loadSettingFacts } from "./settingFacts";
import { SETTINGS } from "./settingRows";
import { flips, onOffWord, settingItems, settingOf, settingVerb, typedSetting, type Kept, type SettingData, type SettingOption } from "./settingWords";

/** The key that opens Settings, which on one of these rows opens it at that row. */
export const SETTINGS_KEY = "Mod+,";
const NONE: PaletteItem[] = [];

/** The rows for what is typed. They follow their settings, so a change shows on the row at once. None while Mini is locked. */
export function useSettingRows(o: { query: string; standalone: boolean; locked: boolean; seq: number }): { items: PaletteItem[]; /** The words name a setting and a value. */ typed: boolean } {
  const { query, standalone, locked, seq } = o;
  useEffect(() => { if (locked) forgetSettingFacts(); else void loadSettingFacts(standalone); }, [standalone, locked, seq]);
  const main = !standalone && !isRuntimeWindow;
  const all = useMemo(() => computed(() => settingItems(SETTINGS, { main }, "", 0)), [main]);
  // Only words that name a setting make rows of their own; for any others the list stays the same one.
  const named = useMemo(() => computed(() => {
    const now = Date.now();
    return query.trim() && typedSetting(query, SETTINGS, now) ? settingItems(SETTINGS, { main }, query, now) : null;
  }), [main, query]);
  if (locked) return { items: NONE, typed: false };
  const items = named.value ?? all.value;
  return { items, typed: named.value !== null && items.some((i) => settingOf(i)?.option) };
}

/** Rows the settings rows stand in for. */
const COVERED: ReadonlySet<string> = new Set(SETTINGS.flatMap((e) => e.covers ?? []));
/**
 * `items` without those, unless there are no settings rows (Mini is locked). One the person has made their own (`own`: a pin,
 * an alias, a key just pressed) stays, and does what it always did.
 */
export const uncovered = (items: PaletteItem[], settings: readonly PaletteItem[], own: readonly (string | null)[] = []): PaletteItem[] =>
  (settings.length ? items.filter((i) => !COVERED.has(i.id) || own.includes(i.id)) : items);

export interface SettingMenuDeps {
  /** Show a short list to choose from. */
  menu: (m: { title: string; find: string; actions: RowAction[] }) => void;
  /** Say it to a screen reader. The row itself shows it. */
  say: (text: string) => void;
  /** The keyboard goes back to the field: the launcher stays open. */
  refocus: () => void;
  live: () => boolean;
  /** Open its row in Settings, as a settings row always has. */
  open: (d: SettingData) => void;
}

export function settingMenu(d: SettingMenuDeps) {
  const keep = async (s: SettingData, kept: Kept, said: string) => {
    d.refocus();
    if ((await kept) !== false && d.live()) d.say(`${s.entry.title}: ${said}.`);
  };
  const choose = (s: SettingData, o: SettingOption) => void keep(s, s.entry.set(o.value), o.said ?? o.label);
  const turn = (s: SettingData) => {
    const t = s.entry.toggle;
    if (!t) return;
    const on = !t.on();
    void keep(s, t.turn(on), onOffWord(on, t.shows));
  };
  const list = (s: SettingData) => {
    const now = s.entry.value();
    d.menu({ title: s.entry.title, find: `Choose: ${s.entry.title}`, actions: s.entry.options().map((o) => ({ id: `value-${o.value}`, title: o.label, on: o.value === now, run: () => choose(s, o) })) });
  };
  const inSettings = (s: SettingData): RowAction => ({ id: "in-settings", title: "Open in Settings", icon: "gear", key: SETTINGS_KEY, run: () => d.open(s) });
  return {
    /** Return on the row. False: it is not one of these, or it opens Settings as any settings row does. */
    press: (it: PaletteItem): boolean => {
      const s = settingOf(it);
      if (!s || s.opens) return false;
      if (s.option) choose(s, s.option);
      else if (flips(s)) turn(s);
      else list(s);
      return true;
    },
    verb: (it: PaletteItem | undefined): string | null => { const s = settingOf(it); return s && settingVerb(s); },
    /** The row's own actions, after what Return does. */
    actions: (it: PaletteItem): RowAction[] => {
      const s = settingOf(it);
      if (!s || s.opens) return [];
      const t = s.entry.toggle, now = s.entry.value();
      // An on/off setting with a third value ("Match the system") offers it here; Return flips only the two.
      const others = t && flips(s) ? s.entry.options().filter((o) => o.value !== now && !/^(on|off)\b/i.test(o.label)).map((o): RowAction => ({ id: `value-${o.value}`, title: o.label, icon: "refresh", run: () => choose(s, o) })) : [];
      const more: RowAction[] = s.option ? [{ id: "values", title: "Choose another…", icon: "list", run: () => list(s) }] : [];
      return [...others, ...more, inSettings(s)];
    },
    /** A key pressed on the row. True: it was taken. A held Return flips once. */
    key: (it: PaletteItem | undefined, e: KeyboardEvent): boolean => {
      const s = settingOf(it);
      if (!s) return false;
      if (keyIs(SETTINGS_KEY, e)) { if (!e.repeat) d.open(s); return true; }
      return e.key === "Enter" && e.repeat && !s.opens;
    },
    list: (it: PaletteItem) => { const s = settingOf(it); if (s) list(s); },
    open: (it: PaletteItem) => { const s = settingOf(it); if (s) d.open(s); },
  };
}
export type SettingMenu = ReturnType<typeof settingMenu>;
