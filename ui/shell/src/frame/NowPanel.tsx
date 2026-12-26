// "Right now", opened from the top bar (docs/design/right-now.md): everything that runs, waits or comes up soon, each with what can be done
// about it, then what has just ended and a way to start a timer. The same panel turns into the list where the person chooses what the
// bar shows. State and presses: state/now.ts. Every entry is in the words its app gave it, redacted for whoever is looking.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, Popover, Segmented, Toggle, useKeepFocus, useListMotion, useScrollEdges } from "@mini/kit";
import { ISLAND_TIMER } from "@mini/sdk/island";
import { AppIcon } from "../pages/common/ui";
import { clock } from "../state/acrossDay";
import { announce } from "../state/announce";
import { appWords } from "../state/askWords";
import { whenText } from "../state/inboxLogic";
import {
  canPutAway, canTell, closeNow, forgetEnded, joinItem, nowCounts, nowEnded, nowList, nowOpen, nowPrefs, openEnded, openItem, pressItem, putAway, resetNow,
  setAppHidden, setGroupPlace, setGroupShown, setKept, setNow, tellRun, turnDown,
} from "../state/now";
import { BAR_MOST, GROUP_INFO, SOON_CHOICES, isDefault, summaryWords, type NowEnded, type NowGroup, type NowItem } from "../state/nowModel";
import { canStartTimers, startTimer } from "../state/reminderTimers";
import { startStopwatch, stopwatch } from "../state/stopwatch";
import { NowRing } from "./NowRing";
import { QuietCard, QuietLine, QuietSide } from "./NowQuiet";
import "./now.css";

export const NOW_WIDTH = 400;

/** The picture of an entry: its app, or the icon of what it is, with how far it is as a ring round it. */
function Lead({ x }: { x: NowItem }) {
  const icon = x.icon.startsWith("data:") ? <img src={x.icon} alt="" width={18} height={18} /> : <Icon name={x.icon} size={18} />;
  return (
    <span class="now-lead" data-tone={GROUP_INFO[x.group].tone}>
      <NowRing part={x.part} size={40} stroke={2.5}>
        {x.own || x.group === "next" || x.group === "timers" ? icon : <AppIcon appId={x.appId} name={x.appName} size={24} />}
      </NowRing>
    </span>
  );
}

/** What stands under an entry's name: whose it is, and what its app says more. */
function subWords(x: NowItem): string {
  if (x.group === "next" && x.at !== undefined) return [x.end ? `${clock(x.at)} to ${clock(x.end)}` : clock(x.at), x.sub].filter(Boolean).join(" · ");
  const app = x.own || x.title === x.appName ? "" : x.appName;
  return [app, x.stale ? "Out of date" : x.sub].filter(Boolean).join(" · ");
}

function MoreButton({ x, folded, onFold }: { x: NowItem; folded: boolean | null; onFold: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number; from: HTMLElement } | null>(null);
  const kept = nowPrefs.value.pins.includes(x.key), hidden = nowPrefs.value.hide.includes(x.appId);
  const go = (run: () => void) => () => { setAt(null); run(); };
  return (
    <>
      <IconButton icon="more" label={`More for ${x.title}`} haspopup="menu" expanded={!!at}
        onClick={(e) => { const el = e.currentTarget as HTMLElement, r = el.getBoundingClientRect(); setAt(at ? null : { x: r.right - 240, y: r.bottom + 4, from: el }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={240} label={`${x.title} options`} from={at.from} onClose={() => setAt(null)}>
          {folded !== null && <MenuItem icon="info" onClick={go(onFold)}>{folded ? "Show details" : "Hide details"}</MenuItem>}
          <MenuItem icon="pin" check={kept} onClick={go(() => setKept(x.key, !kept))}>Keep in the top bar</MenuItem>
          {!x.own && !kept && <MenuItem icon={hidden ? "eye" : "eyeoff"} onClick={go(() => setAppHidden(x.appId, !hidden))}>{hidden ? `Show ${x.appName} in the top bar` : `Hide ${x.appName} from the top bar`}</MenuItem>}
          {canPutAway(x) && <MenuItem icon="x" onClick={go(() => putAway(x))}>Take off, keep it running</MenuItem>}
        </Popover>
      )}
    </>
  );
}

/** One line to the Agent while it works. */
function Tell({ x, onDone }: { x: NowItem; onDone: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const send = async (e: Event) => {
    e.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    const ok = await tellRun(x, text);
    setBusy(false);
    if (!ok) return;
    announce("Sent. It takes it at its next step.");
    onDone();
  };
  return (
    <form class="now-tell" onSubmit={send} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(); } }}>
      <input ref={box} class="inp" value={text} aria-label={`Tell ${x.title} something`} placeholder="Add something, or change course" disabled={busy} onInput={(e) => setText(e.currentTarget.value)} />
      <Button size="sm" kind="primary" type="submit" disabled={busy || !text.trim()}>Send</Button>
    </form>
  );
}

function Row({ x }: { x: NowItem }) {
  const [open, setOpen] = useState(false), [tell, setTell] = useState(false), [busy, setBusy] = useState(false);
  const more = !!x.body || !!x.rows?.length, f = x.from, sub = subWords(x);
  const question = f.of === "request" && f.request.kind === "question";
  const buttons = f.of === "request" || x.join || x.buttons.length > 0 || canTell(x);
  return (
    <li class="now-row" data-flip-key={x.key} data-now-key={x.key} data-group={x.group} data-waits={x.waits ? "" : undefined} data-stale={x.stale ? "" : undefined}>
      <Lead x={x} />
      <button type="button" class="now-open" data-now-open="" aria-label={[f.of === "request" ? "Review" : "Open", [x.title, sub, x.short].filter(Boolean).join(", ")].join(" ")} onClick={() => openItem(x)}>
        <span class="now-t" dir="auto">{x.title}</span>
        {sub && <span class="now-s" dir="auto">{sub}</span>}
      </button>
      <span class="now-end">
        {x.short && x.group !== "apps" && <span class="now-n num" data-tint={x.tint}>{x.short}</span>}
        {f.of !== "request" && f.of !== "status" && <MoreButton x={x} folded={more ? !open : null} onFold={() => setOpen(!open)} />}
      </span>
      {x.group === "apps" && x.short && <p class="now-body">{x.short}</p>}
      {buttons && !tell && (
        <div class="now-acts">
          {f.of === "request" && <Button size="sm" kind="primary" onClick={() => openItem(x)}>{question ? "Answer" : "Review"}</Button>}
          {f.of === "request" && f.answer && <Button size="sm" disabled={busy} onClick={() => { setBusy(true); void turnDown(x).finally(() => setBusy(false)); }}>Decline</Button>}
          {x.join && <Button size="sm" kind="primary" icon="present" onClick={() => joinItem(x)}>Join</Button>}
          {canTell(x) && <Button size="sm" icon="chat" onClick={() => setTell(true)}>Tell it something</Button>}
          {x.buttons.map((b) => <Button key={b.id} size="sm" disabled={b.disabled} label={`${b.label}: ${x.title}`} onClick={() => pressItem(x, b.id)}>{b.label}</Button>)}
        </div>
      )}
      {tell && <Tell x={x} onDone={() => setTell(false)} />}
      {open && more && (
        <div class="now-body">
          {x.body && <p>{x.body}</p>}
          {x.rows?.map((r) => <div class="now-kv" key={r.label}><span>{r.label}</span><span>{r.value}</span></div>)}
        </div>
      )}
    </li>
  );
}

const ENDED_ICON = { done: "check", failed: "warn", stopped: "stop" } as const, ENDED_WORD = { done: "Finished", failed: "Did not finish", stopped: "Stopped" } as const;
function EndedRow({ e }: { e: NowEnded }) {
  return (
    <li class="now-old" data-flip-key={`old:${e.key}`} data-how={e.how}>
      <span class="now-old-i"><Icon name={ENDED_ICON[e.how]} size={14} /></span>
      <button type="button" class="now-open" data-now-open="" onClick={() => openEnded(e)}>
        <span class="now-t" dir="auto">{e.title}</span>
        <span class="now-s">{[`${ENDED_WORD[e.how]} ${whenText(e.at, Date.now()).replace("Yesterday", "yesterday")}`, e.title === e.appName || e.appId.startsWith("core") ? "" : e.appName].filter(Boolean).join(" · ")}</span>
      </button>
      <IconButton icon="x" label={`Remove ${e.title}`} onClick={() => forgetEnded(e.key)} />
    </li>
  );
}

function StartTimer() {
  if (!canStartTimers.value) return null;
  return (
    <div class="now-start" role="group" aria-label="Start a timer">
      <span class="now-start-t"><Icon name="clock" size={14} />Timer</span>
      {ISLAND_TIMER.minutes.map((m) => <Button key={m} size="sm" label={`${m} minute timer`} onClick={() => void startTimer(m)}>{m} min</Button>)}
      {!stopwatch.value && <Button size="sm" onClick={startStopwatch}>Stopwatch</Button>}
    </div>
  );
}

function Everything({ onChoose, onQuiet, onClose }: { onChoose: () => void; onQuiet: () => void; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null), sections = nowList.value, old = nowEnded.value, at = nowOpen.value?.at;
  const keys = [...sections.flatMap((s) => [`g:${s.group}`, ...s.items.map((x) => x.key)]), ...old.map((e) => `old:${e.key}`)];
  useScrollEdges(body, keys.length);
  useListMotion(body, keys);
  useKeepFocus(body); // a row that ends or is answered leaves the keyboard on the next one
  // Opened from an entry in the bar: that entry is in sight, has the keyboard and lights up for a moment.
  useLayoutEffect(() => {
    const row = at ? [...(body.current?.querySelectorAll<HTMLElement>("[data-now-key]") ?? [])].find((el) => el.dataset.nowKey === at) : undefined;
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    row.setAttribute("data-here", "");
    const t = setTimeout(() => row.querySelector<HTMLElement>("[data-now-open]")?.focus({ preventScroll: true }), 0), off = setTimeout(() => row.removeAttribute("data-here"), 1_600);
    return () => { clearTimeout(t); clearTimeout(off); };
  }, [at]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || (e.target as HTMLElement).closest("form")) return;
    const all = [...(body.current?.querySelectorAll<HTMLElement>("[data-now-open]") ?? [])].filter((el) => !el.closest("[data-exit]"));
    if (!all.length) return;
    e.preventDefault();
    const row = (document.activeElement as HTMLElement | null)?.closest("li"), i = row ? all.findIndex((el) => row.contains(el)) : -1;
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : e.key === "ArrowDown" ? Math.min(all.length - 1, i + 1) : Math.max(0, i < 0 ? all.length - 1 : i - 1);
    all[to]?.focus();
  };
  const counts = nowCounts.value;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons inside; the box itself takes no focus
    <div class="now" onKeyDown={onKeyDown as never}>
      <div class="now-head">
        <div class="now-title"><h2>Right now</h2><p role="status">{summaryWords(counts)}</p></div>
        <IconButton icon="sliders" label="Choose what the bar shows" onClick={onChoose} />
        <IconButton icon="x" label="Close" onClick={onClose} />
      </div>
      <QuietCard onMore={onQuiet} />
      <div ref={body} class="now-scroll mini-scroll-fade">
        {sections.length === 0 && old.length === 0 && (
          <div class="now-calm"><span class="now-calm-i"><Icon name="check" size={20} /></span><b>All quiet</b><p>Timers, downloads, calls, agents at work and your next event show up here.</p></div>
        )}
        {sections.map((s) => (
          <section key={s.group} class="now-sec" data-group={s.group} aria-label={GROUP_INFO[s.group].label}>
            <h3 class="now-h" data-flip-key={`g:${s.group}`}>{GROUP_INFO[s.group].label}{s.items.length > 1 && <span class="num">{s.items.length}</span>}</h3>
            <ul class="now-list">{s.items.map((x) => <Row key={x.key} x={x} />)}</ul>
          </section>
        ))}
        {old.length > 0 && (
          <section class="now-sec" aria-label="Just ended">
            <h3 class="now-h">Just ended<Button size="sm" kind="ghost" onClick={() => forgetEnded()}>Clear</Button></h3>
            <ul class="now-list is-old">{old.map((e) => <EndedRow key={e.key} e={e} />)}</ul>
          </section>
        )}
      </div>
      <StartTimer />
      <QuietLine onMore={onQuiet} />
    </div>
  );
}

// ---------------------------------------------------------------- what the bar shows

function Choose({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const p = nowPrefs.value, list = useRef<HTMLUListElement>(null), body = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<NowGroup | null>(null);
  useScrollEdges(body, p.order.length + p.hide.length);
  useListMotion(list, p.order);
  // A row that changes places is put elsewhere in the page, and what is put elsewhere loses the keyboard: its handle gets it back.
  const moved = useRef<NowGroup | null>(null);
  useLayoutEffect(() => {
    const grip = moved.current && list.current?.querySelector<HTMLElement>(`[data-flip-key="${moved.current}"] > .now-grip`);
    moved.current = null;
    if (!grip) return;
    grip.focus({ preventScroll: true });
    if (!drag) grip.scrollIntoView({ block: "nearest" });
  }, [p.order]);
  const move = (g: NowGroup, to: number) => {
    if (to < 0 || to >= p.order.length || p.order[to] === g) return;
    moved.current = g;
    setGroupPlace(g, to);
    announce(`${GROUP_INFO[g].label}, place ${to + 1} of ${p.order.length}`, { key: "now-place", coalesceMs: 200 });
  };
  // The place under the pointer: past the middle of a row is past that row. The rows' places are read as they stand, not as they slide.
  const over = (e: PointerEvent) => {
    const el = list.current;
    if (!drag || !el) return;
    const top = el.getBoundingClientRect().top, rows = [...el.children] as HTMLElement[];
    const y = e.clientY - top, at = p.order.indexOf(drag);
    const to = rows.findIndex((r) => y < r.offsetTop - el.offsetTop + r.offsetHeight);
    const goal = to < 0 ? rows.length - 1 : to, r = rows[goal];
    // A row must be more than half passed, or two rows of unequal height would change places back and forth.
    if (!r || goal === at) return;
    const mid = r.offsetTop - el.offsetTop + r.offsetHeight / 2;
    if (goal > at ? y > mid : y < mid) move(drag, goal);
  };
  return (
    <div class="now">
      <div class="now-head">
        <IconButton icon="left" label="Back" onClick={onBack} />
        <div class="now-title"><h2>What the bar shows</h2><p>The first in the list goes first</p></div>
        <IconButton icon="x" label="Close" onClick={onClose} />
      </div>
      <div ref={body} class="now-scroll mini-scroll-fade">
        {/* The list holds the pointer, not the handle: a handle that changes places with its row would let go of it. */}
        <ul ref={list} class="now-pick" aria-label="What the bar shows, in order" onPointerMove={over} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)} onLostPointerCapture={() => setDrag(null)}>
          {p.order.map((g, i) => {
            const info = GROUP_INFO[g], on = !p.off.includes(g);
            return (
              <li key={g} class="now-pick-row" data-flip-key={g} data-drag={drag === g ? "" : undefined} data-off={on ? undefined : ""}>
                <button type="button" class="now-grip" aria-label={`Move ${info.label}. Place ${i + 1} of ${p.order.length}. Use the up and down arrow keys`}
                  onKeyDown={(e) => { const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? p.order.length - 1 : null; if (to !== null) { e.preventDefault(); e.stopPropagation(); move(g, to); } }}
                  onPointerDown={(e) => { if (e.button !== 0) return; try { list.current?.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ } setDrag(g); }}>
                  <Icon name="grip" size={16} />
                </button>
                <span class="now-lead is-small" data-tone={info.tone} aria-hidden="true"><Icon name={info.icon} size={16} /></span>
                <span class="now-pick-t"><b>{info.label}</b><span>{info.sub}</span></span>
                <Toggle label={`Show ${info.label} in the bar`} on={on} onChange={(v) => setGroupShown(g, v)} />
              </li>
            );
          })}
        </ul>
        <div class="now-opts">
          <div class="now-opt"><span>At once, at most</span><Segmented<string> kind="choice" label="How many the bar shows at once" value={String(p.most)} onChange={(v) => setNow({ most: Number(v) })} items={Array.from({ length: BAR_MOST }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} /></div>
          <div class="now-opt"><span>Show</span><Segmented<"words" | "icons"> kind="choice" label="Show icons with or without words" value={p.icons ? "icons" : "words"} onChange={(v) => setNow({ icons: v === "icons" })} items={[{ value: "words", label: "Icon and words" }, { value: "icons", label: "Icon only" }]} /></div>
          {!p.off.includes("next") && <div class="now-opt"><span>Coming up, from</span><Segmented<string> kind="choice" label="How long before it starts" value={String(p.soon)} onChange={(v) => setNow({ soon: Number(v) })} items={SOON_CHOICES.map((m) => ({ value: String(m), label: m === 60 ? "1 hour" : `${m} min` }))} /></div>}
        </div>
        {p.hide.length > 0 && (
          <section class="now-sec" aria-label="Apps kept out of the bar">
            <h3 class="now-h">Apps kept out of the bar</h3>
            <ul class="now-list is-old">{p.hide.map((id) => (
              <li class="now-old" key={id}><AppIcon appId={id} name={appWords(id)} size={18} /><span class="now-t now-hid">{appWords(id)}</span><Button size="sm" label={`Show ${appWords(id)} again`} onClick={() => setAppHidden(id, false)}>Show again</Button></li>
            ))}</ul>
          </section>
        )}
      </div>
      <div class="now-foot"><Button size="sm" kind="ghost" disabled={isDefault(p)} onClick={resetNow}>Reset to default</Button><Button size="sm" kind="primary" onClick={onBack}>Done</Button></div>
    </div>
  );
}

type Side = "all" | "choose" | "quiet";
const sideOf = (how: { choose?: boolean; quiet?: boolean } | null): Side => (how?.choose ? "choose" : how?.quiet ? "quiet" : "all");
export function NowPanel({ onClose = closeNow }: { onClose?: () => void }) {
  const [side, setSide] = useState<Side>(sideOf(nowOpen.peek()));
  const asked = nowOpen.value;
  useEffect(() => { if (sideOf(asked) !== "all") setSide(sideOf(asked)); }, [asked]);
  const box = useRef<HTMLDivElement>(null), first = useRef(true);
  // The other side of the panel takes the keyboard to its first control, so it is never left on a button that went.
  useEffect(() => { if (first.current) { first.current = false; return; } box.current?.querySelector<HTMLElement>("button")?.focus(); }, [side]);
  const back = () => setSide("all");
  return (
    <div ref={box} class="now-box" key={side}>
      {side === "choose" ? <Choose onBack={back} onClose={onClose} /> : side === "quiet" ? <QuietSide onBack={back} onClose={onClose} />
        : <Everything onChoose={() => setSide("choose")} onQuiet={() => setSide("quiet")} onClose={onClose} />}
    </div>
  );
}
