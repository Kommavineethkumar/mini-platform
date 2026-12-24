// What a press on a command row does (frame/picker/rows.ts), and what the Actions menu offers for any row. Written against
// `PlaceHost` and a few callbacks, so the palette in the window and the floating one share it, and tests need neither.
import type { ActionInfo } from "@mini/types";
import { launcherActionAllowed } from "@mini/types/launcher";
import type { LauncherChange, LauncherOwnCommand, LauncherSettings } from "@mini/types/launcherSettings";
import { coerceInput, initialValues, schemaToFields, type Field, type FormValues } from "../../state/schema";
import type { PaletteItem } from "../../state/rank";
import { isRisky, riskSentence } from "../palette/barRows";
import { PIN_KEY, isPinnable } from "../palette/pins";
import type { RowAction } from "./Actions";
import { wordActions, type WordMenu } from "../palette/ownWords";
import { commandPlace } from "./customize";
import type { Place, PlaceHost } from "./Place";
import { argumentFields, fillInput, launchOf, ownHasInput, ownSentence, plain, unasked, type LaunchData } from "./rows";

export interface LaunchDeps {
  host: PlaceHost;
  settings: LauncherSettings;
  actions: readonly ActionInfo[];
  /** A command is being looked up: a second press waits for nothing and does nothing. */
  busy: { current: boolean };
  /** The palette is still on screen. */
  live: () => boolean;
  push: (p: Place) => void;
  pop: () => void;
  /** Take the forms off and show this in their place, so Esc goes back to the list. */
  replace: (p: Place) => void;
  ask: (text: string) => void;
  notice: (text: string) => void;
  fail: (e: unknown) => void;
  change: (...c: LauncherChange[]) => Promise<string | null>;
  /** A screen was opened: counted on this device, as a run action is (state/usage.ts). */
  used: (appId: string, action: string) => void;
  /** What a person's own word for a row is set with (palette/ownWords.ts). */
  words: () => WordMenu;
}

const asText = (v: unknown): string | boolean => (typeof v === "boolean" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));
const formOf = (fields: Field[], input: Record<string, unknown> = {}): FormValues => ({ ...initialValues(fields), ...Object.fromEntries(Object.entries(input).map(([k, v]) => [k, asText(v)])) });
const lacks = (fields: readonly Field[], values: FormValues): boolean => fields.some((f) => f.required && (values[f.key] ?? "") === "");

export function launcher(d: LaunchDeps) {
  const { host, push, pop } = d;

  /** Run an app's action from a command: asks first where the action's own row would (SRC-06). */
  const runAction = (a: ActionInfo, input: Record<string, unknown>) => {
    const go = (asked: boolean) => { host.close(); void host.run(a, input, asked); };
    if (!isRisky(a)) { go(false); return; }
    push({ kind: "ask", title: a.title, icon: "zap", appId: a.appId, sentence: `${riskSentence(a)} Run it?`, submit: `Run ${a.title}`, danger: a.sideEffect === "destructive", done: () => go(true) });
  };
  /** The same, with the action's own form first when something it needs is missing. */
  const runOrFill = (a: ActionInfo, title: string, icon: string | undefined, input: Record<string, unknown> | undefined) => {
    const fields = schemaToFields(a.input), values = formOf(fields, input);
    if (lacks(fields, values)) push({ kind: "form", title, icon, appId: a.appId, note: a.description, fields, values, submit: title, done: (given) => runAction(a, { ...unasked(input, fields), ...given }) });
    else runAction(a, input ?? {});
  };

  const launchApp = async ({ command: c, appId, appName }: Extract<LaunchData, { from: "app" }>, rest: string) => {
    const a = c.mode === "open" ? null : await host.action(appId, c.action!);
    if (!d.live()) return;
    if (c.mode !== "open" && (!a || (c.mode === "screen" && !launcherActionAllowed(host.manifest(appId), { do: "screen", title: c.title, action: a.id })))) { d.notice(`${appName} no longer offers that.`); return; }
    const fields = argumentFields(c.arguments ?? [], a ? schemaToFields(a.input) : []);
    const go = (given: Record<string, unknown>) => {
      const input = { ...unasked(c.input, fields), ...given };
      if (c.mode === "open") { host.close(); host.open(appId, c.view!, Object.keys(input).length ? input : undefined); }
      else if (c.mode === "screen") { d.used(appId, a!.id); d.replace({ kind: "screen", title: c.title, icon: c.icon, appId, action: a!.id, input }); }
      else runAction(a!, input);
    };
    if (!c.arguments?.length) { if (c.mode === "run") runOrFill(a!, c.title, c.icon, c.input); else go({}); return; }
    const values: FormValues = Object.fromEntries(fields.map((f) => [f.key, c.input?.[f.key] === undefined ? "" : String(c.input[f.key])]));
    const first = fields[0]!;
    if (rest) values[first.key] = first.type === "enum" ? first.options?.find((o) => o.label.toLowerCase().startsWith(rest.toLowerCase()))?.value ?? "" : rest;
    // Typed after its alias, with nothing else needed: it runs at once.
    if (rest && !lacks(fields, values)) {
      const ready = coerceInput(fields, values);
      if (!Object.keys(ready.errors).length) { go(ready.input); return; }
    }
    push({ kind: "form", title: c.title, icon: c.icon, appId, note: c.subtitle, fields, values, submit: c.title, done: go });
  };

  /** A command of the person's own. One made for them says what it does and asks, the first time (CONTRACT § 3.17). */
  const launchOwn = async (o: LauncherOwnCommand, rest: string): Promise<void> => {
    if (o.madeBy) {
      const { madeBy, ...mine } = o;
      push({ kind: "ask", title: o.title, icon: o.icon, sentence: `${madeBy.kind === "agent" ? "An agent" : "An app"} named “${plain(madeBy.name)}” made this command. ${ownSentence(o, d.actions)} Mini asks this once.`, submit: "Run it",
        done: () => { void d.change({ do: "command", command: mine }).then((no) => { if (!d.live()) return; pop(); if (no) d.notice(no); else void launchOwn(mine, rest); }); } });
      return;
    }
    if (ownHasInput(o) && !rest) {
      push({ kind: "form", title: o.title, icon: o.icon ?? (o.do === "ask" ? "agent" : "link"), note: o.subtitle, fields: [{ key: "input", label: o.do === "ask" ? "What about" : "What for", type: "string", required: true }], values: { input: "" }, submit: o.title, done: ({ input }) => { void launchOwn(o, String(input)); } });
      return;
    }
    const f = fillInput(o, rest);
    if (f.do === "ask") d.ask(f.prompt);
    else if (f.do === "link") { host.close(); host.link(f.url); }
    else if (f.do === "open") {
      const m = host.manifest(f.app) as { views?: { id: string }[] } | undefined;
      const view = f.view ?? m?.views?.[0]?.id;
      if (!m || !view) { d.notice("That app is not in Mini any more."); return; }
      host.close(); host.open(f.app, view, f.params);
    } else {
      const row = d.actions.find((x) => x.id === f.action);
      const gone = "No app in Mini offers that action any more.";
      if (!row) { d.notice(gone); return; }
      await host.action(row.appId, row.id).then((a) => { if (!d.live()) return; if (a) runOrFill(a, f.title, f.icon, f.input); else d.notice(gone); }, d.fail);
    }
  };

  return {
    launch: (data: LaunchData, rest = "") => {
      if (d.busy.current) return;
      d.busy.current = true;
      void (data.from === "own" ? launchOwn(data.own, rest) : launchApp(data, rest)).catch((e) => { if (d.live()) d.fail(e); }).finally(() => { d.busy.current = false; });
    },
    newCommand: () => push(commandPlace(null, d.settings.commands, d.change, pop, d.words().words)),
    /** What the person may set on a row: pin, own word, key, hide; edit and delete for a command of their own. */
    rowActions: (it: PaletteItem, more: { flipPin: () => void; pinned: boolean; hidden: () => void; setKey?: () => void }): RowAction[] => {
      if (!isPinnable(it)) return [];
      const section = "Your launcher", data = launchOf(it);
      const out: RowAction[] = [
        { id: "pin", section, title: more.pinned ? "Unpin from the top" : "Pin to the top", icon: "star", key: PIN_KEY, run: more.flipPin },
        ...wordActions(it.title, { row: it.id }, d.words()),
        ...(more.setKey ? [{ id: "key", section, title: "Set a keyboard shortcut", icon: "keyboard", run: more.setKey }] : []),
      ];
      if (data?.from !== "own") return [...out, { id: "hide", section, title: "Hide from the launcher", icon: "x", run: () => { void d.change({ do: "hide", row: it.id }).then((no) => { if (no) d.notice(no); else more.hidden(); }); } }];
      return [...out,
        { id: "edit", section, title: "Edit this command", icon: "edit", run: () => push(commandPlace(data.own, d.settings.commands, d.change, pop, d.words().words)) },
        { id: "remove", section, title: "Delete this command", icon: "trash", danger: true, run: () => push({ kind: "ask", title: it.title, icon: "trash", danger: true, sentence: `Delete “${it.title}” from your launcher?`, submit: "Delete it", done: () => { void d.change({ do: "remove", id: data.own.id }).then((no) => { pop(); if (no) d.notice(no); }); } }) },
      ];
    },
  };
}
