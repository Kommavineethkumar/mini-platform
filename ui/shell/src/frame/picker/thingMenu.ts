// What a press on one of an app's things does in the launcher's list (appThings.ts), what its Actions menu offers, and the same for
// a row that takes what was typed (typedRows.ts). Written against a few callbacks, as `launcher` is (launch.ts).
import type { LauncherChange } from "@mini/types/launcherSettings";
import type { PaletteItem } from "../../state/rank";
import type { RowAction } from "./Actions";
import type { Place, PlaceHost } from "./Place";
import { thingOf, thingsRow, type AppSearch } from "./appThings";
import { keyIs } from "./keys";
import type { LaunchData } from "./rows";
import { screenActions } from "./screenActions";
import { typedOf } from "./typedRows";

export interface ThingDeps {
  host: PlaceHost;
  push: (p: Place) => void;
  pop: () => void;
  live: () => boolean;
  notice: (text: string) => void;
  /** Something was changed, with the way back, which answers whether it worked, after saying why not. */
  done: (text: string, undo: () => Promise<boolean>) => void;
  change: (...c: LauncherChange[]) => Promise<string | null>;
  /** The row of an app's things as it comes: neither hidden nor chosen. */
  forget: (row: string) => Promise<string | null>;
  /** The person had chosen that this app always looks. */
  chosen: (row: string) => boolean;
  /** Ask the apps again for the words as they are. */
  again: () => void;
  launch: (d: LaunchData, text: string) => void;
  used: (appId: string, action: string) => void;
  pressing: { current: Set<string> };
}

export function thingMenu(d: ThingDeps) {
  const actsOf = (appId: string) => screenActions({ appId, host: d.host, push: d.push, pop: d.pop, live: d.live, fail: d.notice, refresh: d.again, back: d.again, pressing: d.pressing });
  const set = (s: AppSearch, change: "hide" | "show", said: string) => {
    const row = thingsRow(s.appId), was = d.chosen(row);
    const tell = (no: string | null): boolean => { if (no) d.notice(no); return !no; };
    void d.change({ do: change, row }).then((no) => (no ? d.notice(no) : d.done(said, () => (was ? d.change({ do: "show", row }) : d.forget(row)).then(tell))));
  };
  const look = (s: AppSearch, text: string) => { d.used(s.appId, s.action); d.push({ kind: "screen", title: s.label, appId: s.appId, action: s.action, input: {}, query: text }); };
  const open = (s: AppSearch) => { d.host.close(); d.host.open(s.appId, s.view!); };
  return {
    /** Return on `it`; false when it is another kind of row. */
    press: (it: PaletteItem): boolean => {
      const thing = thingOf(it), typed = typedOf(it);
      if (thing) { const first = thing.item.actions?.[0]; if (first) void actsOf(thing.search.appId).press(first, thing.item.title); else open(thing.search); return true; }
      if (!typed) return false;
      if ("look" in typed) look(typed.look, typed.text); else d.launch(typed.launch, typed.text);
      return true;
    },
    /** Its whole Actions menu, or null for a row that has the usual one. */
    actions: (it: PaletteItem): RowAction[] | null => {
      const thing = thingOf(it), typed = typedOf(it), section = "Your command bar";
      if (thing) {
        const s = thing.search, own = actsOf(s.appId).rows(thing.item.actions ?? [], thing.item.title);
        return [...(own.length ? own : [{ id: "main", title: `Open ${s.appName}`, icon: "grid", run: () => open(s) }]),
          { id: "hide", section, title: `Don't show things from ${s.label} here`, icon: "x", run: () => set(s, "hide", `Things from ${s.label} no longer show here.`) }];
      }
      if (!typed || !("look" in typed)) return null;
      const s = typed.look;
      return [
        { id: "main", title: `Look in ${s.label}`, icon: "search", run: () => look(s, typed.text) },
        { id: "always", section, title: `Always look in ${s.label} as I type`, icon: "eye", run: () => set(s, "show", `${s.appName} now gets what you type here.`) },
        { id: "hide", section, title: `Don't offer ${s.label} here`, icon: "x", run: () => set(s, "hide", `${s.label} is no longer offered here.`) },
      ];
    },
    /** The action of a thing whose key this is. */
    byKey: (it: PaletteItem | undefined, e: KeyboardEvent): RowAction | undefined => {
      const thing = thingOf(it);
      return thing ? actsOf(thing.search.appId).rows(thing.item.actions ?? [], thing.item.title).find((a) => a.key && keyIs(a.key, e)) : undefined;
    },
    /** What Return does on `it`, for the foot of the list. */
    verb: (it: PaletteItem | undefined): string | null => {
      const thing = thingOf(it), typed = typedOf(it);
      if (thing) return thing.item.actions?.[0]?.title ?? "open";
      return typed && ("look" in typed || (typed.launch.from === "app" && typed.launch.command.mode === "screen")) ? "look there" : null;
    },
  };
}
