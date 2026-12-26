// Around a note (Connections page): the note in the middle, the notes that link to it on its left and the ones it links to on
// its right, each with the sentence the link sits in, because that says why they are tied. A line runs from the note that
// holds the link to the one it names. Pressing a note puts it in the middle; the cards travel there and the lines follow them.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, ago, formatShortcut, reducedMotion, useFlip } from "@mini/kit";
import { relatedTo } from "../related/model";
import { onToNew } from "../keepFocus";
import type { PageProps } from "./ConnectionsPage";
import { aroundOf, type Library, type Link, type Neighbour } from "./model";
import type { Stop } from "./useConnections";

/** Notes shown on each side before "more", and how many each press of it adds. */
const FEW = 5, STEP = 40;
/** How long the cards travel: `--dur-slow`. */
const TRAVEL_MS = 240;

/** The sentence a link sits in, its own words marked; or where it stands when it has a line to itself. */
export function Said({ link }: { link: Link }) {
  if (link.alone !== undefined) return <span class="links-said alone">{link.alone ? `Under “${link.alone}”` : "On a line of its own"}</span>;
  return <span class="links-said">{link.before}<b>{link.words}</b>{link.after}</span>;
}

/** The page's arrows: to the nearest control in that direction, as the cards are laid out. */
function walk(e: KeyboardEvent, root: HTMLElement | null) {
  const way = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, [number, number]>)[e.key];
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-land]");
  if (!root || !way || !from || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  // Where each one stands in the layout, not on its way there: a key pressed while the cards still travel goes the same way.
  const stand = (el: HTMLElement) => {
    let left = 0, top = 0;
    for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) { left += at.offsetLeft; top += at.offsetTop; }
    return { left, right: left + el.offsetWidth, x: left + el.offsetWidth / 2, y: top + el.offsetHeight / 2 };
  };
  const [dx, dy] = way, a = stand(from), ax = a.x, ay = a.y;
  let best: HTMLElement | undefined, least = Infinity;
  for (const el of root.querySelectorAll<HTMLElement>("[data-land]")) {
    if (el === from) continue;
    const r = stand(el), { x, y } = r;
    // Beside means clear of it to that side; above and below stay in the same column.
    if (dx ? (dx > 0 ? r.left < a.right - 1 : r.right > a.left + 1) : (dy > 0 ? y <= ay : y >= ay) || r.right <= a.left || r.left >= a.right) continue;
    const far = dx ? Math.abs(x - ax) + Math.abs(y - ay) * 2 : Math.abs(y - ay) + Math.abs(x - ax) * 0.1;
    if (far < least) { least = far; best = el; }
  }
  if (!best) return;
  e.preventDefault();
  best.focus();
}

export function AroundNote({ lib, about, trail, setTrail, go, back, openAt, setView, fixes, busy, compact, more, fromNote }: PageProps & { lib: Library; go: (stop: Stop) => void; back: () => void }) {
  const stop = trail[trail.length - 1], id = stop?.id ?? "";
  const around = useMemo(() => aroundOf(lib, id), [lib, id]);
  const belongs = useMemo(() => {
    const digest = about?.find((k) => k.id === id)?.digest;
    return digest && about ? relatedTo(id, digest, about) : [];
  }, [about, id]);
  const [most, setMost] = useState({ id, into: FEW, out: FEW });
  if (most.id !== id) setMost({ id, into: FEW, out: FEW });
  const [lit, setLit] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null), grid = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null), middle = useRef<HTMLElement>(null);
  const into = around?.into.slice(0, most.into) ?? [], out = around?.out.slice(0, most.out) ?? [];
  // A note tied both ways stands on both sides; the left one keeps the plain name, so one card travels and not two.
  const twice = new Set(into.map((n) => n.note.id));
  const names = [id, ...into.map((n) => n.note.id), ...out.map((n) => (twice.has(n.note.id) ? `${n.note.id}:out` : n.note.id))];
  const sig = names.join(" ");
  const before = useRef<{ sig: string; was: Set<string> }>({ sig: "", was: new Set() });
  if (before.current.sig !== sig) before.current = { sig, was: new Set(before.current.sig.split(" ")) };
  const fresh = (name: string) => (before.current.was.has(name) || before.current.was.has("") ? "" : " fresh");

  /** Set the middle beside its neighbours, and draw each line between the two cards it ties, wherever they are right now. */
  const draw = (place = false) => {
    const g = grid.current, m = middle.current;
    if (!g || !m) return;
    const box = g.getBoundingClientRect(), wide = getComputedStyle(g).gridTemplateColumns.split(" ").length > 1;
    if (place) {
      m.style.marginTop = "";
      if (wide) {
        const tall = [...g.querySelectorAll<HTMLElement>(".links-side")].map((s) => { const c = s.querySelectorAll<HTMLElement>(".links-card"), last = c[Math.min(c.length, FEW) - 1]; return last ? last.offsetTop + last.offsetHeight : 0; });
        m.style.marginTop = `${Math.max(0, Math.round((Math.max(...tall, 0) + m.offsetTop - m.offsetHeight) / 2 - m.offsetTop))}px`;
      }
    }
    const mr = m.getBoundingClientRect(), long = new Set([into.length > FEW ? "into" : "", out.length > FEW ? "out" : ""]);
    for (const path of svg.current?.querySelectorAll<SVGPathElement>("path[data-tie]") ?? []) {
      const card = wide && [...g.querySelectorAll<HTMLElement>(".links-card")].find((c) => c.dataset.card === path.dataset.tie);
      if (!card) { path.setAttribute("d", ""); continue; }
      const c = card.getBoundingClientRect(), left = path.dataset.tie?.startsWith("into:");
      const [a, b] = left ? [c, mr] : [mr, c];
      const x1 = a.right - box.left + 1, y1 = a.top + a.height / 2 - box.top, x2 = b.left - box.left - 3, y2 = b.top + b.height / 2 - box.top;
      const bend = Math.max(12, (x2 - x1) / 2), x = Math.round((x1 + x2) / 2), r = Math.min(8, Math.abs(y2 - y1) / 2), way = Math.sign(y2 - y1);
      // A long column shares one upright line, with a branch to each card, where so many curves would run into each other.
      const run = long.has(left ? "into" : "out") ? `H${x - r}Q${x} ${y1} ${x} ${y1 + r * way}V${y2 - r * way}Q${x} ${y2} ${x + r} ${y2}H${x2}` : `C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
      path.setAttribute("d", `M${x1} ${y1}${run}M${x2 - 5} ${y2 - 4}L${x2} ${y2}L${x2 - 5} ${y2 + 4}`);
    }
  };
  useLayoutEffect(() => { draw(true); });
  useFlip(names, grid, { selector: "[data-flip-key]", duration: TRAVEL_MS });
  // While the cards travel the lines are drawn again on every frame, so they stay joined.
  useLayoutEffect(() => {
    if (reducedMotion()) return;
    const end = performance.now() + TRAVEL_MS + 80;
    let frame = requestAnimationFrame(function step() { draw(); if (performance.now() < end) frame = requestAnimationFrame(step); });
    return () => cancelAnimationFrame(frame);
  }, [sig]);
  useEffect(() => {
    if (!grid.current) return;
    const watch = new ResizeObserver(() => draw(true));
    watch.observe(grid.current);
    return () => watch.disconnect();
  }, []);
  // Another note in the middle has the keyboard, wherever on this page it was chosen: Enter again opens it.
  const first = useRef(true);
  useLayoutEffect(() => {
    const at = document.activeElement, here = at === document.body || !!root.current?.parentElement?.contains(at);
    if (root.current) root.current.scrollTop = 0;
    if (first.current ? at === document.body : here) middle.current?.querySelector<HTMLElement>("[data-land]")?.focus({ preventScroll: true });
    first.current = false;
  }, [id]);
  const put = (next: Stop) => { setLit(null); go(next); };

  if (!around) return <div class="center"><Empty icon="link" title="No notes yet" sub="Once you have a few notes, this shows how they link to each other." /></div>;
  const { note } = around;
  const past = trail.slice(0, -1), crumbs = past.slice(-3), returns = past.length > 0 || !!stop?.tidy || !!stop?.map;

  const card = (n: Neighbour, side: "into" | "out") => {
    const name = side === "out" && twice.has(n.note.id) ? `${n.note.id}:out` : n.note.id, tie = `${side}:${n.note.id}`, first = n.links[0];
    const link = side === "into" ? first : undefined;
    return (
      <li key={tie} class={`links-card${fresh(name)}`} data-flip-key={name} data-card={tie}
        onPointerEnter={() => setLit(tie)} onPointerLeave={() => setLit(null)} onFocusIn={() => setLit(tie)} onFocusOut={() => setLit(null)}>
        <button type="button" class="links-go" data-land={tie} title={`Put “${n.note.title}” in the middle`} onClick={() => put({ id: n.note.id, ...(link ? { link } : {}) })}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); openAt(n.note.id, tie, link); } }}>
          <span class="links-title" dir="auto" title={n.note.title}>{n.note.title}</span>
          <span class="sr-only">: </span>
          {first && <Said link={first} />}
          {(n.links.length > 1 || n.both) && <span class="links-more">{[n.both ? "Links both ways" : "", n.links.length > 1 ? `In ${n.links.length} places` : ""].filter(Boolean).join(" · ")}</span>}
        </button>
        <span class="links-open"><Button size="sm" label={`Open “${n.note.title}”`} onClick={() => openAt(n.note.id, tie, link)}>Open</Button></span>
      </li>
    );
  };
  const side = (which: "into" | "out", heading: string, none: string) => {
    const all = around[which], shown = which === "into" ? into : out, rest = all.length - shown.length;
    return (
      <section class={`links-side ${which}`} aria-labelledby={`links-${which}`}>
        <h3 id={`links-${which}`}>{heading}{all.length > 0 && <span class="links-n">{all.length}</span>}</h3>
        {all.length > 0 ? <ul>{shown.map((n) => card(n, which))}</ul> : <p class="links-none">{none}</p>}
        {rest > 0 && <Button size="sm" kind="ghost" class="links-rest" onClick={(e) => { onToNew(e, ".links-side", ".links-go"); setMost((m) => ({ ...m, [which]: m[which] + STEP })); }}>Show {Math.min(rest, STEP)} more</Button>}
        {which === "out" && around.nowhere > 0 && <Button size="sm" kind="ghost" class="links-rest" onClick={() => setView("tidy")}>{around.nowhere === 1 ? "1 link leads nowhere" : `${around.nowhere} links lead nowhere`}</Button>}
      </section>
    );
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows only move between the buttons inside, which stay in the Tab order
    <div ref={root} class="links-scroll" onKeyDown={(e) => walk(e, root.current)}>
      {(returns || (fromNote && !compact)) && (
        <nav class="links-trail" aria-label="Where you have been">
          <Button size="sm" kind="ghost" icon="left" onClick={back}>{returns ? "Back" : "Back to the note"}</Button>
          <ol>
            {past.length > crumbs.length && <li aria-hidden="true">…</li>}
            {crumbs.map((s, i) => <li key={`${s.id}:${past.length - crumbs.length + i}`}><button type="button" onClick={() => setTrail(trail.slice(0, past.length - crumbs.length + i + 1))}>{lib.byId.get(s.id)?.title}</button></li>)}
          </ol>
        </nav>
      )}
      <div ref={grid} class="links-around">
        <svg ref={svg} class="links-lines" aria-hidden="true">{[...into.map((n) => `into:${n.note.id}`), ...out.map((n) => `out:${n.note.id}`)].map((t) => <path key={t} data-tie={t} class={lit === t ? "lit" : undefined} />)}</svg>
        <section ref={middle} class="links-middle" aria-label="The note in the middle" data-flip-key={id}>
          <h3 dir="auto">{note.title}</h3>
          <p>Edited {ago(note.updatedAt).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}</p>
          {note.opening && <p class="links-opening">{note.opening}</p>}
          <button type="button" class="btn sm primary" data-land="middle" onClick={() => openAt(id, "middle", stop?.link)}>Open note</button>
        </section>
        {side("into", "Links to this note", "No other note links here yet.")}
        {side("out", "This note links to", "No links to other notes yet. Type [[ and a title in the note to add one.")}
      </div>
      {belongs.length > 0 && (
        <section class="links-belong" aria-labelledby="links-belong">
          <h3 id="links-belong">Not linked yet</h3>
          <ul>
            {belongs.map((b) => (
              <li key={b.id}>
                <button type="button" class="links-go" data-land={`near:${b.id}`} title={`Put “${b.title}” in the middle`} onClick={() => put({ id: b.id })}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); openAt(b.id, `near:${b.id}`); } }}>
                  <span class="links-title" dir="auto" title={b.title}>{b.title}</span><span class="sr-only">: </span><span class="links-said">{b.why}</span>
                </button>
                {fixes && <Button size="sm" label={`Link “${note.title}” to “${b.title}”`} busy={busy} onClick={() => void fixes.link(note, b.title)}>Link</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p class="links-foot">
        {!compact && <span class="links-keys">Enter puts a note in the middle, {formatShortcut("Mod+Enter")} opens it, Esc goes back.</span>}
        {more && <span>These are from your 500 most recent notes.</span>}
      </p>
    </div>
  );
}

