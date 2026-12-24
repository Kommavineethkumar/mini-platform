// Where the agent stops and asks, on its own chat's board (Live board, Labs; part of useTune.tsx). A stop point is a small barrier on a
// cable: point at the cable and a dot shows, press it and the barrier is down in front of the next card; press the barrier and it is gone.
// The tray lists the same cables for the keyboard and a finger, and holds the amount at which a task stops and asks.
import { gateSvg } from "@mini/boardkit";
import { Icon, IconButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ConnectorPath } from "./connector";
import type { LiveFilm } from "./film";
import type { ShapeId } from "./model";
import { MAX_GATES, SPEND, type RunGate, type RunNow } from "./run";
import { cableAt, dollars, nextAmount, readAmount, spotOn } from "./stops";
import type { Viewport } from "./tools";
import type { Pt } from "./transform";

export type StopAsk = { gate: { from: string; to: string; title: string; on: boolean } } | { spendAt: number | null };
export interface StopsHost {
  film: LiveFilm | null;
  now: RunNow | undefined;
  going: boolean;
  vp: Viewport;
  stage: { current: HTMLElement | null };
  path(id: ShapeId): ConnectorPath | undefined;
  title(id: ShapeId): string | undefined;
  see(): void;
  tell(text: string): void;
  leave(): void;
  /** Its tray is open: every cable shows its dot. */
  open: boolean;
  ask(what: StopAsk): void;
  sent: readonly object[];
}
export interface StopsView { /** This run can be held, or its cost is known. */ can: boolean; body: ComponentChildren; layer: ComponentChildren }

/** How near the pointer has to be to a cable, in pixels. */
const REACH = 16;
/** An amount set with the buttons is sent once they rest. */
export const AMOUNT_REST_MS = 600;
const ART: Record<RunGate["state"], string> = Object.fromEntries((["shut", "asking", "open"] as const).map((s) => [s, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(gateSvg(s))}`])) as never;
const id = (g: { from: string; to: string }): string => `${g.from}>${g.to}`;
const SAYS: Record<RunGate["state"], string> = { shut: "Stops here", asking: "Waits for you", open: "Let past" };

const isGate = (w: object): w is Extract<StopAsk, { gate: unknown }> => "gate" in w;

export function useStops(host: StopsHost): StopsView {
  const live = useRef(host);
  live.current = host;
  const { film, now, going, vp } = host, told = film ? now?.gates : undefined, can = !!told, spend = film ? now?.spend : undefined, task = film?.task;
  const [near, setNear] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [amount, setAmount] = useState<number | null | undefined>(undefined);
  const rest = useRef<ReturnType<typeof setTimeout>>(), spots = useRef(new Map<string, Pt>());
  useEffect(() => { clearTimeout(rest.current); setTyped(null); setAmount(undefined); setNear(null); }, [task]);
  useEffect(() => () => clearTimeout(rest.current), []);

  // What was asked for shows at once; the run's own word replaces it.
  const wished = new Map(host.sent.flatMap((w) => (isGate(w) ? [[id(w.gate), w.gate] as const] : [])));
  const state = (key: string): RunGate["state"] | null => { const w = wished.get(key), t = told?.find((g) => id(g) === key)?.state; return w ? (w.on ? (t === "asking" ? "asking" : "shut") : null) : t ?? null; };
  const name = (card: string): string => (film && host.title(film.shapes[card])?.trim().slice(0, 200)) || card;
  const cables = !can || !film ? [] : (film.cables ?? []).flatMap((c) => { const path = host.path(c.shape); return path ? [{ ...c, key: id(c), path }] : []; });
  /** Still down, and its cable is not on this board: from an earlier task of the chat, or the card was drawn anew. It holds all the same. */
  const loose = (told ?? []).filter((g) => g.state !== "open" && state(id(g)) !== null && !cables.some((c) => c.key === id(g))).map((g) => ({ ...g, key: id(g) }));
  const down = cables.filter((c) => state(c.key) === "shut" || state(c.key) === "asking").length + loose.length;
  const turn = (c: { from: string; to: string; key: string; title?: string }) => {
    const was = state(c.key), called = c.title ?? name(c.to);
    if (was === "asking") { live.current.see(); return; }
    if (was === null && down >= MAX_GATES) { live.current.tell(`I can keep ${MAX_GATES} stop points. Take one off first.`); return; }
    live.current.ask({ gate: { from: c.from, to: c.to, title: called, on: was === null } });
    live.current.tell(was === null ? (going ? `I'll stop before ${called} and ask you.` : `In the next task I'll stop before ${called} and ask you.`) : was === "open" ? "Cleared." : `I won't stop before ${called}.`);
  };

  // The board is painted, so the pointer is measured against the cables' lines.
  const lines = useRef(cables);
  lines.current = cables;
  useEffect(() => {
    const el = host.stage.current;
    if (!el || !can) return;
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch" || e.buttons) return;
      if (e.target instanceof Element && e.target.closest(".stop-point")) return;
      const box = el.getBoundingClientRect(), { vp: v } = live.current, off = e.target instanceof Element && !!e.target.closest(".board-dock, .run-ask, [role=toolbar], [role=menu], [role=dialog]");
      setNear(off ? null : cableAt(lines.current, { x: (e.clientX - box.left) / v.zoom + v.x, y: (e.clientY - box.top) / v.zoom + v.y }, REACH / v.zoom)?.key ?? null);
    };
    const out = () => setNear(null);
    el.addEventListener("pointermove", over); el.addEventListener("pointerleave", out);
    return () => { el.removeEventListener("pointermove", over); el.removeEventListener("pointerleave", out); };
  }, [can, host.stage.current]);

  // ---- the amount
  const wish = [...host.sent].reverse().find((w): w is { spendAt: number | null } => "spendAt" in w), limit = amount !== undefined ? amount ?? undefined : wish ? wish.spendAt ?? undefined : spend?.at;
  // A run that has just been heard from says it itself.
  useEffect(() => { if (amount !== undefined && !wish && (spend?.at ?? null) === amount) setAmount(undefined); }, [spend?.at, !!wish, amount]);
  const send = (to: number | null) => { clearTimeout(rest.current); setTyped(null); setAmount(undefined); if (to !== (wish ? wish.spendAt : spend?.at ?? null)) live.current.ask({ spendAt: to }); };
  const step = (way: 1 | -1) => {
    const to = nextAmount(limit, way, spend?.usd ?? 0);
    setTyped(null); setAmount(to); clearTimeout(rest.current);
    rest.current = setTimeout(() => send(to), AMOUNT_REST_MS);
  };
  const settle = () => {
    if (typed === null) return;
    const to = readAmount(typed);
    if (to === null) { live.current.tell(typed.trim() ? `I can stop at any amount from ${dollars(SPEND.min)} to ${dollars(SPEND.max)}.` : "Press No limit if I shouldn't stop at an amount."); setTyped(null); return; }
    send(to);
  };

  const used = spend && limit ? Math.min(100, spend.usd / limit * 100) : 0;
  const body = <>
    {spend && <div class="stop-spend">
      <div class="tune-row"><b>Spending</b><span>{spend.about && spend.usd >= 0.01 ? "About " : ""}{dollars(spend.usd)} {going ? "so far" : "for this task"}</span>
        {limit !== undefined && <button type="button" class="dock-mode" onClick={() => send(null)}>No limit</button>}</div>
      <div class="tune-line stop-line" aria-hidden="true"><i data-near={used >= 80 ? "" : undefined} style={{ width: `${used}%` }} /></div>
      <form class="tune-row stop-amount" onSubmit={(e) => { e.preventDefault(); settle(); }}><span>{going ? "Stop and ask me at" : "In the next task, stop and ask me at"}</span>
        <IconButton icon="minus" label="A lower amount" disabled={limit === undefined || limit <= SPEND.min} onClick={() => step(-1)} />
        <input inputMode="decimal" aria-label="Amount in US dollars at which it stops and asks" value={typed ?? (limit === undefined ? "" : dollars(limit))} placeholder="No limit" autocomplete="off" onInput={(e) => { clearTimeout(rest.current); setTyped(e.currentTarget.value); }} onBlur={settle} />
        <IconButton icon="plus" label="A higher amount" disabled={limit !== undefined && limit >= SPEND.max} onClick={() => step(1)} />
      </form>
    </div>}
    {can && <div class="stop-list">
      <div class="tune-row"><b>Stop points</b><span>{cables.length ? "Press a cable on the board, or choose one here" : "There are no cables on the board yet"}</span></div>
      {cables.length + loose.length > 0 && <ul>{loose.map((g) => <li key={`loose:${g.key}`}>
        <button type="button" class="stop-row" aria-pressed={true} aria-label={`Stop before ${g.title}, which is not on this board`} onClick={() => turn(g)}>
          <span>{g.title}</span><small data-state={g.state}>{g.state === "asking" ? SAYS.asking : "Not on this board. Take it off"}</small></button></li>)}{cables.map((c) => { const s = state(c.key); return <li key={c.key}>
        <button type="button" class="stop-row" aria-pressed={s !== null} aria-label={`Stop between ${name(c.from)} and ${name(c.to)}`} onClick={() => turn(c)}>
          <span>{name(c.from)}<Icon name="right" size={12} />{name(c.to)}</span><small data-state={s ?? ""}>{s ? SAYS[s] : "Runs through"}</small></button></li>; })}</ul>}
    </div>}
  </>;

  // A stop point keeps its place while others come and go: they are laid out in the order of the cables.
  const z = Math.max(0.6, Math.min(1.1, vp.zoom)), taken: Pt[] = [];
  spots.current = new Map(cables.map((c) => { const p = spotOn(c.path, taken); taken.push(p); return [c.key, p]; }));
  const layer = !can ? null : <>{cables.map((c) => {
    const s = state(c.key), p = spots.current.get(c.key) as Pt, shows = s !== null || host.open || near === c.key;
    if (!shows) return null;
    const label = s === null ? `Stop before ${name(c.to)}` : s === "asking" ? `It waits for you before ${name(c.to)}. See its question` : s === "open" ? `You let it past here. Clear the stop point before ${name(c.to)}` : `Take off the stop point before ${name(c.to)}`;
    return <button key={c.key} type="button" class="stop-point" data-state={s ?? "none"} aria-label={label} title={label} {...(s === null ? { tabIndex: -1 } : {})}
      style={{ left: `${(p.x - vp.x) * vp.zoom}px`, top: `${(p.y - vp.y) * vp.zoom}px`, scale: String(z) }}
      onPointerDown={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()} onPointerLeave={() => setNear(null)} onClick={(e) => { turn(c); if (e.detail > 0) live.current.leave(); }}>
      {s === null ? <i /> : <img src={ART[s]} alt="" width={50} height={44} draggable={false} />}</button>;
  })}</>;
  return { can: can || !!spend, body, layer };
}
