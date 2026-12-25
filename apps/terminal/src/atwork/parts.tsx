// Labs: Sessions by what they are doing. The pieces that are drawn while the lab is on: the mark, the Sessions list by project and the
// header of a pane in a split. Loaded together with works.ts when the lab is on.
import { Icon, type IconName } from "@mini/kit";
import { render } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { SessionView } from "../sessions";
import { groups, nameOf, saidRow, tipOf, underLine, type Work } from "./model";
import type { Kind } from "./know";
import "./atwork.css";

const ICON: Record<Kind, IconName> = { server: "globe", tests: "list", check: "code", build: "box", install: "download", git: "branch", database: "db", remote: "server", containers: "layers", editor: "edit", log: "doc", agent: "agent", program: "term", shell: "term" };

/** What kind of thing it is, by its icon; how it stands, by the shape and the colour of the point on it (styles.css `.dot`). The words are beside it. */
export function Mark({ work }: { work: Work }) {
  return <span class="wmark" data-state={work.state} aria-hidden="true"><Icon name={ICON[work.kind]} size={14} /><span class="dot" /></span>;
}

/** "shop 2": the number its tab carries too. */
export const Nth = ({ n }: { n: number }) => (n ? <span class="tdup"> {n}</span> : null);

/** Now, again at every minute, while someone can see it: the ages in a row move and nothing else does. */
export function useMinute(looking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!looking) return;
    setNow(Date.now());
    let t: ReturnType<typeof setTimeout>;
    const next = () => { t = setTimeout(() => { setNow(Date.now()); next(); }, 60_000 - (Date.now() % 60_000) + 20); };
    next();
    return () => clearTimeout(t);
  }, [looking]);
  return now;
}

/** "shop · rota-fix": a project, and quieter beside it what is checked out there. */
export const GroupName = ({ g }: { g: { name: string; branch: string } }) => <>{g.name}{g.branch && <span class="wbranch"> · {g.branch}</span>}</>;

export interface ListProps { views: readonly SessionView[]; activeId: string | null; /** The list is one Tab stop; the app moves between its rows. */ stop: { at: string | null; set(id: string): void }; looking: boolean; /** Its number on the tabs, when others have its name; 0 otherwise. */ nth(v: SessionView): number; onSelect(id: string): void }

export function SessionList(p: ListProps) {
  // Something that changed since the last minute is told by the time it is drawn, not by the minute that was.
  const now = Math.max(useMinute(p.looking), Date.now());
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [hold, setHold] = useState(false);
  const was = useRef<string[]>([]), id = useId();
  const all = groups(p.views, was.current, hold), many = all.length > 1;
  was.current = all.flatMap((g) => g.rows.map((v) => v.id));
  const endedShown = (g: (typeof all)[number]) => (open.has(g.key) ? g.ended : g.ended.filter((v) => v.id === p.activeId));
  const there = all.flatMap((g) => [...g.rows, ...endedShown(g)].map((v) => v.id)), tabTo = [p.stop.at, p.activeId].find((x) => x !== null && there.includes(x)) ?? there[0];
  const row = (v: SessionView) => (
    <button type="button" key={v.id} class={`srow wrow ${v.work?.state ?? "idle"}${v.ended && v.exitCode ? " err" : ""}`} title={tipOf(v)} aria-label={saidRow(v, now, many, p.nth(v))} aria-current={v.id === p.activeId} tabIndex={v.id === tabTo ? 0 : -1} onFocus={() => p.stop.set(v.id)} onClick={() => p.onSelect(v.id)}>
      {v.work && <Mark work={v.work} />}
      <span class="t"><b><span class="sname">{nameOf(v)}</span><Nth n={p.nth(v)} /></b><span>{underLine(v, now, many).join(" · ")}</span></span>
    </button>
  );
  return (
    // The rows stay where they are while the person is about to press one.
    <div class="wlist" onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)}>
      {all.map((g, i) => (
        // biome-ignore lint/a11y/useAriaPropsSupportedByRole: it has the name only when it is a group
        <div key={g.key} class="wgroup" role={many ? "group" : undefined} aria-labelledby={many ? `${id}-${i}` : undefined}>
          {many && <h3 id={`${id}-${i}`} title={g.key}><GroupName g={g} /></h3>}
          {g.rows.map(row)}
          {g.ended.length > 0 && <>
            <button type="button" class="wfold" aria-expanded={open.has(g.key)} onClick={() => setOpen((s) => { const n = new Set(s); if (!n.delete(g.key)) n.add(g.key); return n; })}>
              <Icon name={open.has(g.key) ? "down" : "right"} size={12} />{g.ended.length} ended
            </button>
            {endedShown(g).map(row)}
          </>}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ the header of a pane

export interface HeadPane { id: string; el: HTMLElement; view: SessionView; nth: number; focused: boolean; filled: boolean }
export interface HeadDeps { split(id: string): void; fill(id: string): void; close(id: string): void; keys: { split: string; fill: string; close: string }; noStart: boolean; looking: boolean }

function PaneHead({ pane: p, d }: { pane: HeadPane; d: HeadDeps }) {
  const now = Math.max(useMinute(d.looking), Date.now());
  const act = (icon: IconName, label: string, key: string, run: () => void, disabled = false) => (
    // Only the pane with the keyboard adds stops for Tab: eight panes would add two dozen.
    <button type="button" class="ib mini-ib" aria-label={label} title={key ? `${label} (${key})` : label} tabIndex={p.focused ? 0 : -1} disabled={disabled} onClick={run}><Icon name={icon} size={14} /></button>
  );
  return (
    // biome-ignore lint/a11y/useSemanticElements: a name and three buttons, not the fields of a form
    <div class="pane-head" data-on={p.focused ? "" : undefined} role="group" aria-label={saidRow(p.view, now, false, p.nth)} title={tipOf(p.view)}>
      {p.view.work && <Mark work={p.view.work} />}
      <span class="pane-name">{nameOf(p.view)}<Nth n={p.nth} /></span>
      <span class="pane-line">{underLine(p.view, now).join(" · ")}</span>
      <span class="pane-acts">
        {act("split", "Split right", d.keys.split, () => d.split(p.id), d.noStart)}
        {act(p.filled ? "columns" : "lay1", p.filled ? "Show every pane" : "Fill the tab with this pane", d.keys.fill, () => d.fill(p.id))}
        {act("x", "Close this pane", d.keys.close, () => d.close(p.id))}
      </span>
    </div>
  );
}

/** The headers live inside the panes, as their other lines do (afterFailBar.tsx), so they move and go with them. */
export class Heads {
  private readonly boxes = new Map<string, { el: HTMLElement; box: HTMLDivElement }>();
  /** Draw a header on each of `panes`, and none on any other. True when a pane gained or lost one, and so has other rows. */
  draw(panes: readonly HeadPane[], d: HeadDeps): boolean {
    let moved = false;
    const want = new Map(panes.map((p) => [p.id, p]));
    for (const [id, b] of this.boxes) if (want.get(id)?.el !== b.el) { this.drop(id); moved = true; }
    for (const p of panes) {
      let b = this.boxes.get(p.id);
      if (!b) {
        const box = document.createElement("div");
        box.className = "pane-head-box";
        // A press on a button is not the start of a selection and takes no keyboard; one beside them chooses the pane.
        box.addEventListener("mousedown", (e) => { e.preventDefault(); if (e.target instanceof Element && e.target.closest("button")) e.stopPropagation(); });
        box.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("button")) e.stopPropagation(); });
        p.el.prepend(box);
        p.el.classList.add("has-head");
        b = { el: p.el, box };
        this.boxes.set(p.id, b);
        moved = true;
      }
      render(<PaneHead pane={p} d={d} />, b.box);
    }
    return moved;
  }
  private drop(id: string): void {
    const b = this.boxes.get(id);
    if (!b) return;
    this.boxes.delete(id);
    render(null, b.box);
    b.box.remove();
    b.el.classList.remove("has-head");
  }
  clear(): boolean { const had = this.boxes.size > 0; for (const id of [...this.boxes.keys()]) this.drop(id); return had; }
}
