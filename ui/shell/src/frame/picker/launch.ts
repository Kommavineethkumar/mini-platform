// What a press on a command row does (frame/picker/rows.ts), and what the Actions menu offers for any row. Written against
// `PlaceHost` and a few callbacks, so the palette in the window and the floating one share it, and tests need neither.
import type { ActionInfo } from "@mini/types";
import { launcherActionAllowed } from "@mini/types/launcher";
import type { LauncherChange, LauncherOwnCommand, LauncherSettings, LauncherStep } from "@mini/types/launcherSettings";
import { dateOrder } from "@mini/kit/src/quickAdd";
import { coerceInput, initialValues, schemaToFields, type Field, type FormValues } from "../../state/schema";
import type { PaletteItem } from "../../state/rank";
import { isRisky, riskSentence } from "../palette/barRows";
import { PIN_KEY, isPinnable } from "../palette/pins";
import type { RowAction } from "./Actions";
import { wordActions, type WordMenu } from "../palette/ownWords";
import type { Place, PlaceHost } from "./Place";
import { argumentFields, fillInput, launchOf, ownHasInput, ownSentence, plain, unasked, type LaunchData } from "./rows";
import { askFields, asksLine, fillOwn, readAnswers, splitAnswers, typedInput, understood } from "./ownFill";
import type { ReadyStep, StepJob, StepLabel } from "./steps";

export interface LaunchDeps {
  host: PlaceHost;
  settings: LauncherSettings;
  actions: readonly ActionInfo[];
  /** A command is being looked up: a second press waits for nothing and does nothing. */
  busy: { current: boolean };
  /** Open the page that changes the command with this id. */
  edit: (id: string) => void;
  /** "Add a loan" of an app made in Builder, where the workspace keeps the list: Mini's own form writes it there. False where the app's own form does. */
  add?: (appId: string, table: string, name: string) => Promise<boolean>;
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
  /** Do these in order (picker/stepsRun.ts), shown step by step here or with the launcher closed. `again`: ask and do it once more. Answers why it cannot, and then nothing was done. */
  steps: (job: StepJob, show: { icon: string; labels: StepLabel[]; again: () => void }) => string | null;
  /** A screen was opened: counted on this device, as a run action is (state/usage.ts). */
  used: (appId: string, action: string) => void;
  /** Where the records an app's "Add" command adds to are shared with the workspace (state/appRecords.ts `sharedToAdd`). */
  shared?: (appId: string, stem: string) => Promise<{ many: string; may: boolean } | null>;
  /** What a person's own word for a row is set with (palette/ownWords.ts). */
  words: () => WordMenu;
}

const asText = (v: unknown): string | boolean => (typeof v === "boolean" ? v : typeof v === "object" ? JSON.stringify(v) : String(v));
const formOf = (fields: Field[], input: Record<string, unknown> = {}): FormValues => ({ ...initialValues(fields), ...Object.fromEntries(Object.entries(input).map(([k, v]) => [k, asText(v)])) });
const lacks = (fields: readonly Field[], values: FormValues): boolean => fields.some((f) => f.required && (values[f.key] ?? "") === "");

const NO_APP = "That app is not in Mini any more.", NO_ACTION = "No app in Mini offers that action any more.";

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
    if (lacks(fields, values)) push({ kind: "form", title, icon, appId: a.appId, note: a.description, fields, values, submit: title, done: (given) => { runAction(a, { ...unasked(input, fields), ...given }); } });
    else runAction(a, typedInput(a.input, input ?? {}));
  };

  const launchApp = async ({ command: c, appId, appName }: Extract<LaunchData, { from: "app" }>, rest: string) => {
    const table = c.mode === "run" ? /^add-(.+)$/.exec(c.id)?.[1] : undefined;
    if (table && await d.add?.(appId, table, rest)) return;
    if (!d.live()) return;
    const a = c.mode === "open" ? null : await host.action(appId, c.action!);
    if (!d.live()) return;
    if (c.mode !== "open" && (!a || (c.mode === "screen" && !launcherActionAllowed(host.manifest(appId), { do: "screen", title: c.title, action: a.id })))) { d.notice(`${appName} no longer offers that.`); return; }
    // Once an app's records are shared, its "Add" is refused where it is done: the one for everyone does it, after a form that says who sees it.
    const stem = c.mode === "run" ? /^(.+)\.add\.v1$/.exec(a!.id)?.[1] : undefined, forAll = stem && d.actions.some((x) => x.appId === appId && x.id === `${stem}.change-shared.v1`) ? `${stem}.change-shared.v1` : "";
    const team = forAll ? await d.shared?.(appId, stem!) : null, all = team ? await host.action(appId, forAll) : null;
    if (!d.live()) return;
    if (team && all) {
      if (!team.may) { d.notice(`You can look at the ${team.many} of ${appName}, not add to them.`); return; }
      const has = schemaToFields(a!.input), fields = c.arguments?.length ? argumentFields(c.arguments, has) : has, values = formOf(fields, c.input);
      if (rest && c.arguments?.length) values[fields[0].key] = rest;
      push({ kind: "form", title: c.title, icon: c.icon, appId, note: `Everyone who can see the ${team.many} of ${appName} will see it.`, fields, values, submit: c.title, done: (given) => { host.close(); void host.run(all, { ...unasked(c.input, fields), ...given }, true); } });
      return;
    }
    const fields = argumentFields(c.arguments ?? [], a ? schemaToFields(a.input) : []);
    const go = (given: Record<string, unknown>) => {
      const input = { ...unasked(c.input, fields), ...given };
      if (c.mode === "open") { host.close(); host.open(appId, c.view!, Object.keys(input).length ? input : undefined); }
      else if (c.mode === "screen") { d.used(appId, a!.id); d.replace({ kind: "screen", title: c.title, icon: c.icon, appId, action: a!.id, input, ...(rest && !c.arguments?.length ? { query: rest } : {}) }); }
      else runAction(a!, input);
    };
    if (!c.arguments?.length) { if (c.mode === "run") runOrFill(a!, c.title, c.icon, c.input); else go({}); return; }
    const values: FormValues = Object.fromEntries(fields.map((f) => [f.key, c.input?.[f.key] === undefined ? "" : String(c.input[f.key])]));
    const first = fields[0];
    if (rest) values[first.key] = first.type === "enum" ? first.options?.find((o) => o.label.toLowerCase().startsWith(rest.toLowerCase()))?.value ?? "" : rest;
    // Typed after its alias, with nothing else needed: it runs at once.
    if (rest && !lacks(fields, values)) {
      const ready = coerceInput(fields, values);
      if (!Object.keys(ready.errors).length) { go(ready.input); return; }
    }
    push({ kind: "form", title: c.title, icon: c.icon, appId, note: c.subtitle, fields, values, submit: c.title, done: (given) => { go(given); } });
  };

  /** A command of the person's own. One made for them says what it does and asks, the first time (CONTRACT § 3.17). */
  const launchOwn = async (o: LauncherOwnCommand, rest: string): Promise<void> => {
    if (o.madeBy) {
      const { madeBy, ...mine } = o;
      push({ kind: "ask", title: o.title, icon: o.icon, sentence: `${madeBy.kind === "agent" ? "An agent" : "An app"} named “${plain(madeBy.name)}” made this command. ${o.asks ? `${plain(asksLine(o.asks))} first. ` : ""}${ownSentence(o, d.actions)}${o.do === "steps" ? "\n" : " "}Mini asks this once.`, submit: "Run it",
        done: () => { void d.change({ do: "command", command: mine }).then((no) => { if (!d.live()) return; pop(); if (no) d.notice(no); else void launchOwn(mine, rest); }); } });
      return;
    }
    if (o.asks) {
      const asks = o.asks, reading = () => ({ now: Date.now(), order: dateOrder() });
      const values = splitAnswers(rest, asks, reading()), given = readAnswers(asks, values, reading());
      const go = (answers: Record<string, string>) => ownDo(fillOwn(o, answers, Date.now()));
      // Typed beside it, with nothing else needed: it runs at once.
      if (rest && "answers" in given && !given.lacks) { await go(given.answers); return; }
      push({ kind: "form", title: o.title, icon: o.icon ?? "zap", note: o.subtitle, fields: askFields(asks), values, submit: o.title, hint: (v) => understood(asks, v, reading()),
        done: (v) => { const r = readAnswers(asks, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])), reading()); if ("problem" in r) return r.problem; void go(r.answers).catch((e) => { if (d.live()) d.fail(e); }); return null; } });
      return;
    }
    if (ownHasInput(o) && !rest) {
      push({ kind: "form", title: o.title, icon: o.icon ?? (o.do === "ask" ? "agent" : o.do === "steps" ? "list" : "link"), note: o.subtitle, fields: [{ key: "input", label: o.do === "link" ? "What for" : "What about", type: "string", required: true }], values: { input: "" }, submit: o.title, done: ({ input }) => { void launchOwn(o, String(input)); } });
      return;
    }
    await ownDo(fillOwn(fillInput(o, rest), {}, Date.now()));
  };
  /** Does it, once everything it asked for is in it. */
  const ownDo = async (f: LauncherOwnCommand): Promise<void> => {
    if (f.do === "ask") d.ask(f.prompt);
    else if (f.do === "link") { host.close(); host.link(f.url); }
    else if (f.do === "open") {
      const view = viewOf(f);
      if (!view) { d.notice(NO_APP); return; }
      host.close(); host.open(f.app, view, f.params);
    } else if (f.do === "steps") await launchSteps(f);
    else await find(f.action).then((a) => { if (!d.live()) return; if (a) runOrFill(a, f.title, f.icon, f.input); else d.notice(NO_ACTION); }, d.fail);
  };

  const viewOf = (s: Extract<LauncherStep, { do: "open" }>): string | undefined => {
    const m = host.manifest(s.app) as { views?: { id: string }[] } | undefined;
    return m && (s.view ?? m.views?.[0]?.id);
  };
  const find = async (id: string): Promise<ActionInfo | null> => {
    const row = d.actions.find((x) => x.id === id);
    return row ? host.action(row.appId, row.id) : null;
  };

  /**
   * Several things in order. All that has to be looked up, filled in or agreed to comes before the first one is done, so a no
   * leaves nothing half done: each action asks where its own row would, in its turn. Then they run.
   */
  const launchSteps = async (o: Extract<LauncherOwnCommand, { do: "steps" }>): Promise<void> => {
    const of = o.steps.length, found = await Promise.all(o.steps.map((s) => (s.do === "run" ? find(s.action) : null)));
    if (!d.live()) return;
    const say = (sentence: string) => push({ kind: "ask", title: o.title, icon: o.icon ?? "list", sentence, submit: "OK", done: pop });
    for (const [i, s] of o.steps.entries()) {
      const no = s.do === "run" && !found[i] ? NO_ACTION : s.do === "open" && !viewOf(s) ? NO_APP : null;
      if (no) { say(`Step ${i + 1} of ${of} cannot be done. ${no} Nothing was done.`); return; }
    }
    const appName = (id: string): string => (host.manifest(id) as { name?: string } | undefined)?.name ?? id;
    const labels = o.steps.map((s, i): StepLabel => (s.do === "run" ? { text: found[i]?.title ?? "", icon: "zap", app: found[i]?.appId } : s.do === "open" ? { text: `Open ${appName(s.app)}`, icon: "box", app: s.app } : s.do === "link" ? { text: "Open an address", icon: "globe" } : { text: "Ask the agent", icon: "agent" }));
    const next = (ready: readonly ReadyStep[]): void => {
      const i = ready.length, s = o.steps[i], a = found[i];
      if (!s) { const no = d.steps({ title: o.title, steps: ready }, { icon: o.icon ?? "list", labels, again: () => { void launchSteps(o).catch(d.fail); } }); if (no) say(no); return; }
      if (s.do !== "run" || !a) { next([...ready, s.do === "open" ? { ...s, view: viewOf(s) } : s as ReadyStep]); return; }
      const agree = (input: Record<string, unknown>) => {
        const go = (asked: boolean) => next([...ready, { do: "run", action: a.id, appId: a.appId, input, asked }]);
        if (!isRisky(a)) { go(false); return; }
        push({ kind: "ask", title: o.title, icon: o.icon ?? "list", appId: a.appId, sentence: `Step ${i + 1} of ${of}: ${riskSentence(a)} Do it when its turn comes? Nothing has been done yet.`, submit: "Yes, go on", danger: a.sideEffect === "destructive", done: () => { pop(); go(true); } });
      };
      const fields = schemaToFields(a.input), values = formOf(fields, s.input);
      if (lacks(fields, values)) push({ kind: "form", title: `Step ${i + 1} of ${of}: ${a.title}`, icon: o.icon, appId: a.appId, note: a.description, fields, values, submit: "Go on", done: (given) => agree({ ...unasked(s.input, fields), ...given }) });
      else agree(typedInput(a.input, s.input ?? {}));
    };
    next([]);
  };

  return {
    launch: (data: LaunchData, rest = "") => {
      if (d.busy.current) return;
      d.busy.current = true;
      void (data.from === "own" ? launchOwn(data.own, rest) : launchApp(data, rest)).catch((e) => { if (d.live()) d.fail(e); }).finally(() => { d.busy.current = false; });
    },
    /** What the person may set on a row: pin, own word, key, hide; edit and delete for a command of their own. */
    rowActions: (it: PaletteItem, more: { flipPin: () => void; pinned: boolean; hidden: () => void; setKey?: () => void }): RowAction[] => {
      if (!isPinnable(it)) return [];
      const section = "Your command bar", data = launchOf(it);
      const out: RowAction[] = [
        { id: "pin", section, title: more.pinned ? "Unpin from the top" : "Pin to the top", icon: "pin", key: PIN_KEY, run: more.flipPin },
        ...wordActions(it.title, { row: it.id }, d.words()),
        ...(more.setKey ? [{ id: "key", section, title: "Set a keyboard shortcut", icon: "keyboard", run: more.setKey }] : []),
      ];
      if (data?.from !== "own") return [...out, { id: "hide", section, title: "Hide from the command bar", icon: "eyeoff", run: () => { void d.change({ do: "hide", row: it.id }).then((no) => { if (no) d.notice(no); else more.hidden(); }); } }];
      return [...out,
        { id: "edit", section, title: "Edit this command", icon: "edit", run: () => d.edit(data.own.id) },
        { id: "remove", section, title: "Delete this command", icon: "trash", danger: true, run: () => push({ kind: "ask", title: it.title, icon: "trash", danger: true, sentence: `Delete “${it.title}” from your command bar?`, submit: "Delete it", done: () => { void d.change({ do: "remove", id: data.own.id }).then((no) => { pop(); if (no) d.notice(no); }); } }) },
      ];
    },
  };
}
