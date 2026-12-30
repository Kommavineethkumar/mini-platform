// Widgets placed in the top bar (docs/design/app-kinds.md §§ 7.0, 7.4; AK8): compact chips next to the action strip, added from the Widget
// Gallery ("Add to top bar"). A chip is an icon and at most 24 characters, drawn from the widget's `glance` after the shared redaction
// function (`surface: "topbar"`, so never more than a glance, whoever is looking). No app frame opens for it. Nothing is drawn while
// Mini is locked, like the action strip. One tab stop for the group; arrow keys, Home and End move inside; a press opens the widget in a
// card under the chip (TopbarPeek.tsx), with its rows, buttons and "Open <app>"; the context-menu key (or Shift+F10, or a right click)
// opens "Open" and "Remove from top bar". A chip that is not fresh says so in words (its name and tooltip), and an error also
// trades its icon for the warning glyph, so dimming never carries the state alone.
import { useEffect, useRef, useState } from "preact/hooks";
import { countedDown, Icon, MenuItem, Popover, ticksOf, useListMotion, useTicks } from "@mini/kit";
import { WidgetIcon } from "./widgetIcon";
import { openCore } from "../state/store";
import { lockedNow } from "../state/audience";
import { audienceFilter } from "../state/widgetAudience";
import { coverAgain, isCovered, showForNow } from "../state/widgetsCovered";
import { appById, openWidgetTarget, topbarWidgets, unwatchWidgets, watchWidgets, widgetStates, wireWidgets } from "../state/widgets";
import { removeFromTopbarWithUndo } from "../state/widgetsOff";
import { instanceKey, oldWords, topbarChip, type SidebarWidget } from "../state/widgetsModel";
import { homeWidgetMenu } from "../state/homeWidgetsStore";
import { isKept, keepOffered, keepToggle } from "../state/keptWidgets";
import { canChoose, openChoices, titleWithChoice } from "../state/widgetOptions";
import { takenChipNote, widgetTakenBy } from "../state/widgetsTaken";
import "./intents.css";
import "./topbarActions.css";
import { CopyWidgetText } from "./CopyWidgetText";
import { BAND_ICON } from "./PaneCount";
import { TipButton } from "./TipButton";
import { PEEK_WIDTH, TopbarPeek } from "./TopbarPeek";

const HOLDER = "topbar";
/** The words for a chip that is not fresh. "taken" carries its own note (takenChipNote), which says why. */
const STATE_WORD: Partial<Record<string, string>> = { stale: "out of date", paused: "paused", error: "could not refresh" };

export function TopbarWidgets({ visible }: { visible: boolean }) {
  useEffect(() => { wireWidgets(); }, []);
  // One list for the whole device: a widget of an app that is not installed in this workspace is not asked for (S-06).
  const list = topbarWidgets.value.filter((w) => appById.value.has(w.app));
  const locked = lockedNow.value;
  const sig = locked || !visible ? "" : list.map((w) => instanceKey(w.app, w.widget, w.input)).join("|");
  // Tell the host which widgets are on screen: nothing refreshes for a hidden or locked top bar.
  useEffect(() => {
    if (!sig) { void unwatchWidgets(HOLDER); return; }
    void watchWidgets(HOLDER, list.map((w) => ({ app: w.app, widget: w.widget, input: w.input })));
    return () => { void unwatchWidgets(HOLDER); };
  }, [sig]);
  const [cur, setCur] = useState<string>();
  const [menu, setMenu] = useState<{ x: number; y: number; w: SidebarWidget; title: string } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [peek, setPeek] = useState<{ x: number; y: number; id: string } | null>(null);
  const now = Date.now();
  const ends: number[] = [];
  const chips = locked || !visible ? [] : list.flatMap((w) => {
    const app = appById.value.get(w.app);
    const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
    const key = instanceKey(w.app, w.widget, w.input), st = widgetStates.value[key];
    if (!app || !def || !st || st.status === "off" || !st.data) return [];
    if (isCovered(key)) return [{ w, def, chip: { label: `${def.title}, covered`, icon: undefined, text: undefined, tint: undefined }, state: "ok", note: "", old: "" }];
    ends.push(...ticksOf(st.data));
    const chip = topbarChip(audienceFilter(countedDown(st.data, now), def.privacy, "topbar", key), def.title);
    // Round one hundred and nine: stopped because an area it needs was taken back; the chip keeps what it last showed.
    const taken = widgetTakenBy(w);
    return chip ? [{ w, def, chip, state: taken ? "taken" : st.status, note: taken ? takenChipNote(taken) : "", old: oldWords(st, now) }] : [];
  });
  useTicks(ends);
  const peeked = peek && chips.find(({ w }) => w.id === peek.id)?.w;
  // A chip that goes (Mini locked, the bar covered, the widget taken off) takes its card and menu with it: neither comes back by itself.
  const gone = !chips.length || !!(peek && !peeked);
  useEffect(() => { if (gone) { setPeek(null); setMenu(null); } }, [gone]);
  // A covered one that was pressed says what it does while its card is open.
  const peekKey = peeked && instanceKey(peeked.app, peeked.widget, peeked.input);
  useEffect(() => (peekKey ? () => coverAgain(peekKey) : undefined), [peekKey]);
  // A chip taken off fades where it stood and the others close up; one put back finds its place again.
  useListMotion(bar, chips.map(({ w }) => w.id));
  if (!chips.length) return null;
  const home = menu && homeWidgetMenu(menu.w);
  const at = Math.max(0, chips.findIndex(({ w }) => w.id === cur));

  const openMenu = (el: HTMLElement, w: SidebarWidget, title: string) => { const r = el.getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 6, w, title }); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!(e.target instanceof HTMLButtonElement)) return;
    const all = [...(bar.current?.querySelectorAll<HTMLButtonElement>("button[data-tbwg]") ?? [])];
    // A refresh can hide a preceding chip without moving the focused one.
    const from = all.indexOf(e.target);
    if (from < 0) return;
    const to = e.key === "ArrowRight" ? from + 1 : e.key === "ArrowLeft" ? from - 1
      : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    all[(to + all.length) % all.length]?.focus();
  };

  return (
    <div ref={bar} class="tb-wgs nodrag" role="toolbar" aria-label="Widgets" data-testid="topbar-widgets" onKeyDown={onKeyDown as never}>
      {chips.map(({ w, def, chip, state, note, old }, i) => {
        const word = STATE_WORD[state];
        const name = `${chip.label}${note || (word ? ` (${word}${old && `, from ${old}`})` : "")}`;
        return (
          <TipButton key={w.id} class="tb-st tb-wg tb-chip" data-flip-key={w.id} data-tbwg={w.id} data-widget={`${w.app}/${w.widget}`} data-tint={chip.tint} data-state={state === "ok" ? undefined : state}
            aria-label={name} tip={name} aria-keyshortcuts="Shift+F10" tabIndex={i === at ? 0 : -1} onFocus={() => setCur(w.id)}
            aria-haspopup="dialog" aria-expanded={peek?.id === w.id}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPeek({ x: Math.max(8, r.right - PEEK_WIDTH), y: r.bottom + 6, id: w.id }); showForNow(instanceKey(w.app, w.widget, w.input)); }}
            onContextMenu={(e) => { e.preventDefault(); openMenu(e.currentTarget as HTMLElement, w, def.title); }}
            onKeyDown={(e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); e.stopPropagation(); openMenu(e.currentTarget as HTMLElement, w, def.title); } }}>
            {/* With nothing to glance at now (an empty list) and no icon of its own, the app's icon stands for it: the chip was a blank pill. */}
            {state === "error" ? <Icon name="warn" size={BAND_ICON} /> : chip.icon ? <Icon name={chip.icon} size={BAND_ICON} /> : <WidgetIcon app={w.app} widget={w.widget} size={16} />}
            {chip.text && <span class="tb-st-t">{chip.text}</span>}
          </TipButton>
        );
      })}
      {peek && peeked && <TopbarPeek key={peek.id} w={peeked} at={peek} onClose={() => setPeek(null)} />}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label={`${menu.title} options`} onClose={() => setMenu(null)}>
          <MenuItem icon="grid" onClick={() => { const m = menu; setMenu(null); openWidgetTarget({ app: m.w.app }); }}>Open {appById.value.get(menu.w.app)?.manifest.name ?? "app"}</MenuItem>
          {canChoose(menu.w) && <MenuItem icon="sliders" onClick={() => { const m = menu; setMenu(null); openChoices("topbar", m.w.id); }}>Choose what it shows…</MenuItem>}
          {home && <MenuItem icon="star" disabled={!!home.why} sub={home.why} onClick={() => { setMenu(null); home.run(); }}>{home.words}</MenuItem>}
          {keepOffered.value && <MenuItem icon="pin" check={isKept(menu.w)} onClick={() => { const m = menu; setMenu(null); keepToggle(m.w); }}>Keep on screen</MenuItem>}
          <CopyWidgetText w={menu.w} title={titleWithChoice(menu.w, menu.title)} onDone={() => setMenu(null)} />
          <MenuItem icon="layers" onClick={() => { setMenu(null); openCore("widgets"); }}>Widget gallery</MenuItem>
          <MenuItem icon="trash" onClick={() => { const m = menu; setMenu(null); removeFromTopbarWithUndo(m.w.id); }}>Remove from top bar</MenuItem>
        </Popover>
      )}
    </div>
  );
}
