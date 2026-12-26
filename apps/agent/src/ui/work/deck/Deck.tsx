// The Canvas side of a chat that works by a setup (docs/design/agent-canvas.md): what the person turns on the left, what is measured on
// top, and in the middle the whole way of the work as stations on a cable. A stop can be set before any station, each card can be
// answered, turned round or spoken to, and the Agent adds its own panels as it goes. The chat stays one press away and says the same.
import { Button, Icon, IconButton, Pill } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { cap, deckOf, sayTime, withGoal, type Station } from "../../../core/harness/deck";
import { signsNow } from "../../../core/harness/glance";
import type { Target } from "../../../core/harness/types";
import type { Setup } from "../../../core/setups";
import type { Run } from "../../../core/types";
import { openRun } from "../../common";
import type { Controller, UiState } from "../../controller";
import { workSpec } from "../panelActions";
import { DeckCardView, type CardHost } from "./Cards";
import { Instruments } from "./Instruments";
import { artOf } from "./kitArt";
import { WorkPicture } from "./Picture";
import { Rail } from "./Rail";
import "../work.css";
import "../together.css";
import "./deck.css";

const ZOOMS = [0.5, 0.65, 0.8, 1, 1.2] as const;
const WORDS: Readonly<Record<Station["state"], string>> = { next: "", now: "Working", held: "Stopped for you", asks: "Asks you", done: "Done", skipped: "Not needed" };
const TRAIL = 3;

/** A line from the foot of a station to each of its cards, and the cable from station to station. Measured, since cards grow as they fill. */
function useLines(world: { current: HTMLElement | null }, key: string): { w: number; h: number; paths: { d: string; k: string }[] } {
  const [at, setAt] = useState<{ w: number; h: number; paths: { d: string; k: string }[] }>({ w: 0, h: 0, paths: [] });
  useLayoutEffect(() => {
    const el = world.current;
    if (!el) return;
    const place = (n: HTMLElement) => { let x = 0, y = 0, p: HTMLElement | null = n; while (p && p !== el) { x += p.offsetLeft; y += p.offsetTop; p = p.offsetParent as HTMLElement | null; } return { x, y, w: n.offsetWidth, h: n.offsetHeight }; };
    const draw = () => {
      const paths: { d: string; k: string }[] = [], posts = [...el.querySelectorAll<HTMLElement>(".dk-post")];
      posts.forEach((post, i) => {
        const a = place(post), column = post.closest(".dk-column")!, state = post.dataset.state ?? "next", next = posts[i + 1];
        if (next) { const b = place(next), y = a.y + 26; paths.push({ d: `M${a.x + a.w} ${y}H${b.x}`, k: `cable ${state === "done" && next.dataset.state !== "next" ? "lit" : state === "now" ? "now" : ""}` }); }
        for (const card of column.querySelectorAll<HTMLElement>(".dk-card")) { const c = place(card), x = a.x + 14, y = c.y + 22; paths.push({ d: `M${x} ${a.y + a.h}V${y - 10}Q${x} ${y} ${x + 10} ${y}H${c.x}`, k: `branch ${card.dataset.tone === "ask" ? "ask" : ""}` }); }
      });
      const next = { w: el.offsetWidth, h: el.offsetHeight, paths };
      setAt((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    for (const c of el.querySelectorAll(".dk-card, .dk-post")) ro.observe(c);
    return () => ro.disconnect();
  }, [key]);
  return at;
}

function Post({ s, n, h, runs, onStop, onGo }: { s: Station; n: number; h: CardHost; runs: ReadonlyMap<string, Run>; onStop: (on: boolean) => void; onGo: () => void }) {
  const name = h.w.art?.[s.stage.id] ?? s.stage.art, art = name ? artOf(name, h.w.kit) : "", [all, setAll] = useState(false), shown = all ? s.steps : s.steps.slice(-TRAIL), rest = s.steps.length - shown.length;
  return (
    <div class="dk-column" data-station={s.stage.id}>
      {n > 0 && (
        <button type="button" class="dk-stop" aria-pressed={s.stop} aria-label={`Stop before ${s.stage.label}`} title={s.stop ? `It stops here and waits for you before “${s.stage.label}”` : `Stop here, before “${s.stage.label}”`} onClick={() => onStop(!s.stop)}><Icon name="hand" size={13} /></button>
      )}
      <section class="dk-post" data-state={s.state} aria-label={`${s.stage.label}${WORDS[s.state] ? `, ${WORDS[s.state]}` : ""}`}>
        <div class="dk-post-top">
          {art && <img class="dk-art" src={art} width={40} height={42} alt="" draggable={false} />}
          <span class="dk-mark" aria-hidden="true">{s.state === "done" ? <Icon name="check" size={12} /> : s.state === "asks" || s.state === "held" ? <Icon name="hand" size={12} /> : n + 1}</span>
          <h2>{s.stage.label}</h2>
          {s.times > 1 && <Pill>{s.times} times</Pill>}
        </div>
        <p class="muted dk-small">{cap(s.text ?? s.stage.about ?? "")}</p>
        {s.state === "held" && <Button size="sm" kind="primary" icon="play" onClick={onGo}>Go on</Button>}
        {s.steps.length > 0 && (
          <ul class="dk-trail" aria-label={`Steps of ${s.stage.label}`}>
            {rest > 0 && <li><button type="button" class="dk-more" onClick={() => setAll(true)}>{rest} earlier {rest === 1 ? "step" : "steps"}</button></li>}
            {shown.map((x) => <li key={x.id} data-status={x.status}><button type="button" onClick={() => runs.has(x.run) && openRun(h.c, x.run)} title="Open the steps of this task"><span>{x.title}</span>{x.ms !== undefined && x.ms >= 1000 && <span class="muted">{sayTime(x.ms)}</span>}</button></li>)}
          </ul>
        )}
        {s.state !== "next" && <div class="dk-post-foot muted">{[WORDS[s.state], s.steps.length ? `${s.steps.length} ${s.steps.length === 1 ? "step" : "steps"}` : "", s.ms >= 1000 ? sayTime(s.ms) : ""].filter(Boolean).join(" · ")}</div>}
      </section>
      {s.cards.length > 0 && <div class="dk-cards">{s.cards.map((k) => <DeckCardView key={k.key} h={h} k={k} />)}</div>}
    </div>
  );
}

export function DeckPage({ c, s, setup, onSay }: { c: Controller; s: UiState; setup: Setup; onSay?: (text: string) => void }) {
  const chat = s.conv?.id, at = s.workPanel, spec = workSpec(setup), running = !!s.session.running;
  useEffect(() => { void c.workPanel.show(chat, setup); }, [chat, setup.id]);
  const runs = useMemo(() => (s.conv?.items ?? []).flatMap((i) => (i.kind === "run" && s.runs[i.runId] ? [s.runs[i.runId]!] : [])), [s.conv?.items, s.runs]);
  // Only the clock moves while nothing else does.
  const [tick, setTick] = useState(Date.now());
  useEffect(() => (running ? c.mini.activeInterval(() => setTick(Date.now()), 5000) : undefined), [running]);
  const [zoom, setZoom] = useState(1), [rail, setRail] = useState(true), ground = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null);
  const deck = useMemo(() => (spec && at ? deckOf({ spec, w: at.w, runs, running, now: Math.max(tick, Date.now()) }) : undefined), [spec, at?.w, runs, running, tick]);
  const seen = useMemo(() => (spec && at ? signsNow(spec, at.w) : []), [spec, at?.w]);
  const lines = useLines(world, `${deck?.stations.map((x) => `${x.state}${x.cards.map((k) => k.key).join()}${x.steps.length}`).join("|")}`);
  // The station it is at comes into sight when it moves on, and not while the person looks elsewhere on the same one.
  const here = deck?.at, held = at?.w.heldAt, asks = deck?.now?.ask?.request ?? deck?.now?.review?.request;
  useEffect(() => {
    const g = ground.current, el = g?.querySelector<HTMLElement>(`[data-station="${here}"]`);
    if (!g || !el) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches, top = Math.max(0, el.offsetTop * zoom - 60);
    // Whoever looks at the picture goes on doing so, until something waits for them.
    const stay = !asks && !held && top > 80 && g.scrollTop < top / 2;
    g.scrollTo({ left: Math.max(0, el.offsetLeft * zoom - 72), top: stay ? g.scrollTop : top, behavior: still ? "auto" : "smooth" });
  }, [here, asks, held]);
  // An empty place of the canvas is taken hold of and moved, as on any canvas.
  const hold = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  if (!spec || !at || at.setup !== setup.id || !deck) return <div class="dk" />;
  const run = deck.run?.id, paused = !!deck.run?.paused || (!!run && s.tasks.pausing.includes(run));
  const go = () => { if (run) void c.requestResume(run); };
  const say = (on: string, about: string, text: string) => void (async () => {
    const id = await c.workPanel.sayAt(on, text), said = `[On the canvas, at “${about.slice(0, 120)}”, line ${id}] ${text}`;
    if (running && run) { const out = await c.mini.call<{ steered?: boolean }>("agent.run.steer.v1", { task: run, text: said }).catch(() => undefined); if (out?.steered) return; }
    await c.send(said);
  })();
  const onGoal = (t: Target, to: number) => {
    const f = spec.fill.find((x) => x.role === "target" && at.w.fill[x.id]?.includes(t.text)), next = f && withGoal(t.text, t.goal, to);
    if (f && next) void c.workPanel.fill(spec, f.id, at.w.fill[f.id]!.replace(t.text, next));
  };
  const h: CardHost = { c, w: at.w, say, ...(onSay ? { onSay } : {}) }, byRun = new Map(runs.map((r) => [r.id, r]));
  const now = deck.running ? deck.stations.findIndex((x) => x.stage.id === deck.at) : -1, calm = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" as const : "smooth" as const;
  const to = (top: number, left = 0) => ground.current?.scrollTo({ top, left, behavior: calm });
  const toStep = () => { const el = ground.current?.querySelector<HTMLElement>(now >= 0 ? `[data-station="${deck.at}"]` : "[data-station]"); if (el) to(Math.max(0, el.offsetTop * zoom - 60), now >= 0 ? Math.max(0, el.offsetLeft * zoom - 72) : 0); };
  const near = (dir: 1 | -1) => { const i = ZOOMS.findIndex((z) => z >= zoom), n = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + dir))]!; setZoom(n); };
  const fit = () => { const g = ground.current, w = world.current; if (g && w) setZoom(Math.max(0.35, Math.min(1, (g.clientWidth - 8) / w.offsetWidth, (g.clientHeight - 8) / w.offsetHeight))); };
  return (
    <div class="dk" data-rail={rail || undefined} data-running={running || undefined}>
      {rail && <Rail c={c} s={s} spec={spec} w={at.w} about={spec.about} name={setup.name} {...(setup.work?.kit ? { setupKit: setup.work.kit } : {})} />}
      <div class="dk-main">
        <Instruments spec={spec} w={at.w} seen={seen} begun={runs.length > 0} onGoal={onGoal} />
        <div class="dk-ground-wrap">
          <div class="dk-ground" ref={ground} tabIndex={-1} role="region" aria-label="The work, station by station"
            onPointerDown={(e) => { if (e.button !== 0 || e.pointerType === "touch" || (e.target as HTMLElement).closest(".dk-card, .dk-post, .dk-stop, .dk-spot, .dk-picture-top")) return; const g = ground.current!; hold.current = { x: e.clientX, y: e.clientY, l: g.scrollLeft, t: g.scrollTop }; g.setPointerCapture(e.pointerId); g.dataset.held = ""; }}
            onPointerMove={(e) => { const m = hold.current; if (m) { ground.current!.scrollLeft = m.l - (e.clientX - m.x); ground.current!.scrollTop = m.t - (e.clientY - m.y); } }}
            onPointerUp={() => { hold.current = null; delete ground.current!.dataset.held; }} onPointerCancel={() => { hold.current = null; delete ground.current!.dataset.held; }}
            onWheel={(e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); near(e.deltaY < 0 ? 1 : -1); }}>
            <div class="dk-size" style={{ width: lines.w * zoom, height: lines.h * zoom }}>
              <div class="dk-world" ref={world} style={{ transform: `scale(${zoom})` }}>
                <svg class="dk-lines" width={lines.w} height={lines.h} aria-hidden="true">{lines.paths.map((p, i) => <path key={i} d={p.d} class={p.k} />)}</svg>
                {at.w.picture && <WorkPicture h={h} w={at.w} />}
                <div class="dk-way" data-way>{deck.stations.map((x, n) => <Post key={x.stage.id} s={x} n={n} h={h} runs={byRun} onStop={(on) => void c.workPanel.stopBefore(x.stage.id, on)} onGo={go} />)}</div>
              </div>
            </div>
          </div>
          <div class="dk-bar-top-left">
            <IconButton icon="sliders" label={rail ? "Hide the controls" : "Show the controls"} pressed={rail} onClick={() => setRail(!rail)} />
            {running && run && (held ? null : paused ? <Button size="sm" icon="play" onClick={go}>Go on</Button> : <Button size="sm" icon="pause" onClick={() => void c.requestPause(run)}>Pause</Button>)}
            {at.w.picture && <div class="dk-jump" role="group" aria-label="Go to"><Button size="sm" kind="ghost" onClick={() => to(0)}>Picture</Button><Button size="sm" kind="ghost" onClick={() => toStep()}>{now >= 0 ? `${deck.stations[now]!.stage.label} · ${now + 1} of ${deck.stations.length}` : "Steps"}</Button></div>}
            {deck.steps > 0 && <span class="muted dk-small">{deck.steps} {deck.steps === 1 ? "step" : "steps"} in {sayTime(deck.ms)}</span>}
          </div>
          <div class="dk-zoom" role="group" aria-label="Size of the canvas">
            <IconButton icon="minus" label="Smaller" onClick={() => near(-1)} /><button type="button" class="dk-zoom-at" aria-label={`${Math.round(zoom * 100)}%. Back to full size`} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button><IconButton icon="plus" label="Larger" onClick={() => near(1)} /><IconButton icon="fit" label="See all of it" onClick={fit} />
          </div>
        </div>
      </div>
    </div>
  );
}
