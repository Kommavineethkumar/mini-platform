import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { AppIcon, Icon, IconButton, Spinner, ToolbarButton, WidgetCard, WidgetSkeleton, WidgetStateLine, ago, agoInline, personActed, useExit, type WgData } from "@mini/kit";
import { widgetPreset } from "@mini/types";
import { builtinSpec } from "../core/builtins";
import { normalizeWidgetData } from "../core/data";
import { PART_IN, PART_WORD, alwaysShown } from "../core/dayparts";
import { labOn } from "../core/labs";
import { canLook } from "../core/lookcloser";
import type { Instance, WidgetData } from "../core/types";
import { SIZES } from "../core/types";
import { APP_OFF, type Store, type WState } from "../store";
import { ActionTileView } from "./ActionTile";
import { BuiltinView, atRest, canRest, waitingCount } from "./builtins";
import { calmMarks, dayShown, editing as editSignal, gridRef, modal, pure, useStore } from "./ctx";
import { useLazy } from "./lazy";
import { pinCount, pinHeading } from "./PinTiles";
import { ProjectHead, onlyInWords } from "./ProjectTiles";
import { TILE_MENU_WIDTH, TileMenu, openTileMenu, sendable } from "./TileMenu";
import { isPin, pinOf } from "../core/pins";
import { GridCtl } from "./gridctl";
import { StackBar, StackEmpty, canStack, arrival, drawnItems, flipTo, holdFront, membersOf, stackFronts, useStackGestures } from "./Stack";
import type { Why } from "../core/stacks";
import { AudienceView, audience, redact } from "./Redacted";
import { canChooseTile, ChoiceLine, chosenTitle } from "./tileChoice";
import { DASH_SLOTS, kitActions, type Actions } from "./render";
import { DashCallScope } from "./copyCall";
import { NEEDS_YOU_REGION } from "../pointParts";

const loadEditWidget = () => import("./EditWidget");

export function Grid() {
  const store = useStore();
  const doc = store.doc.value!;
  const editing = store.editing.value;
  // The tiles kept for another part of the day or a project are not drawn, and the rest pack without a gap. A project's own come first.
  const aside = store.aside.value, own = store.projectTiles.own.value;
  const all = useMemo(() => {
    const shown = aside.size ? doc.items.filter((i) => !aside.has(i.id)) : doc.items;
    return own.size ? [...shown.filter((i) => own.has(i.id)), ...shown.filter((i) => !own.has(i.id))] : shown;
  }, [doc.items, aside, own]);
  // Widget stacks: of the tiles that share a spot only the one in front is drawn, where the stack stands.
  const fronts = stackFronts(store, all), frontSig = [...fronts].map(([k, f]) => `${k}:${f.id}`).join(" ");
  const items = useMemo(() => (fronts.size ? drawnItems(all, fronts) : all), [all, frontSig]);
  const box = useRef<HTMLDivElement>(null);
  const ctl = useMemo(() => new GridCtl(store), [store]);
  useLayoutEffect(() => { ctl.attach(box.current!); gridRef.current = ctl; return () => { ctl.detach(); if (gridRef.current === ctl) gridRef.current = null; }; }, [ctl]);
  // "No requests to decide" needs no more than a row: a tile with nothing in it lets the ones below move up until it has something again.
  const resting = editing ? "" : items.filter((i) => canRest(i) && atRest(i, store.state(i.id).value)).map((i) => i.id).join(" ");
  const day = dayShown.value && !editing;
  useLayoutEffect(() => { ctl.setRest(new Set(resting ? resting.split(" ") : [])); ctl.setBand(own.size); ctl.setDay(day); ctl.update(items, editing); }, [ctl, items, editing, resting, own, day]);
  // A tile that was just pinned, or that another app opened: once it is drawn and the Dashboard is on screen, bring it into sight.
  const show = store.pins.show.value, away = store.hiddenSince.value !== null;
  useEffect(() => { if (show && !away && store.pins.show.peek() === show && ctl.reveal(show.id)) store.pins.show.value = null; }, [show, away, items]);
  // "Show all": the tiles that waited fade in where they stand, since a tile's own transform is its place on the grid.
  const waited = useRef(aside);
  useLayoutEffect(() => {
    const was = waited.current;
    waited.current = aside;
    if (was.size && !editing && personActed()) for (const { id } of items) if (was.has(id) && !aside.has(id)) ctl.arrive(id);
  }, [ctl, aside]);
  const ed = editSignal.value;
  const edInst = ed ? all.find((i) => i.id === ed.id) : undefined;
  const frontOfTile = (inst: Instance) => (inst.stack ? fronts.get(inst.stack) : undefined);
  const editMod = useLazy(loadEditWidget, Boolean(ed && edInst));
  return (
    <>
      <ProjectHead store={store} />
      <DashCallScope store={store}>
      <div class={`grid${editing ? " editing" : ""}${doc.items.length ? "" : " empty-grid"}`} ref={box} role="list" aria-label="Widgets" data-mini-region="widgets" data-mini-region-label="Widgets">
        {items.map((inst, i) => <Card key={inst.id} inst={inst} ctl={ctl} index={i} total={items.length} why={frontOfTile(inst)?.why} auto={frontOfTile(inst)?.auto} all={frontOfTile(inst)?.all} />)}
        {!doc.items.length && <p class="grid-hint muted">Drag a widget here from the catalog, or press its Add button.</p>}
      </div>
      </DashCallScope>
      <TileMenu store={store} />
      {ed && edInst && editMod && <editMod.EditWidget inst={edInst} x={ed.x} y={ed.y} onClose={() => (editSignal.value = null)} />}
    </>
  );
}

/** Where the Edit widget popover opens for a button or a pointer. */
export function openEdit(id: string, at: { x: number; y: number }) { editSignal.value = { id, x: Math.max(8, at.x), y: Math.max(8, at.y) }; }

/** Look closer (Labs): open a tile large. A pressed button takes the focus first (not every browser gives it), so closing comes back to the tile. */
function lookCloser(id: string, button?: HTMLElement) {
  button?.focus({ preventScroll: true });
  modal.value = { t: "look", id };
}
/** A bare L typed in a tile, outside any field. A tile itself is no tab stop outside edit mode (tile-focus.test.ts); its buttons are. */
const isLookKey = (e: KeyboardEvent) => e.key.toLowerCase() === "l" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat && !e.isComposing && !e.defaultPrevented
  && !(e.target as HTMLElement).closest("input,textarea,select,[contenteditable],[role=textbox]");

const menuSpot = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return { x: r.right - TILE_MENU_WIDTH, y: r.bottom + 4 }; };
const SIZE_WORD = { s: "small", m: "medium", l: "large", xl: "extra large" } as const;

/** The icon in a tile's header chip. */
export function tileIcon(store: Store, inst: Instance): ComponentChildren {
  // What another app sent carries that app's icon, as the app's own widgets do.
  const from = pinOf(inst)?.from, icon = inst.ref.t === "builtin" ? builtinSpec(inst.ref.id)?.icon ?? "box" : "box";
  if (inst.ref.t === "builtin") return from ? <AppIcon src={store.host.appIconUrl(from)} size={16} fallback={icon} /> : <Icon name={icon} size={13} />;
  const decl = store.decl(inst);
  const custom = store.custom(inst);
  const url = decl?.icon ? (decl.icon.startsWith("http") ? decl.icon : store.host.appIconUrl(decl.appId)) : custom?.appId ? store.host.appIconUrl(custom.appId) : inst.ref.t === "action" || inst.ref.t === "app" ? store.host.appIconUrl(inst.ref.app) : undefined;
  return url ? <AppIcon src={url} size={16} /> : <Icon name="puzzle" size={13} />;
}

const Card = pure(function Card({ inst, ctl, index, total, why, auto = inst.id, all }: { inst: Instance; ctl: GridCtl; index: number; total: number; /** It is in front of a stack, and this is why. */ why?: Why; /** The tile its stack would show by itself. */ auto?: string; /** Its whole stack is loading, or empty. */ all?: "loading" | "empty" | "mixed" }) {
  const store = useStore();
  const editing = store.editing.value;
  const st = store.state(inst.id).value;
  const spec = inst.ref.t === "builtin" ? builtinSpec(inst.ref.id) : undefined;
  const bare = inst.ref.t === "builtin" && inst.ref.id === "greeting";
  const data = st.data as WidgetData | undefined;
  const pin = isPin(inst.ref);
  const title = chosenTitle(store, inst, (pin ? pinHeading(store, inst) : inst.title) ?? (inst.ref.t === "builtin" ? spec?.title : undefined) ?? (data && inst.ref.t !== "builtin" ? data.title : undefined) ?? store.titleOf(inst), data);
  const sizes = store.sizesOf(inst);
  const look = labOn(store.mine.value, "labsLookcloser") && !editing && canLook(inst.ref, st.data, redact(st.data, store.decl(inst)?.privacy).level, inst.size);
  const calm = editing ? undefined : calmMarks.value.get(inst.id); // Only what changed (Labs)
  const part = editing && store.dayParts.on ? store.dayParts.partOf(inst) : undefined; // A dashboard for each part of the day (Labs)
  const kept = store.projectTiles.keptOf(inst); // Only in one project: marked while editing, where every project's tiles show
  const keptWord = kept ? onlyInWords(kept.name) : undefined;
  const partWord = part ? PART_WORD[part] : part === null && !(editing && kept) ? "Always" : undefined;
  const mark = editing ? [partWord, partWord && keptWord ? keptWord.replace(/^O/, "o") : keptWord].filter(Boolean).join(", ") : "";
  // Widget stacks: the tiles that share this spot, and the strip that flips through them.
  const members = why ? membersOf(store, inst) : null;
  const stackAt = members ? members.findIndex((m) => m.id === inst.id) : -1;
  const cameIn = useRef(arrival(members ? inst.stack : undefined)).current;
  const gestures = useStackGestures(members && !editing ? (delta) => flipTo(store, members, inst, stackAt + delta, auto) : null);
  const label = `${title}${calm === "changed" ? ", changed" : ""}, ${SIZE_WORD[inst.size]}, ${index + 1} of ${total}${members ? `, in front of a stack of ${members.length}` : ""}${partWord ? `, shows ${part ? `in ${PART_IN[part]}` : "always"}` : ""}${keptWord ? `, ${keptWord.replace(/^O/, "o")}` : ""}${editing ? ". Arrow keys move it, Shift and arrow keys resize it, Delete removes it, the context menu key edits it." : ""}`;
  const act = useMemo<Actions>(() => ({ open: (t) => store.open(t), run: (a) => store.runAction(inst.id, a), runMany: (list) => store.runMany(inst.id, list) }), [store, inst.id]);
  const waiting = inst.ref.t === "builtin" ? waitingCount(inst.ref.id, st.data) : undefined;
  const count = pin ? pinCount(store, inst) : undefined;
  // The tile's own menu, outside edit mode: when it has something to send on, and always on what was pinned here and in a project.
  const hasMenu = !editing && !bare && (pin || !!members || canStack(store, inst) || !!sendable(store, inst) || canChooseTile(store, inst) || store.pages.several.value || (!!store.projectTiles.offered.value && !alwaysShown(inst.ref)));
  // Every widget in the spot is empty: the stack says so once. A tile flipped to by hand, or pinned, shows its own words.
  const own = tileView(store, inst, st, act);
  const view = members && all === "empty" && why !== "chosen" && why !== "pinned" && !editing ? { body: <StackEmpty store={store} members={members} /> } : own;
  const canEdit = !store.fixed.value;
  // While editing, a removed widget fades where it stood (styles.css, --exit) and the others then have somewhere to go.
  const tile = useRef<HTMLElement | null>(null);
  useExit(tile);
  // Nothing in it is read from anywhere, so there is nothing to refresh; a pinned thing that is follows its app by itself, and says so.
  const still = pin || (inst.ref.t === "builtin" && (inst.ref.id === "capture" || inst.ref.id === "countdown"));
  // Right click (Control-click) opens the tile's menu when it has one, else Edit widget, except on text fields and links, which keep the browser's own menu.
  const menu = (e: MouseEvent) => { if ((!canEdit && !hasMenu) || (e.target as HTMLElement).closest("input,textarea,select,a,[contenteditable]")) return; e.preventDefault(); if (hasMenu) openTileMenu(inst.id, { x: e.clientX, y: e.clientY }); else openEdit(inst.id, { x: e.clientX, y: e.clientY }); };
  return (
    <section
      class={`w${bare ? " bare" : ""}`} role="listitem" ref={(el) => { tile.current = el; ctl.register(inst.id, el); }} data-id={inst.id} data-look={look ? "" : undefined} data-menu={hasMenu && !still ? "" : undefined} data-calm={calm} data-kind={inst.ref.t === "builtin" ? inst.ref.id : inst.ref.t}
      data-stack={members ? String(members.length) : undefined} data-stack-in={cameIn} {...gestures}
      {...(inst.ref.t === "builtin" && inst.ref.id === "needs-you" ? NEEDS_YOU_REGION : {})}
      aria-roledescription={editing ? "movable widget" : undefined} aria-label={label} tabIndex={editing ? 0 : undefined}
      onPointerDown={(e) => {
        if (!editing) { store.writer?.press(inst.id); if (members) holdFront(inst); return; } // Dashboard that writes itself: a press means the widget is in use
        if (!(e.target as HTMLElement).closest("button,input,select,textarea,a,.rz")) ctl.beginDrag(e, inst.id);
      }}
      onKeyDown={(e) => {
        if (!editing && (e.key === "Enter" || e.key === " ")) store.writer?.press(inst.id);
        if (!editing && members) holdFront(inst);
        if (look && isLookKey(e)) { e.preventDefault(); lookCloser(inst.id); return; }
        if (!editing || e.target !== e.currentTarget) return;
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10") || e.key === "Enter") { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); openEdit(inst.id, { x: r.right - 300, y: r.top + 12 }); return; }
        ctl.key(e, inst.id);
      }}
      onContextMenu={menu}
    >
      <WidgetCard
        size={inst.size} title={title} icon={tileIcon(store, inst)} bare={bare}
        style={inst.style} preset={widgetPreset(inst.style?.preset)}
        data={view.data} body={view.body} act={view.act} slots={DASH_SLOTS} footer={view.footer}
        chipExtra={waiting || count || calm === "changed" ? <>{count && <span class="pin-count num">{count}</span>}{waiting ? <span class="wg-count">{waiting}<span class="sr"> waiting</span></span> : null}{calm === "changed" && <span class="calm-word">Changed</span>}</> : undefined}
        tools={!editing && !bare ? (
          <span class="wh-r">
            {st.busy && st.data !== undefined && <span class="wh-spin" aria-label="Refreshing"><Spinner size={10} /></span>}
            {st.at && !still && <span class="wh-when num" title={new Date(st.at).toLocaleString()}>{ago(st.at)}</span>}
            {!still && <IconButton icon="refresh" label={`Refresh ${title}`} onClick={() => store.refresh(inst.id)} size={14} />}
            {look && <ToolbarButton icon="search" iconSize={14} label={`Look closer at ${title}`} title="Look closer (L)" keyshortcuts="L" haspopup="dialog" onClick={(e) => lookCloser(inst.id, e.currentTarget as HTMLElement)} />}
            {hasMenu && <IconButton icon="more" label={`More for ${title}`} haspopup="menu" onClick={(e) => openTileMenu(inst.id, menuSpot(e.currentTarget as HTMLElement))} size={14} />}
          </span>
        ) : undefined}
      />
      {members && why && <StackBar store={store} inst={inst} members={members} why={why} auto={auto} />}
      {mark && <span class="dp-word" data-part={part ?? (kept ? "project" : "always")} aria-hidden="true">{mark}</span>}
      {editing && (
        <div class="wc" role="toolbar" aria-label={`Edit ${title}`}>
          <span class="sizes" role="group" aria-label="Size">
            {SIZES.filter((s) => sizes.includes(s)).map((s) => <button type="button" class="sz" aria-pressed={inst.size === s} aria-label={`Size ${s.toUpperCase()}`} onClick={() => { store.resize(inst.id, s); store.did(`${title}, size ${s.toUpperCase()}.`); }}>{s.toUpperCase()}</button>)}
          </span>
          <IconButton icon="more" label={`Edit widget ${title}`} haspopup="dialog" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); openEdit(inst.id, { x: r.right - 300, y: r.bottom + 6 }); }} size={14} />
          <IconButton icon="trash" label={`Remove ${title}`} onClick={() => ctl.remove(inst.id)} size={14} />
        </div>
      )}
      {editing && <span class="rz" role="presentation" onPointerDown={(e) => ctl.beginResize(e, inst.id)} title="Drag to resize"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M10 4L4 10M10 8L8 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none" /></svg></span>}
    </section>
  );
}, "Card");

const NOOP: Actions = { open: () => {}, run: async () => false };

/**
 * What a tile shows: `data` when the card composes it (an app or custom widget the audience may see in full, so the split layout
 * applies), else `body` (loading, a failure, a built-in, a pinned action, a redacted or glance body); and the state lines.
 */
export function tileView(store: Store, inst: Instance, st: WState, act: Actions, retry?: () => void): { data?: WgData; body?: ComponentChildren; footer?: ComponentChildren; act?: ReturnType<typeof kitActions> } {
  const doRetry = retry ?? (() => store.refresh(inst.id));
  // What it can touch: an area this tile needs was taken back. One calm line in place of Couldn't refresh and Retry.
  const taken = store.takenText(inst, st);
  if (taken && st.data === undefined) return { body: <Taken text={taken} open={() => store.openLibrary()} /> };
  // Its app is turned off: trying again would only say so again.
  const off = st.code === APP_OFF && st.status === "error" && inst.ref.t === "app" ? inst.ref.app : undefined;
  const fix = off ? { label: "Turn it on", run: () => store.openAppPage(off) } : { label: "Try again", run: doRetry };
  const footer = taken
    ? <WidgetStateLine icon="pause" tone="muted" text={taken} action={{ label: "Open in Library", short: "Open", onClick: () => store.openLibrary() }} />
    : <><StateLines st={st} retry={doRetry} fix={fix} diagnose={() => store.openDiagnostics()} /><ChoiceLine store={store} inst={inst} data={st.data as WidgetData | undefined} /></>;
  if (isPin(inst.ref)) return { body: <BuiltinView inst={inst} state={st} id={(inst.ref as { id: string }).id} /> }; // its copy stands until its app answers
  if (st.status === "loading" && st.data === undefined) return { body: st.late ? <Waiting text={st.late} /> : <WidgetSkeleton /> };
  if (st.status === "error" && st.data === undefined) return { body: <Failed message={st.error ?? "Something went wrong. Try again."} retry={fix.run} label={fix.label} /> };
  if (inst.ref.t === "builtin") return { body: <BuiltinView inst={inst} state={st} id={inst.ref.id} preview={inst.id === "preview"} />, footer };
  if (inst.ref.t === "action") return { body: <ActionTileView inst={inst} />, footer };
  const privacy = store.decl(inst)?.privacy;
  void audience.value; // subscribe: the redaction below reads the current audience, and a tile shown in full never mounts AudienceView
  const r = redact(st.data, privacy);
  if (r.level === "full") return { data: normalizeWidgetData(r.data ?? {}) as WgData, act: kitActions(r.interactive ? act : NOOP), footer };
  return { body: <AudienceView data={st.data as WidgetData} privacy={privacy} act={act} size={inst.size} />, footer };
}

function StateLines({ st, retry, fix, diagnose }: { st: WState; retry: () => void; /** What mends a read that failed. */ fix: { label: string; run: () => void }; diagnose: () => void }) {
  return (
    <>
      {st.host?.status === "stale" && st.status !== "error" && <WidgetStateLine icon="clock" text={st.host.updatedAt ? `Out of date. Last updated ${agoInline(st.host.updatedAt)}.` : "Out of date."} action={{ label: "Refresh", onClick: retry }} />}
      {st.host?.status === "error" && st.status !== "error" && <WidgetStateLine icon="warn" text={[st.host.reason, st.host.updatedAt ? ago(st.host.updatedAt) : ""].filter(Boolean).join(" · ")} action={{ label: "Try again", onClick: retry }} />}
      {st.host?.status === "paused" && <WidgetStateLine icon="pause" tone="muted" text={`${st.host.reason ?? "Paused: used too much"}. Resume it in Settings › Advanced › Diagnostics.`} action={{ label: "Open Diagnostics", short: "Open", onClick: diagnose }} />}
      {st.status === "error" && st.data !== undefined && <WidgetStateLine icon="warn" tone="danger" role="alert" text={st.code === APP_OFF ? st.error ?? "" : `Couldn't refresh: ${st.error}`} action={{ label: fix.label, onClick: fix.run }} />}
    </>
  );
}

/** What goes in a preview card (the old gallery, the Builder): skeleton, plain-words error, or the widget itself. */
export function Body({ inst, st, act, retry }: { inst: Instance; st: WState; act: Actions; retry?: () => void }) {
  const store = useStore();
  const v = tileView(store, inst, st, act, retry);
  return <>{v.body ?? <AudienceView data={st.data as WidgetData} privacy={store.decl(inst)?.privacy} act={act} size={inst.size} />}{v.footer}</>;
}

export function Loading() { return <WidgetSkeleton />; }

/** A tile that stopped asking because the person took back an area it needs, with nothing read before to show. */
export function Taken({ text, open }: { text: string; open: () => void }) {
  return (
    <div class="failed taken" role="status">
      <span class="e-ic"><Icon name="pause" size={16} /></span>
      <div class="e-tx">{text}</div>
      <button type="button" class="btn sm" onClick={open}>Open in Library</button>
    </div>
  );
}

/** An app whose first answer is taking long. Nothing is wrong and nothing is asked of the person: the tile reads again by itself. */
export function Waiting({ text }: { text: string }) {
  return (
    <div class="failed waiting" role="status">
      <span class="e-ic"><Icon name="clock" size={16} /></span>
      <div class="e-tx">{text}</div>
    </div>
  );
}

export function Failed({ message, retry, label = "Try again" }: { message: string; retry: () => void; label?: string }) {
  return (
    <div class="failed" role="alert">
      <span class="e-ic bad"><Icon name="warn" size={16} /></span>
      <div class="e-tx">{message}</div>
      <button type="button" class="btn sm" onClick={retry}>{label}</button>
    </div>
  );
}
