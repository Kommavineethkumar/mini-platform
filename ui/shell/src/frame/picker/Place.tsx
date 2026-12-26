// Where a row of the launcher steps into: a form (a command's arguments, an action's own form), a question before something
// that sends or deletes, or a screen an app answers with (CONTRACT § 5 "Launcher screens"). Each place has the whole launcher
// while it is on top; Esc, or Backspace in an empty field, goes back to the one before with everything as it was.
//
// A screen is data an app sent. It is read by `readLauncherScreen`, drawn here, and every action on it is looked up in the
// app's own manifest again when it is pressed (screenActions.ts): an app reaches only itself.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Icon, IconButton, Kbd, Pill, formatShortcut } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import {
  LAUNCHER_FILTER_KEY, readLauncherScreen,
  type LauncherAction, type LauncherFilter, type LauncherItem, type LauncherListScreen, type LauncherScreen, type LauncherTone,
} from "@mini/types/launcher";
import { api, explain } from "../../api/client";
import { paletteSession } from "../../state/desktopBridge";
import { protection, showsLock } from "../../state/lock";
import { coerceInput, type Field, type FormValues } from "../../state/schema";
import { findIn } from "./findIn";
import { FieldInput } from "../PaneField";
import { lazyComponent } from "../lazy";
import type { AnswerWays, Exchange } from "../palette/answerOpen";
import type { SortSession } from "../palette/sortRun";
import { ActionsMenu, type RowAction } from "./Actions";
import { idsOf, paged, sameQuestion, useStaysCurrent, type Question } from "./current";
import { composing, keyIs, moveBy, useLayer } from "./keys";
import { groupStarts, listJump } from "./listKeys";
import { Detail, FilterButton, Mark, Nothing, Waiting, scrollDetail } from "./ScreenParts";
import { screenActions } from "./screenActions";
import type { StepLabel } from "./steps";
import type { LiveRun } from "./stepsRun";

export type Place =
  | { kind: "form"; title: string; icon?: string; appId?: string; note?: string; fields: Field[]; values: FormValues; submit: string; /** What was understood of what is typed, said under the boxes while it changes. */ hint?: (values: FormValues) => string; done: ((input: Record<string, unknown>) => void) | ((input: Record<string, unknown>) => string | undefined | null | Promise<string | undefined | null>) }
  | { kind: "ask"; title: string; icon?: string; appId?: string; sentence: string; submit: string; danger?: boolean; done: () => void }
  /** `query`: the app's search, opened with these words; it is asked again as they change. */
  | { kind: "screen"; title: string; icon?: string; appId: string; action: string; input: Record<string, unknown>; query?: string }
  /** A quick answer from the person's model (picker/AnswerPlace.tsx). `left`: told when the view closes. */
  | { kind: "answer"; title: string; icon?: string; appId?: undefined; exchange: Exchange; ways: AnswerWays; left: () => void }
  /** Where each part of a sorted text went (picker/SortPlace.tsx). `find`: an action the launcher lists, by its id. */
  | { kind: "sort"; title: string; icon?: string; appId?: undefined; session: SortSession; find: (id: string) => ActionInfo | undefined }
  /** A list an app or an agent sent (picker/shown.ts, picker/ListPlace.tsx). `from`: who, by the host's word. `actions`: of the row whose id is that number. */
  | { kind: "list"; title: string; icon?: string; appId?: undefined; from: string | null; note?: string; screen: LauncherListScreen; actions: (row: number) => RowAction[] }
  /** A command of several steps while they are done (picker/StepsPlace.tsx). `again`: asks for what it asks and does it once more. */
  | { kind: "steps"; title: string; icon?: string; appId?: undefined; run: LiveRun; labels: readonly StepLabel[]; again: () => void };
const AnswerPlace = lazyComponent(() => import("./AnswerPlace").then((m) => m.AnswerPlace));
const SortPlace = lazyComponent(() => import("./SortPlace").then((m) => m.SortPlace));
const StepsPlace = lazyComponent(() => import("./StepsPlace").then((m) => m.StepsPlace));
const ListPlace = lazyComponent(() => import("./ListPlace").then((m) => m.ListPlace));

/** What a place may do outside itself. The palette gives it, for its own window or for the floating one. */
export interface PlaceHost {
  manifest(appId: string): unknown;
  /** The full action (with its input schema), or null when no app offers it now. */
  action(appId: string, id: string): Promise<ActionInfo | null>;
  /** Runs as the person; the launcher is still open. Answers whether it was done. */
  run(a: ActionInfo, input: Record<string, unknown>, asked: boolean, what?: string): Promise<boolean>;
  open(appId: string, view: string, params?: Record<string, unknown>): void;
  copy(text: string): void;
  insert(text: string): void;
  link(url: string): void;
  /** The app came with Mini, by the host's word: its links open without a question. */
  ours(appId: string): boolean;
  close(): void;
  /** The launcher can stay open after an action (not in the floating window, which hands work to the main one). */
  stays: boolean;
}

/** How long an app has to answer with a screen, and how long after the last key it is asked again. */
export const SCREEN_WAIT_MS = 10_000;
const SEARCH_AFTER_MS = 150;
/** So long after rows moved by themselves, a press that was meant for what was there before does nothing. */
const SLID_MS = 400;
const TONE: Record<LauncherTone, "neutral" | "ok" | "warn" | "danger" | "agent"> = { neutral: "neutral", ok: "ok", warn: "warn", danger: "danger", agent: "agent" };

/** Each place is drawn by a part of its own: a question that takes the place of another is not answered by the yes that one had. */
const keys = new WeakMap<Place, number>();
let made = 0;
const keyOf = (p: Place): number => { const k = keys.get(p) ?? ++made; keys.set(p, k); return k; };

export function Places({ places, host, push, pop }: { places: readonly Place[]; host: PlaceHost; push: (p: Place) => void; pop: () => void }) {
  return <>{places.map((p, i) => <PlaceView key={keyOf(p)} place={p} top={i === places.length - 1} host={host} push={push} pop={pop} />)}</>;
}

function PlaceView(props: { place: Place; top: boolean; host: PlaceHost; push: (p: Place) => void; pop: () => void }) {
  const { place } = props;
  useLayer(props.pop);
  return (
    // A Return still held from the step before never answers this one; in a box of several lines it is a line break.
    <div class="lp" hidden={!props.top} data-place={place.kind} onKeyDownCapture={(e) => {
      if (e.key === "Enter" && e.repeat && (e.metaKey || e.ctrlKey || (e.target as Element).tagName !== "TEXTAREA")) { e.preventDefault(); e.stopPropagation(); }
    }} onKeyDown={(e) => {
      // ⌘K is a row's actions in here. A form has none, so the press does nothing: it never closes the launcher with what was typed.
      // Nor does ⌘P, the filter of a list that has one: it is never the browser's Print here.
      if (keyIs("Mod+K", e) || keyIs(LAUNCHER_FILTER_KEY, e)) { e.preventDefault(); e.stopPropagation(); }
    }}>
      {place.kind === "form" ? <FormPlace {...props} place={place} /> : place.kind === "ask" ? <AskPlace {...props} place={place} /> : place.kind === "answer" ? <AnswerPlace {...props} place={place} /> : place.kind === "steps" ? <StepsPlace {...props} place={place} /> : place.kind === "sort" ? <SortPlace {...props} place={place} /> : place.kind === "list" ? <ListPlace {...props} place={place} /> : <ScreenPlace {...props} place={place} />}
    </div>
  );
}

export function Crumb({ place, title, pop }: { place: Place; title?: string; pop: () => void }) {
  return (
    <>
      <IconButton icon="left" label="Back" onClick={pop} />
      <span class="lp-crumb">{place.appId ? <AppIcon src={api.iconUrl(place.appId)} size={14} fallback={place.icon ?? "box"} /> : <Icon name={place.icon ?? "zap"} size={13} />}<span>{title ?? place.title}</span></span>
    </>
  );
}

// ---------------------------------------------------------------- form

/** Up to three short fields sit in the head, beside the command's name; more, or long ones, are a form under it. */
const inline = (fields: readonly Field[]): boolean => fields.length <= 3 && fields.every((f) => f.type !== "boolean" && f.type !== "json" && !f.multiline && !f.description && !f.format?.startsWith("mini-"));

function FormPlace({ place, top, pop }: { place: Extract<Place, { kind: "form" }>; top: boolean; pop: () => void }) {
  const [values, setValues] = useState<FormValues>(place.values);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One press can reach the field and the form around it (⌘Return in a date): it is sent once.
  const sending = useRef(false);
  const box = useRef<HTMLFormElement>(null);
  const focusOn = (key?: string) => box.current?.querySelector<HTMLElement>(key ? `[data-field="${key}"] :is(input,select,textarea,[role="checkbox"])` : "input,select,textarea")?.focus();
  // The first field still empty: a command reached through its alias arrives with the first one filled in.
  useLayoutEffect(() => { if (top) focusOn(place.fields.find((f) => !values[f.key])?.key ?? place.fields[0]?.key); }, [top]);
  const submit = async () => {
    if (sending.current) return;
    const { input, errors: bad } = coerceInput(place.fields, values);
    setErrors(bad);
    const first = place.fields.find((f) => bad[f.key]);
    if (first) { focusOn(first.key); return; }
    sending.current = true;
    setBusy(true);
    try { setSaid((await place.done(input)) ?? null); } finally { sending.current = false; setBusy(false); }
  };
  const set = (k: string, v: string | boolean) => { setValues((p) => ({ ...p, [k]: v })); setSaid(null); if (errors[k]) setErrors(({ [k]: _, ...rest }) => rest); };
  const row = inline(place.fields);
  const why = useId(), told = Object.keys(errors)[0] ?? (said && place.fields.length === 1 ? place.fields[0]?.key : undefined);
  const error = said ?? Object.entries(errors).map(([k, e]) => `${place.fields.find((f) => f.key === k)?.label ?? k}: ${e.toLowerCase()}`)[0];
  return (
    <form ref={box} class="lp-form" onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDown={(e) => {
      if ((e.target as Element).closest("button")) return; // Back keeps its own Return.
      if (e.key === "Enter" && !composing(e) && (row || keyIs("Mod+Enter", e))) { e.preventDefault(); void submit(); }
      if (e.key === "Backspace" && row && place.fields.every((f) => !values[f.key])) { e.preventDefault(); pop(); }
    }}>
      <div class="pal-head">
        <Crumb place={place} pop={pop} />
        {row && place.fields.map((f) => (
          <span key={f.key} class="lp-arg" data-field={f.key} data-bad={errors[f.key] ? "" : undefined}>
            {f.type === "enum"
              ? <select aria-label={f.label} aria-invalid={!!errors[f.key]} aria-describedby={told === f.key ? why : undefined} value={String(values[f.key] ?? "")} onChange={(e) => set(f.key, e.currentTarget.value)}><option value="">{f.label}</option>{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : <input aria-label={f.label} aria-invalid={!!errors[f.key]} aria-describedby={told === f.key ? why : undefined} placeholder={f.required ? f.label : `${f.label} (optional)`} value={String(values[f.key] ?? "")} autocomplete="off" inputMode={f.type === "number" || f.type === "integer" ? "decimal" : undefined} onInput={(e) => set(f.key, e.currentTarget.value)} />}
          </span>
        ))}
      </div>
      <div class="lp-body lp-pad">
        {!row && place.fields.map((f) => <div key={f.key} data-field={f.key}><FieldInput f={f} value={values[f.key] ?? ""} error={errors[f.key]} idPrefix="lp_" onChange={(v) => set(f.key, v)} onEnter={() => void submit()} /></div>)}
        {place.hint && <p class="lp-heard" aria-live="polite">{place.hint(values)}</p>}
        {place.note && <p class="muted lp-note">{place.note}</p>}
        <p class="lp-error" id={why} role="alert">{(row || said) && error ? error : ""}</p>
      </div>
      <Foot name={place.title} main={{ label: place.submit, key: row ? "Enter" : "Mod+Enter", run: () => void submit(), busy }} />
    </form>
  );
}

// ---------------------------------------------------------------- question

function AskPlace({ place, top, pop }: { place: Extract<Place, { kind: "ask" }>; top: boolean; pop: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // One yes is one run, however often the button is pressed before this step is gone.
  const said = useRef(false);
  const yes = () => { if (said.current) return; said.current = true; place.done(); };
  // Return runs it once it is read; for something that deletes, or that does not fit in view, the keyboard starts on Back
  // instead. Focus does not scroll, so the text is seen from its start.
  useLayoutEffect(() => {
    const el = box.current;
    if (top && el) el.querySelector<HTMLElement>(place.danger || el.scrollHeight > el.clientHeight ? ".lp-back" : ".lp-yes")?.focus({ preventScroll: true });
  }, [top]);
  return (
    <div role="group" aria-label={place.title} aria-describedby="lp-ask-why">
      <div class="pal-head"><Crumb place={place} pop={pop} /></div>
      <div class="lp-body lp-pad" ref={box}>
        <p id="lp-ask-why" class="lp-ask"><Icon name={place.danger ? "danger" : "warn"} size={15} /><span>{place.sentence}</span></p>
        <div class="lp-row">
          <Button class="lp-yes" kind={place.danger ? "danger" : "primary"} size="sm" onClick={yes}>{place.submit}</Button>
          <Button class="lp-back" size="sm" onClick={pop}>Back</Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- screen

type Shown = (Question & { screen: LauncherScreen }) | null;

function ScreenPlace({ place, top, host, push, pop }: { place: Extract<Place, { kind: "screen" }>; top: boolean; host: PlaceHost; push: (p: Place) => void; pop: () => void }) {
  const [shown, setShown] = useState<Shown>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [q, setQ] = useState(place.query ?? "");
  // The selected row: by its id, so it stays the same row when the app sends the list again; `sel` is its place, for when it is gone.
  const [sel, setSel] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  // The Actions menu keeps the row it was opened on, whatever the app answers meanwhile.
  const [menu, setMenu] = useState<{ title: string; find?: string; top?: boolean; actions: RowAction[] } | null>(null);
  /** What the person chose in the filter; null while it is as the app had it. */
  const [chosen, setChosen] = useState<string | null>(null);
  const uid = useId();
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const turn = useRef(0);
  const live = useRef(true);
  /** The question that is out, or null. */
  const out = useRef<Question | null>(null);
  /** What is on screen now, for an answer or an action that ends later. `main`: what Return and its second would do. */
  const now = useRef<Question & { id: string | null; ids: string; main: readonly LauncherAction[]; kept?: LauncherFilter }>({ query: place.query ?? "", filter: null, id: null, ids: "", main: [] });
  /** When rows last moved with nobody asking, and what they were. */
  const slid = useRef({ at: 0, ids: "", main: "[]" });
  /** How many answers the list on screen is made of. */
  const pages = useRef(1);
  useEffect(() => () => { live.current = false; }, []);

  /** One answer of the app, read; what cannot be drawn is an error with its reason. */
  const answer = async ({ query, filter }: Question, cursor?: string): Promise<LauncherScreen> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("It took too long to answer.")), SCREEN_WAIT_MS); });
    try {
      const r = await Promise.race([api.invoke({ action: place.action, input: { ...place.input, ...(query ? { query } : {}), ...(filter !== null ? { filter } : {}), ...(cursor ? { cursor } : {}) } }), wait]);
      if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error?.message ?? "It was not allowed." : "It needs your approval first.");
      const { screen, problems } = readLauncherScreen(r.output);
      if (!screen) throw new Error(`Its answer could not be shown: ${problems[0]}.`);
      if (problems.length) console.warn(`launcher: ${place.action}: ${problems.slice(0, 5).join("; ")}`);
      return screen;
    } finally { clearTimeout(timer); }
  };
  /**
   * Ask the app. Only the newest question's answer is used; `more` adds the next page to what is shown. `again`: the same list
   * once more, as many pages of it as are shown, so the rows and the selected one stay where they were. `quiet`: the same with
   * nobody asking, so it shows no wait, and a failure leaves what is there.
   */
  const ask = async (to: Question, more?: LauncherListScreen, how: "new" | "again" | "quiet" = "new") => {
    const n = ++turn.current, quiet = how === "quiet", asked = to;
    out.current = to;
    setBusy(!quiet);
    const old = () => !live.current || n !== turn.current;
    try {
      let screen = await answer(to, more?.next);
      if (old()) return;
      if (more && screen.screen === "list") screen = paged(more, screen);
      let got = more ? pages.current + 1 : 1, short: unknown = null;
      for (const want = how === "new" ? 1 : pages.current; got < want && screen.screen === "list" && screen.next; got++) {
        const before: LauncherListScreen = screen;
        let next: LauncherScreen;
        try { next = await answer(to, before.next); } catch (e) { if (quiet) throw e; short = e; break; }
        if (old()) return;
        if (next.screen !== "list") break;
        screen = paged(before, next);
      }
      if (old()) return;
      pages.current = got;
      if (!quiet) setError(short ? explain(short) : null);
      // An answer without the filter keeps the last one, so a choice that finds nothing can still be changed.
      if (screen.screen === "list") {
        if (screen.filter) now.current.kept = screen.filter;
        else if (now.current.kept) screen = { ...screen, filter: now.current.kept };
        // A choice the app no longer offers is given up: from here on it is as the app says.
        if (to.filter !== null && !screen.filter?.options.some((o) => o.value === to.filter)) { const gone = to.filter; to = { ...to, filter: null }; setChosen((c) => (c === gone ? null : c)); }
      }
      const same = sameQuestion(asked, now.current);
      if (quiet) slid.current = { at: Date.now(), ids: now.current.ids, main: JSON.stringify(now.current.main) };
      now.current.query = to.query;
      now.current.filter = to.filter;
      setShown({ screen, ...to });
      if (same) setPicked(now.current.id);
      else { setSel(0); setPicked(null); if (list.current) list.current.scrollTop = 0; }
    } catch (e) {
      if (!old() && !quiet) setError(explain(e));
    } finally {
      if (!old()) { out.current = null; setBusy(false); fresh(); }
    }
  };
  useEffect(() => { void ask({ query: place.query ?? "", filter: null }); }, []);
  const screen = shown?.screen ?? null;
  const listed = screen?.screen === "list" ? screen : null;
  /** Asked again as the person types. A list Mini filters is filtered here as well, whoever is asked. */
  const byApp = listed?.search === "app" || (!!listed && place.query !== undefined);
  /** What the person wants to see: what is typed counts only where the app does the search. */
  const wanted: Question = { query: byApp ? q.trim() : shown?.query ?? "", filter: chosen };
  /** The app has not answered for what is typed or chosen: Return would act on a row for something else. */
  const behind = !!shown && !sameQuestion(wanted, shown);
  useEffect(() => {
    if (!shown) return;
    if (!behind) {
      // Back to what the list is for: an answer to the questions in between is not wanted any more.
      if (out.current && !sameQuestion(out.current, shown)) { turn.current++; out.current = null; setBusy(false); setError(null); }
      return;
    }
    const t = setTimeout(() => void ask(wanted), chosen !== shown.filter ? 0 : SEARCH_AFTER_MS);
    return () => clearTimeout(t);
  }, [q, byApp, chosen]);
  // Asked again by itself only while it is what the person sees: not under a step, a lock or a floating launcher that went away.
  const seen = top && paletteSession.value.shown && !paletteSession.value.locked && !showsLock(protection.value);
  const fresh = useStaysCurrent(screen?.refreshEvery, seen, () => (out.current ? undefined : ask({ query: now.current.query, filter: now.current.filter }, undefined, "quiet")));
  useLayoutEffect(() => { if (top && !menu) field.current?.focus(); }, [top, menu, listed === null]);

  const sections = useMemo(() => (!listed ? [] : listed.search === "app" || !q.trim() ? listed.sections : filtered(listed, q)), [listed, q]);
  const items = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const found = picked === null ? -1 : items.findIndex((i) => i.id === picked);
  const at = found >= 0 ? found : Math.max(0, Math.min(sel, items.length - 1));
  const cur = items[at];
  now.current.id = cur?.id ?? null;
  now.current.ids = useMemo(() => idsOf(screen), [screen]);
  const itemId = (it: LauncherItem) => domId(uid, it.id);
  const select = (i: number) => { setSel(i); setPicked(items[i]?.id ?? null); };
  /** The rows, or what Return does, just changed with nobody asking: the press was for what was there. */
  const slipped = (what: "ids" | "main") => Date.now() - slid.current.at < SLID_MS && slid.current[what] !== (what === "ids" ? now.current.ids : JSON.stringify(now.current.main));
  const grid = listed?.layout === "grid";
  const more = () => { if (listed?.next && !busy && (byApp || !q.trim())) void ask({ query: shown?.query ?? "", filter: shown?.filter ?? null }, listed); };
  const go = (i: number) => {
    select(i);
    if (items[i]) document.getElementById(itemId(items[i]))?.scrollIntoView?.({ block: "nearest" });
    if (i >= items.length - 5) more();
  };

  // What a row does (screenActions.ts). Asked again after an action, what was typed or chosen while it ran is what counts.
  const pressing = useRef(new Set<string>());
  const again = () => {
    const to = out.current ?? { query: now.current.query, filter: now.current.filter };
    void ask(to, undefined, sameQuestion(to, now.current) ? "again" : "new");
  };
  const { press, rows: rowActions } = screenActions({ appId: place.appId, host, push, pop, live: () => live.current, fail: setError, pressing, back: pop, refresh: again });
  /** The app has nothing to list, in its own words. A search by Mini that matches no row is not that. */
  const empty = listed && !listed.sections.length ? listed.empty : undefined;
  const offered = (screen?.screen === "detail" ? screen.actions : empty?.action ? [empty.action] : cur?.actions) ?? [];
  now.current.main = offered.slice(0, 2);
  const actions = rowActions(offered, cur?.title);

  const openMenu = (it: LauncherItem | undefined, of: RowAction[]) => { if (of.length) setMenu({ title: it?.title ?? title, actions: of }); };
  const title = screen?.title ?? place.title;
  const filter = listed?.filter;
  const choice = !filter ? null : filter.options.some((o) => o.value === chosen) ? chosen : filter.value;
  const openFilter = () => {
    if (filter) setMenu({ title: filter.title, find: filter.title, top: true, actions: filter.options.map((o, i) => ({ id: String(i), title: o.title, on: o.value === choice, run: () => { if (o.value !== choice) setChosen(o.value); } })) });
  };

  const onKey = (e: KeyboardEvent) => {
    if (composing(e)) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (keyIs("Mod+K", e)) { stop(); openMenu(cur, actions); return; }
    if (e.key === "Backspace" && !q && e.currentTarget === field.current) { stop(); pop(); return; }
    if (filter && keyIs(LAUNCHER_FILTER_KEY, e)) { stop(); openFilter(); return; }
    if (scrollDetail(e, body.current, screen?.screen === "detail")) { stop(); return; }
    const stale = behind || slipped("main");
    if (keyIs("Mod+Enter", e)) { stop(); if (!stale) actions[1]?.run(); return; }
    if (e.key === "Enter") { stop(); if (!stale) actions[0]?.run(); return; }
    const digit = /^[1-9]$/.test(e.key) && keyIs(`Mod+${e.key}`, e) ? Number(e.key) - 1 : -1;
    if (digit >= 0) { stop(); const it = behind || slipped("ids") ? undefined : items[digit]; if (it) { select(digit); if (it.actions?.[0]) void press(it.actions[0], it.title); } return; }
    const cols = grid ? columns(list.current) : 1;
    const to = listJump(e, { at, count: items.length, starts: groupStarts(sections.map((s) => s.items.length)), list: list.current, cols }) ?? moveBy(e.key, at, items.length, cols);
    if (to !== null && !(q && (e.key === "ArrowLeft" || e.key === "ArrowRight"))) { stop(); go(to); return; }
    const own = actions.find((a) => a.key && keyIs(a.key, e));
    if (own) { stop(); own.run(); }
  };
  const detail = listed && !grid ? cur?.detail : undefined;
  return (
    <>
      <div class="pal-head">
        <Crumb place={place} title={title} pop={pop} />
        {/* A detail has nothing to search; the field stays as what holds the keyboard. */}
        <input ref={field} value={q} readOnly={screen?.screen === "detail"} placeholder={screen?.screen === "detail" ? "" : listed?.placeholder ?? "Search"} aria-label={listed?.placeholder ?? title} autocomplete="off" spellcheck={false}
          role={screen?.screen === "detail" ? undefined : "combobox"} aria-expanded={screen?.screen === "detail" ? undefined : items.length > 0} aria-controls={`${uid}-list`} aria-activedescendant={cur ? itemId(cur) : undefined}
          onInput={(e) => { setQ(e.currentTarget.value); setSel(0); setPicked(null); }} onKeyDown={onKey} />
        {busy && <span class="pal-reel-spin" role="status" aria-label="Loading" />}
        {filter && choice !== null && <FilterButton filter={filter} on={choice} open={!!menu?.top} onOpen={openFilter} />}
      </div>
      <div class="lp-body" ref={body}>
        {screen?.screen === "detail" ? <Detail d={screen} heading={screen.heading} wide />
        : (
          <div class={`pal-list${grid ? " lp-grid" : ""}`} id={`${uid}-list`} ref={list} role="listbox" aria-label={title}
            onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 160) more(); }}>
            {sections.map((s, i) => (
              <div key={i} role="group" aria-label={s.title ?? title} class="lp-sec">
                {s.title && <div class="pal-sec" aria-hidden="true">{s.title}</div>}
                {s.items.map((it) => <Row key={it.id} id={itemId(it)} it={it} grid={grid} adds={!host.ours(place.appId) && (it.actions?.[0]?.do === "run" || it.actions?.[0]?.do === "form")} selected={it === cur} onHover={() => { if (it !== cur) select(items.indexOf(it)); }} onPress={() => { select(items.indexOf(it)); if (it.actions?.[0] && !slipped("ids")) void press(it.actions[0], it.title); }} onMenu={() => { select(items.indexOf(it)); openMenu(it, rowActions(it.actions ?? [])); }} />)}
              </div>
            ))}
            {!shown && !error && <Waiting />}
            {listed && !items.length && <Nothing empty={empty} said={byApp ? (shown?.query ? `Nothing matches “${shown.query}”.` : "Nothing here yet.") : q.trim() ? `Nothing matches “${q.trim()}”.` : "Nothing here yet."} onAct={() => { if (empty?.action) void press(empty.action); }} />}
          </div>
        )}
        {detail && <Detail key={cur?.id} d={detail} />}
        {menu && <ActionsMenu title={menu.title} find={menu.find} top={menu.top} actions={menu.actions} onClose={() => setMenu(null)} />}
      </div>
      {error && <div class="lp-problem" role="alert"><Icon name="warn" size={13} /><span>{place.title}: {error}</span><Button size="sm" onClick={() => void ask(wanted)}>Try again</Button></div>}
      <span class="sr-only" role="status" aria-live="polite">{listed && !busy && top ? (items.length ? `${items.length} result${items.length === 1 ? "" : "s"}` : empty?.title ?? "No results") : ""}</span>
      <Foot name={title} main={actions[0] ? { label: actions[0].title, key: "Enter", run: actions[0].run } : undefined} actions={actions.length ? () => openMenu(cur, actions) : undefined} />
    </>
  );
}

/** A DOM id of its own for each row of each open screen: two app ids never share one. */
export const domId = (uid: string, id: string): string => `${uid}-item-${id.replace(/[^A-Za-z0-9.-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`)}`;
/** How many tiles the grid has in a row now. */
const columns = (el: HTMLElement | null): number => {
  const row = el?.querySelector(".lp-sec");
  return Math.max(1, row ? getComputedStyle(row).gridTemplateColumns.split(" ").filter(Boolean).length : 1);
};

export function filtered(l: LauncherListScreen, q: string): LauncherListScreen["sections"] {
  const found = findIn(l.sections.map((s) => s.items), q, (it) => ({ id: it.id, title: it.title, sub: it.subtitle, keywords: [...(it.keywords ?? []), ...(it.tags ?? []).map((t) => t.text)] }));
  return l.sections.map((s, i) => ({ ...s, items: found[i] ?? [] })).filter((s) => s.items.length);
}

/** `adds`: a press on it changes something, so what it says is never cut (ThingParts.tsx `thingChanges`). */
export function Row({ id, it, grid, adds, selected, onHover, onPress, onMenu }: { id: string; it: LauncherItem; grid: boolean; adds?: boolean; selected: boolean; onHover: () => void; onPress: () => void; onMenu: () => void }) {
  return (
    <button type="button" id={id} class={`pal-item${grid ? " lp-tile" : adds ? " adds" : ""}`} role="option" aria-selected={selected} tabIndex={-1} title={grid ? it.subtitle : undefined}
      onMouseMove={onHover} onClick={onPress} onContextMenu={(e) => { e.preventDefault(); onMenu(); }}>
      <Mark it={it} grid={grid} />
      <span class="tl"><span class="a">{it.title}</span>{it.subtitle && !grid && <span class="b">{it.subtitle}</span>}</span>
      {!grid && it.tags?.map((t, i) => <span key={i} class="lp-row-tag"><Pill kind={TONE[t.tone ?? "neutral"]}>{t.icon && <Icon name={t.icon} size={12} />}{t.text}</Pill></span>)}
    </button>
  );
}

/** The foot of every place: where you are, what Return does, and the Actions menu. */
export function Foot({ name, main, actions }: { name?: string; main?: { label: string; key: string; run: () => void; busy?: boolean }; actions?: () => void }) {
  return (
    <div class="pal-foot">
      <span class="lp-foot-name">{name}</span>
      {main && <button type="button" class="pal-foot-main" tabIndex={-1} disabled={main.busy} onMouseDown={(e) => e.preventDefault()} onClick={main.run}><span class="pal-foot-word">{main.label}</span> <Kbd>{formatShortcut(main.key)}</Kbd></button>}
      {actions && <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={actions}>Actions <Kbd>{formatShortcut("Mod+K")}</Kbd></button>}
    </div>
  );
}
