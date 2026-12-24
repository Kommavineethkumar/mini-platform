// Where a row of the launcher steps into: a form (a command's arguments, an action's own form), a question before something
// that sends or deletes, or a screen an app answers with (CONTRACT § 5 "Launcher screens"). Each place has the whole launcher
// while it is on top; Esc, or Backspace in an empty field, goes back to the one before with everything as it was.
//
// A screen is data an app sent. It is read by `readLauncherScreen`, drawn here, and every action on it is looked up in the
// app's own manifest again when it is pressed (`launcherActionAllowed`): an app reaches only itself. An action runs through
// the same path as its own row, as the person, and asks first where that row would (SRC-06).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Icon, IconButton, Kbd, Pill, Tile, formatShortcut, textPx } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import {
  launcherActionAllowed, readLauncherScreen,
  type LauncherAction, type LauncherAfter, type LauncherDetail, type LauncherItem, type LauncherListScreen, type LauncherScreen, type LauncherTone,
} from "@mini/types/launcher";
import { api, explain } from "../../api/client";
import { coerceInput, initialValues, schemaToFields, type Field, type FormValues } from "../../state/schema";
import { scoreItem } from "../../state/rank";
import { FieldInput } from "../PaneField";
import { lazyComponent } from "../lazy";
import type { AnswerWays, Exchange } from "../palette/answerOpen";
import { isRisky, riskSentence } from "../palette/barRows";
import { ActionsMenu, type RowAction } from "./Actions";
import { composing, keyIs, moveBy, useLayer } from "./keys";
import { plain } from "./rows";

export type Place =
  | { kind: "form"; title: string; icon?: string; appId?: string; note?: string; fields: Field[]; values: FormValues; submit: string; done: (input: Record<string, unknown>) => void | string | Promise<string | void | null> }
  | { kind: "ask"; title: string; icon?: string; appId?: string; sentence: string; submit: string; danger?: boolean; done: () => void }
  | { kind: "screen"; title: string; icon?: string; appId: string; action: string; input: Record<string, unknown> }
  /** A quick answer from the person's model (picker/AnswerPlace.tsx). `left`: told when the view closes. */
  | { kind: "answer"; title: string; icon?: string; appId?: undefined; exchange: Exchange; ways: AnswerWays; left: () => void };
const AnswerPlace = lazyComponent(() => import("./AnswerPlace").then((m) => m.AnswerPlace));

/** What a place may do outside itself. The palette gives it, for its own window or for the floating one. */
export interface PlaceHost {
  manifest(appId: string): unknown;
  /** The full action (with its input schema), or null when no app offers it now. */
  action(appId: string, id: string): Promise<ActionInfo | null>;
  /** Runs as the person; the launcher is still open. Answers whether it was done. */
  run(a: ActionInfo, input: Record<string, unknown>, asked: boolean): Promise<boolean>;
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
const TONE: Record<LauncherTone, "neutral" | "ok" | "warn" | "danger" | "agent"> = { neutral: "neutral", ok: "ok", warn: "warn", danger: "danger", agent: "agent" };

export function Places({ places, host, push, pop }: { places: readonly Place[]; host: PlaceHost; push: (p: Place) => void; pop: () => void }) {
  return <>{places.map((p, i) => <PlaceView key={i} place={p} top={i === places.length - 1} host={host} push={push} pop={pop} />)}</>;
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
      if (keyIs("Mod+K", e)) { e.preventDefault(); e.stopPropagation(); }
    }}>
      {place.kind === "form" ? <FormPlace {...props} place={place} /> : place.kind === "ask" ? <AskPlace {...props} place={place} /> : place.kind === "answer" ? <AnswerPlace {...props} place={place} /> : <ScreenPlace {...props} place={place} />}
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
  const box = useRef<HTMLFormElement>(null);
  const focusOn = (key?: string) => box.current?.querySelector<HTMLElement>(key ? `[data-field="${key}"] :is(input,select,textarea,[role="checkbox"])` : "input,select,textarea")?.focus();
  // The first field still empty: a command reached through its alias arrives with the first one filled in.
  useLayoutEffect(() => { if (top) focusOn(place.fields.find((f) => !values[f.key])?.key ?? place.fields[0]?.key); }, [top]);
  const submit = async () => {
    if (busy) return;
    const { input, errors: bad } = coerceInput(place.fields, values);
    setErrors(bad);
    const first = place.fields.find((f) => bad[f.key]);
    if (first) { focusOn(first.key); return; }
    setBusy(true);
    const no = await place.done(input);
    setBusy(false);
    setSaid(no ?? null);
  };
  const set = (k: string, v: string | boolean) => { setValues((p) => ({ ...p, [k]: v })); setSaid(null); if (errors[k]) setErrors(({ [k]: _, ...rest }) => rest); };
  const row = inline(place.fields);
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
              ? <select aria-label={f.label} aria-invalid={!!errors[f.key]} value={String(values[f.key] ?? "")} onChange={(e) => set(f.key, e.currentTarget.value)}><option value="">{f.label}</option>{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
              : <input aria-label={f.label} aria-invalid={!!errors[f.key]} placeholder={f.required ? f.label : `${f.label} (optional)`} value={String(values[f.key] ?? "")} autocomplete="off" inputMode={f.type === "number" || f.type === "integer" ? "decimal" : undefined} onInput={(e) => set(f.key, e.currentTarget.value)} />}
          </span>
        ))}
      </div>
      <div class="lp-body lp-pad">
        {!row && place.fields.map((f) => <div key={f.key} data-field={f.key}><FieldInput f={f} value={values[f.key] ?? ""} error={errors[f.key]} idPrefix="lp_" onChange={(v) => set(f.key, v)} onEnter={() => void submit()} /></div>)}
        {place.note && <p class="muted lp-note">{place.note}</p>}
        <p class="lp-error" role="alert">{(row || said) && error ? error : ""}</p>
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

type Shown = { screen: LauncherScreen; query: string } | null;

function ScreenPlace({ place, top, host, push, pop }: { place: Extract<Place, { kind: "screen" }>; top: boolean; host: PlaceHost; push: (p: Place) => void; pop: () => void }) {
  const [shown, setShown] = useState<Shown>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [q, setQ] = useState("");
  // The selected row: by its id, so it stays the same row when the app sends the list again; `sel` is its place, for when it is gone.
  const [sel, setSel] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  // The Actions menu keeps the row it was opened on, whatever the app answers meanwhile.
  const [menu, setMenu] = useState<{ title: string; actions: RowAction[] } | null>(null);
  const uid = useId();
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const turn = useRef(0);
  const live = useRef(true);
  /** The words of the question that is out, or null. */
  const out = useRef<string | null>(null);
  /** What is on screen now, for an answer or an action that ends later. */
  const now = useRef<{ query: string; id: string | null }>({ query: "", id: null });
  /** How many answers the list on screen is made of. */
  const pages = useRef(1);
  useEffect(() => () => { live.current = false; }, []);

  /** One answer of the app, read; what cannot be drawn is an error with its reason. */
  const answer = async (query: string, cursor?: string): Promise<LauncherScreen> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("It took too long to answer.")), SCREEN_WAIT_MS); });
    try {
      const r = await Promise.race([api.invoke({ action: place.action, input: { ...place.input, ...(query ? { query } : {}), ...(cursor ? { cursor } : {}) } }), wait]);
      if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error?.message ?? "It was not allowed." : "It needs your approval first.");
      const { screen, problems } = readLauncherScreen(r.output);
      if (!screen) throw new Error(`Its answer could not be shown: ${problems[0]}.`);
      if (problems.length) console.warn(`launcher: ${place.action}: ${problems.slice(0, 5).join("; ")}`);
      return screen;
    } finally { clearTimeout(timer); }
  };
  /**
   * Ask the app. Only the newest question's answer is used; `more` adds the next page to what is shown. `again`: the same list
   * once more, as many pages of it as are shown, so the rows and the selected one stay where they were.
   */
  const ask = async (query: string, more?: LauncherListScreen, again = false) => {
    const n = ++turn.current;
    out.current = query;
    setBusy(true);
    const old = () => !live.current || n !== turn.current;
    try {
      let screen = await answer(query, more?.next);
      if (old()) return;
      if (more && screen.screen === "list") screen = { ...screen, sections: joined(more, screen) };
      let got = more ? pages.current + 1 : 1, short: unknown = null;
      for (const want = again ? pages.current : 1; got < want && screen.screen === "list" && screen.next; got++) {
        const before: LauncherListScreen = screen;
        let next: LauncherScreen;
        try { next = await answer(query, before.next); } catch (e) { short = e; break; }
        if (old()) return;
        if (next.screen !== "list") break;
        screen = { ...next, sections: joined(before, next) };
      }
      if (old()) return;
      pages.current = got;
      setError(short ? explain(short) : null);
      const same = query === now.current.query;
      now.current.query = query;
      setShown({ screen, query });
      if (same) setPicked(now.current.id);
      else { setSel(0); setPicked(null); }
    } catch (e) {
      if (!old()) setError(explain(e));
    } finally {
      if (!old()) { out.current = null; setBusy(false); }
    }
  };
  useEffect(() => { void ask(""); }, []);
  const screen = shown?.screen ?? null;
  const listed = screen?.screen === "list" ? screen : null;
  const byApp = listed?.search === "app";
  useEffect(() => {
    if (!byApp) return;
    if (q.trim() === shown?.query) {
      // Back to the words the list is for: an answer to the ones in between is not wanted any more.
      if (out.current !== null && out.current !== shown.query) { turn.current++; out.current = null; setBusy(false); setError(null); }
      return;
    }
    const t = setTimeout(() => void ask(q.trim()), SEARCH_AFTER_MS);
    return () => clearTimeout(t);
  }, [q, byApp]);
  useLayoutEffect(() => { if (top && !menu) field.current?.focus(); }, [top, menu, listed === null]);

  const sections = useMemo(() => (!listed ? [] : byApp || !q.trim() ? listed.sections : filtered(listed, q)), [listed, byApp, q]);
  const items = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const found = picked === null ? -1 : items.findIndex((i) => i.id === picked);
  const at = found >= 0 ? found : Math.max(0, Math.min(sel, items.length - 1));
  const cur = items[at];
  now.current.id = cur?.id ?? null;
  const itemId = (it: LauncherItem) => domId(uid, it.id);
  const select = (i: number) => { setSel(i); setPicked(items[i]?.id ?? null); };
  /** The app does the search and has not answered for what is typed: Return would act on a row for other words. */
  const behind = byApp && q.trim() !== shown?.query;
  const grid = listed?.layout === "grid";
  const more = () => { if (listed?.next && !busy && (byApp || !q.trim())) void ask(shown?.query ?? "", listed); };
  const go = (i: number) => {
    select(i);
    if (items[i]) document.getElementById(itemId(items[i]!))?.scrollIntoView?.({ block: "nearest" });
    if (i >= items.length - 5) more();
  };

  // ------------------------------------------------ what a row does
  const done = async (a: ActionInfo, input: Record<string, unknown>, after: LauncherAfter | undefined, asked: boolean) => {
    if (!host.stays || !after || after === "close") { host.close(); void host.run(a, input, asked); return; }
    const ok = await host.run(a, input, asked);
    if (!live.current || !ok) return;
    if (after === "back") pop();
    else if (after === "refresh") void ask(now.current.query, undefined, true);
  };
  /** Run it, or ask first: the same rule as the action's own row. `forms`: steps to leave once it has run. */
  const run = (a: ActionInfo, input: Record<string, unknown>, after: LauncherAfter | undefined, inForm: boolean): Promise<void> | void => {
    if (!isRisky(a)) { if (inForm) pop(); return done(a, input, after, false); }
    push({ kind: "ask", title: a.title, icon: "zap", appId: place.appId, sentence: `${riskSentence(a)} Run it?`, submit: `Run ${a.title}`, danger: a.sideEffect === "destructive",
      done: () => { pop(); if (inForm) pop(); void done(a, input, after, true); } });
  };
  // Each action once at a time: a second press while it is looked up or runs would do it twice.
  const pressing = useRef(new Set<string>());
  const press = async (x: LauncherAction) => {
    const what = JSON.stringify(x);
    if (pressing.current.has(what)) return;
    pressing.current.add(what);
    try { await act(x); } finally { pressing.current.delete(what); }
  };
  const act = async (x: LauncherAction): Promise<void> => {
    if (!launcherActionAllowed(host.manifest(place.appId), x)) { setError(`“${x.title}” is not something this app may do.`); return; }
    switch (x.do) {
      case "open": host.close(); host.open(place.appId, x.view, x.params); return;
      case "copy": host.close(); host.copy(x.text); return;
      case "insert": host.insert(x.text); return;
      case "link": {
        const go = () => { host.close(); host.link(x.url); };
        // An address can carry what the app knows, so where it goes is read first (CONTRACT § 5 "Launcher screens", Reach).
        if (host.ours(place.appId)) go();
        else push({ kind: "ask", title: x.title, icon: x.icon ?? "link", appId: place.appId, sentence: `${appName()} wants to open ${plain(x.url)}`, submit: "Open it", done: go });
        return;
      }
      case "screen": push({ kind: "screen", title: x.title, icon: x.icon, appId: place.appId, action: x.action, input: x.input ?? {} }); return;
      case "run": case "form": {
        let a: ActionInfo | null;
        try { a = await host.action(place.appId, x.action); } catch (e) { setError(explain(e)); return; }
        if (!live.current) return;
        if (!a) { setError("The app no longer offers that."); return; }
        const found = a;
        const fields = schemaToFields(found.input);
        if (x.do === "run") { await run(found, x.input ?? {}, x.after, false); return; }
        push({ kind: "form", title: x.title, icon: x.icon, appId: place.appId, note: found.description, fields, values: { ...initialValues(fields), ...asValues(fields, x.input) }, submit: x.title, done: (input) => { void run(found, input, x.after, true); } });
      }
    }
  };
  const appName = (): string => { const m = host.manifest(place.appId) as { name?: string } | undefined; return m?.name ? plain(m.name) : "This app"; };
  const offered = (screen?.screen === "detail" ? screen.actions : cur?.actions) ?? [];
  const rowActions = (of: readonly LauncherAction[]): RowAction[] => of.map((x, i) => ({ id: String(i), title: x.do === "link" ? `${x.title} · ${siteOf(x.url)}` : x.title, icon: x.icon ?? ICON[x.do], key: x.key, danger: x.tone === "danger", section: x.section, run: () => void press(x) }));
  const actions = rowActions(offered);

  const openMenu = (it: LauncherItem | undefined, of: RowAction[]) => { if (of.length) setMenu({ title: it?.title ?? title, actions: of }); };
  const title = screen?.title ?? place.title;

  const onKey = (e: KeyboardEvent) => {
    if (composing(e)) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (keyIs("Mod+K", e)) { stop(); openMenu(cur, actions); return; }
    if (e.key === "Backspace" && !q && e.currentTarget === field.current) { stop(); pop(); return; }
    if (keyIs("Mod+Enter", e)) { stop(); if (!behind) actions[1]?.run(); return; }
    if (e.key === "Enter") { stop(); if (!behind) actions[0]?.run(); return; }
    const digit = /^[1-9]$/.test(e.key) && keyIs(`Mod+${e.key}`, e) ? Number(e.key) - 1 : -1;
    if (digit >= 0) { stop(); const it = behind ? undefined : items[digit]; if (it) { select(digit); if (it.actions?.[0]) void press(it.actions[0]); } return; }
    const to = moveBy(e.key, at, items.length, grid ? columns(list.current) : 1);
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
      </div>
      <div class="lp-body">
        {screen?.screen === "detail" ? <Detail d={screen} heading={screen.heading} wide />
        : (
          <div class={`pal-list${grid ? " lp-grid" : ""}`} id={`${uid}-list`} ref={list} role="listbox" aria-label={title}
            onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 160) more(); }}>
            {sections.map((s, i) => (
              <div key={i} role="group" aria-label={s.title ?? title} class="lp-sec">
                {s.title && <div class="pal-sec" aria-hidden="true">{s.title}</div>}
                {s.items.map((it) => <Row key={it.id} id={itemId(it)} it={it} grid={grid} selected={it === cur} onHover={() => { if (it !== cur) select(items.indexOf(it)); }} onPress={() => { select(items.indexOf(it)); if (it.actions?.[0]) void press(it.actions[0]); }} onMenu={() => { select(items.indexOf(it)); openMenu(it, rowActions(it.actions ?? [])); }} />)}
              </div>
            ))}
            {!items.length && !busy && !error && <div class="pal-empty"><b>{listed?.empty?.title ?? (q ? `Nothing matches “${q.trim()}”.` : "Nothing here yet.")}</b>{listed?.empty?.text && <div>{listed.empty.text}</div>}</div>}
          </div>
        )}
        {detail && <Detail d={detail} />}
        {menu && <ActionsMenu title={menu.title} actions={menu.actions} onClose={() => setMenu(null)} />}
      </div>
      {error && <div class="lp-problem" role="alert"><Icon name="warn" size={13} /><span>{place.title}: {error}</span><Button size="sm" onClick={() => void ask(q.trim() && byApp ? q.trim() : "")}>Try again</Button></div>}
      <span class="sr-only" role="status" aria-live="polite">{listed && !busy && top ? (items.length ? `${items.length} result${items.length === 1 ? "" : "s"}` : listed.empty?.title ?? "No results") : ""}</span>
      <Foot name={title} main={actions[0] ? { label: actions[0].title, key: "Enter", run: actions[0].run } : undefined} actions={actions.length ? () => openMenu(cur, actions) : undefined} />
    </>
  );
}

const ICON: Record<LauncherAction["do"], string> = { run: "zap", form: "edit", screen: "list", open: "grid", copy: "copy", insert: "edit", link: "link" };
/** Where an address goes, as a browser reads it: the host of a web address, the address of a mail. */
const siteOf = (url: string): string => { try { const u = new URL(url); return plain(u.host || u.pathname); } catch { return plain(url); } };
/** A DOM id of its own for each row of each open screen: two app ids never share one. */
const domId = (uid: string, id: string): string => `${uid}-item-${id.replace(/[^A-Za-z0-9.-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`)}`;
/** How many tiles the grid has in a row now. */
const columns = (el: HTMLElement | null): number => {
  const row = el?.querySelector(".lp-sec");
  return Math.max(1, row ? getComputedStyle(row).gridTemplateColumns.split(" ").filter(Boolean).length : 1);
};
const asValues = (fields: readonly Field[], input: Record<string, unknown> | undefined): FormValues =>
  Object.fromEntries(fields.flatMap((f) => (input?.[f.key] === undefined ? [] : [[f.key, f.type === "boolean" ? input[f.key] === true : f.type === "json" ? JSON.stringify(input[f.key]) : String(input[f.key])]])));

/** The next page after what is there; a section that goes on is one section, and a row that comes again is shown once. */
function joined(a: LauncherListScreen, b: LauncherListScreen): LauncherListScreen["sections"] {
  const have = new Set(a.sections.flatMap((s) => s.items.map((i) => i.id)));
  const out = a.sections.map((s) => ({ ...s }));
  for (const s of b.sections) {
    const items = s.items.filter((i) => !have.has(i.id));
    const last = out[out.length - 1];
    if (last && last.title === s.title) last.items = [...last.items, ...items];
    else if (items.length) out.push({ ...s, items });
  }
  return out;
}

function filtered(l: LauncherListScreen, q: string): LauncherListScreen["sections"] {
  return l.sections.map((s) => ({
    ...s,
    items: s.items.map((it) => ({ it, n: scoreItem({ id: it.id, kind: "view", title: it.title, sub: it.subtitle, keywords: [...(it.keywords ?? []), ...(it.tags ?? []).map((t) => t.text)] }, q) })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n).map((x) => x.it),
  })).filter((s) => s.items.length);
}

function Mark({ it, size }: { it: LauncherItem; size: number }) {
  if (it.color) return <span class="lp-mark" style={{ width: size, height: size, background: it.color }} aria-hidden="true" />;
  if (it.mark) return <span class="lp-mark" style={{ width: size, height: size, fontSize: textPx(Math.round(size * 0.62)) }} aria-hidden="true">{it.mark}</span>;
  return <Tile icon={it.icon ?? "doc"} size={size} radius={size > 24 ? 10 : 7} />;
}

function Row({ id, it, grid, selected, onHover, onPress, onMenu }: { id: string; it: LauncherItem; grid: boolean; selected: boolean; onHover: () => void; onPress: () => void; onMenu: () => void }) {
  return (
    <button type="button" id={id} class={`pal-item${grid ? " lp-tile" : ""}`} role="option" aria-selected={selected} tabIndex={-1} title={grid ? it.subtitle : undefined}
      onMouseMove={onHover} onClick={onPress} onContextMenu={(e) => { e.preventDefault(); onMenu(); }}>
      <Mark it={it} size={grid ? 44 : 24} />
      <span class="tl"><span class="a">{it.title}</span>{it.subtitle && !grid && <span class="b">{it.subtitle}</span>}</span>
      {!grid && it.tags?.map((t, i) => <span key={i} class="lp-row-tag"><Pill kind={TONE[t.tone ?? "neutral"]}>{t.icon && <Icon name={t.icon} size={11} />}{t.text}</Pill></span>)}
    </button>
  );
}

function Detail({ d, heading, wide }: { d: LauncherDetail; heading?: string; wide?: boolean }) {
  return (
    <div class={wide ? "lp-detail wide" : "pal-detail lp-detail"} tabIndex={wide ? 0 : undefined}>
      {heading && <h2>{heading}</h2>}
      {d.text && <div class="lp-text">{d.text}</div>}
      {d.facts && <dl>{d.facts.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
    </div>
  );
}

/** The foot of every place: where you are, what Return does, and the Actions menu. */
export function Foot({ name, main, actions }: { name?: string; main?: { label: string; key: string; run: () => void; busy?: boolean }; actions?: () => void }) {
  return (
    <div class="pal-foot">
      <span class="lp-foot-name">{name}</span>
      {main && <button type="button" class="pal-foot-main" tabIndex={-1} disabled={main.busy} onMouseDown={(e) => e.preventDefault()} onClick={main.run}><span class="pal-foot-word">{main.label}</span> <Kbd>{main.key === "Enter" ? "↵" : formatShortcut(main.key)}</Kbd></button>}
      {actions && <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={actions}>Actions <Kbd>{formatShortcut("Mod+K")}</Kbd></button>}
    </div>
  );
}
