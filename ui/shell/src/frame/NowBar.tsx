// "Right now" in the top bar (docs/design/right-now.md): what runs, waits or comes up soon, by the person's own choice and order, and one
// button that opens all of it (NowPanel.tsx). It took the place of the bar's single status slot and of Controls › Now. The entry the
// island in the middle says already is left out, so nothing is said twice. With nothing to say the button rests until the bar is
// hovered or focused, as the bell does.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover, useBump, useListMotion } from "@mini/kit";
import { appCommand } from "./appCommand";
import { returnFocus } from "./focusReturn";
import { BAND_ICON } from "./PaneCount";
import { TipButton } from "./TipButton";
import { NowPanel, NOW_WIDTH } from "./NowPanel";
import { NowRing } from "./NowRing";
import { closeNow, nowBar, nowCounts, nowMore, nowOpen, nowPrefs, nowQuiet, openItem, openNow, pressItem, quietLeft, setAppHidden, setKept, wireNow } from "../state/now";
import { barFaces, buttonWords, itemWords, type NowItem } from "../state/nowModel";
import { quietLog, quietNow, quietRun } from "../state/quietHour";
import "./intents.css";
import "./now.css";

/** How many of these buttons are drawn; with none, NowLone shows the panel by itself. */
let buttons = 0;

/** An entry's place in the bar: its ring or icon, and the few characters that matter. */
function Face({ x }: { x: NowItem }) {
  const icon = x.icon.startsWith("data:") ? <img class="tb-st-img" src={x.icon} alt="" aria-hidden="true" /> : <Icon name={x.icon} size={BAND_ICON} />;
  return x.part === undefined ? icon : <NowRing part={x.part} size={20} stroke={2}><Icon name={x.icon.startsWith("data:") ? "box" : x.icon} size={10} /></NowRing>;
}
/** What stands beside the icon: the time, the percent or the state, and for the rest its name. */
const faceWords = (x: NowItem): string => (x.group === "apps" ? x.short : x.group === "next" ? x.title : x.short || x.title);
/** When something coming up starts: apart from its name, so a long name is cut and never the time. */
const faceWhen = (x: NowItem): string => (x.group !== "next" ? "" : x.short === "Now" ? "now" : x.short);

function ItemMenu({ x, at, onClose }: { x: NowItem; at: { x: number; y: number }; onClose: () => void }) {
  const kept = nowPrefs.value.pins.includes(x.key), go = (run: () => void) => () => { onClose(); run(); };
  return (
    <Popover x={at.x} y={at.y} width={250} label={`${x.title} options`} onClose={onClose}>
      {x.buttons.map((b) => <MenuItem key={b.id} disabled={b.disabled} onClick={go(() => pressItem(x, b.id))}>{b.label}</MenuItem>)}
      {x.group !== "apps" && <MenuItem icon="popout" onClick={go(() => openItem(x))}>{`Open ${x.own ? "it" : x.appName}`}</MenuItem>}
      {(x.buttons.length > 0 || x.group !== "apps") && <MenuSep />}
      {x.group !== "apps" && <MenuItem icon="pin" check={kept} onClick={go(() => setKept(x.key, !kept))}>Keep in the top bar</MenuItem>}
      {!x.own && !kept && <MenuItem icon="eyeoff" onClick={go(() => setAppHidden(x.appId, true))}>{`Hide ${x.appName} from the top bar`}</MenuItem>}
      <MenuItem icon="sliders" onClick={go(() => openNow({ choose: true }))}>Choose what the bar shows…</MenuItem>
    </Popover>
  );
}

/** Half of the least the island in the middle keeps, and the button of this group with its gaps. */
const ISLAND_HALF = 120, BUTTON_W = 48;
/** The px the entries may take: from the island to the right edge, less what else stands on that side. The entries' own width is not in it,
 *  so what is shown never changes what fits. */
function useRoom(group: RefObject<HTMLDivElement>): number {
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const el = group.current, side = el?.closest<HTMLElement>(".tb-right"), band = el?.closest<HTMLElement>(".topband");
    if (!el || !side || !band || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const b = band.getBoundingClientRect(), s = side.getBoundingClientRect();
      if (b.width > 0) setRoom(Math.max(0, Math.round(s.right - (b.left + b.width / 2) - ISLAND_HALF - (s.width - el.getBoundingClientRect().width) - BUTTON_W)));
    };
    const seen = new ResizeObserver(measure);
    seen.observe(band); seen.observe(side); measure();
    return () => seen.disconnect();
  }, []);
  return room;
}

/** Quiet time is on, and for how long yet: it stands in the bar for as long as it runs, whatever the person chose for the rest. */
function QuietMark() {
  const run = quietRun.value;
  if (!run) return null;
  const held = quietLog.value.filter((e) => e.outcome === "held").length, left = quietLeft(run.endsAt - quietNow.value);
  const words = `Quiet time, ${left} left${held ? `, ${held} held back` : ""}`;
  return (
    <TipButton class="tb-st tb-quiet nodrag" data-testid="quiet-mark" aria-label={words} tip={words} aria-haspopup="dialog" aria-expanded={!!nowOpen.value} onClick={() => openNow()}>
      <Icon name="moon" size={BAND_ICON} /><span class="tb-st-t">{left}</span>
    </TipButton>
  );
}

export function NowBar({ taken }: { /** How many places something more pressing in the bar has (offline, an update). */ taken: number }) {
  useEffect(() => { wireNow(); buttons += 1; return () => { buttons -= 1; }; }, []);
  const btn = useRef<HTMLButtonElement | null>(null), count = useRef<HTMLSpanElement>(null), group = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const [status, setStatus] = useState<{ x: number; y: number; key: string } | null>(null);
  const room = useRoom(group), all = nowBar(taken), faces = barFaces(all, room, nowPrefs.value.icons), shown = all.slice(0, faces.length);
  const more = nowMore(shown), open = nowOpen.value;
  const words = buttonWords(nowCounts.value);
  useBump(count, more);
  // One that ends fades where it stood, and the others close up.
  useListMotion(group, shown.map((x) => x.key));
  const [place, setPlace] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    setPlace({ x: Math.max(8, Math.min(r.right - NOW_WIDTH, window.innerWidth - NOW_WIDTH - 8)), y: r.bottom + 6 });
  }, [!open]);
  const close = () => { closeNow(); queueMicrotask(() => returnFocus(btn.current)); };
  const press = (x: NowItem, el: HTMLElement) => {
    const f = x.from;
    // An app's own item goes on doing what its app says (CONTRACT § 5): its menu, or its click.
    if (f.of !== "status") { openNow({ at: x.key }); return; }
    if (!x.buttons.length) { void appCommand(x.appId, "status.click", {}); return; }
    const r = el.getBoundingClientRect();
    setStatus({ x: r.right - 240, y: r.bottom + 6, key: x.key });
  };
  const menuOf = menu && shown.find((x) => x.key === menu.key), statusOf = status && shown.find((x) => x.key === status.key);
  const showMenu = (x: NowItem, el: HTMLElement) => { const r = el.getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 250), y: r.bottom + 6, key: x.key }); };
  return (
    <>
      <QuietMark />
      <div ref={group} class="tb-status nodrag" role="group" aria-label="Status" data-mini-region="shell.topband.status" data-mini-region-label="Status">
        {shown.map((x, i) => {
          const own = x.from.of === "status", said = itemWords(x);
          return (
            <TipButton key={x.key} class="tb-st tb-now-it" data-flip-key={x.key} data-now={x.group} data-tint={x.tint} data-waits={x.waits ? "" : undefined}
              aria-label={said} tip={x.sub && !own ? `${said}. ${x.sub}` : said} aria-keyshortcuts="Shift+F10"
              aria-haspopup={own ? (x.buttons.length ? "menu" : undefined) : "dialog"} aria-expanded={own ? (x.buttons.length ? status?.key === x.key : undefined) : open?.at === x.key}
              onClick={(e) => press(x, e.currentTarget as HTMLElement)}
              onContextMenu={(e) => { e.preventDefault(); showMenu(x, e.currentTarget as HTMLElement); }}
              onKeyDown={(e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); e.stopPropagation(); showMenu(x, e.currentTarget as HTMLElement); } }}>
              <Face x={x} />
              {faces[i] === "words" && faceWords(x) && <span class="tb-st-t">{faceWords(x)}</span>}
              {faces[i] !== "icon" && faceWhen(x) && <span class="tb-now-when num">{` ${faceWhen(x)}`}</span>}
            </TipButton>
          );
        })}
        <TipButton btnRef={(el) => { btn.current = el; }} class="ib tb-now" data-testid="now-button" data-rest={nowQuiet.value && !open ? "hover" : undefined}
          aria-label={more ? `${words}. ${more} more` : words} tip={words} aria-haspopup="dialog" aria-expanded={!!open} onClick={() => (open ? close() : openNow())}>
          <Icon name="pulse" size={BAND_ICON} />
          {more > 0 && <span ref={count} class="quiet-n">{more}</span>}
        </TipButton>
      </div>
      {menu && menuOf && <ItemMenu x={menuOf} at={menu} onClose={() => setMenu(null)} />}
      {status && statusOf && (
        <Popover x={status.x} y={status.y} width={240} label="Status" onClose={() => setStatus(null)}>
          {statusOf.buttons.map((b) => <MenuItem key={b.id} onClick={() => { setStatus(null); pressItem(statusOf, b.id); }}>{b.label}</MenuItem>)}
        </Popover>
      )}
      {open && place.y > 0 && <Popover x={place.x} y={place.y} width={NOW_WIDTH} role="dialog" label="Right now" modal ownPlace onClose={close}><NowPanel onClose={close} /></Popover>}
    </>
  );
}

/** A look that draws no top bar has no button for it: the command still opens the panel, in the corner. */
export function NowLone() {
  useEffect(() => { wireNow(); }, []);
  if (!nowOpen.value || buttons > 0) return null;
  return <Popover x={Math.max(8, window.innerWidth - NOW_WIDTH - 8)} y={48} width={NOW_WIDTH} role="dialog" label="Right now" modal ownPlace onClose={closeNow}><NowPanel onClose={closeNow} /></Popover>;
}
