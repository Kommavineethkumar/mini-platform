// Changing a session's lanes (laneItems.ts, useLaneTools.ts): the menu at the head of each lane, a name edited in place, the place
// for a new lane beside the last one, and Edit lanes, one sheet with all of them, for a narrow window and for whoever wants the list.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Dialog, Icon, IconButton, MenuItem, MenuSep, Popover, motionLevel } from "@mini/kit";
import { COLOR_NAME, COLORS, LANE_LIMITS, laneTitleProblem, type Color } from "./laneItems";
import { LANE_ICON, type Lane } from "./model";
import type { LaneTools } from "./useLaneTools";
import "./laneEdit.css";

export const EDIT_LANES = "Edit lanes";
export const ADD_LANE = "Add a lane";
export const SESSION_COLOR = "Session colour";
const MENU_WIDTH = 260;
/** How many of the lanes that were taken off the sheet lists. */
const GONE_SHOWN = 5;

/** The colours as a row of dots, each said by its name; the one in use has a tick. `menu`: they are rows of a menu, which the arrow keys walk. */
export function ColorDots({ value, onPick, none = SESSION_COLOR, label = "Colour", menu = false }: { value: Color | ""; onPick: (c: Color | "") => void; none?: string; label?: string; menu?: boolean }) {
  const dots = (["", ...COLORS] as const).map((c) => {
    const on = value === c, name = c ? COLOR_NAME[c] : none, tick = on ? <Icon name="check" size={12} /> : null;
    const same = { type: "button" as const, class: "creative-dot", "data-color": c || undefined, title: name, "aria-label": name, onClick: () => onPick(c) };
    return menu
      ? <button key={c || "none"} {...same} role="menuitemradio" aria-checked={on}>{tick}</button>
      : <button key={c || "none"} {...same} role="radio" aria-checked={on} tabIndex={on ? 0 : -1}>{tick}</button>;
  });
  return menu ? <div class="creative-dots" role="group" aria-label={label}>{dots}</div> : <div class="creative-dots" role="radiogroup" aria-label={label} onKeyDown={dotKeys}>{dots}</div>;
}
function dotKeys(e: KeyboardEvent) {
  const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!by || e.altKey || e.ctrlKey || e.metaKey) return;
  const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("button")];
  const next = all[(all.indexOf(e.target as HTMLButtonElement) + by + all.length) % all.length];
  e.preventDefault();
  next?.focus();
  next?.click();
}

/** A lane's name as a field, in the place of its heading. Enter or leaving it keeps the name, Escape does not. */
export function LaneNameField({ value, label, onDone }: { value: string; label: string; onDone: (title: string | null) => void }) {
  const [text, setText] = useState(value);
  const input = useRef<HTMLInputElement>(null), done = useRef(false);
  useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(keep && laneTitleProblem(text) === null ? text : null);
  };
  return (
    <form class="lane-rename" onSubmit={(e) => { e.preventDefault(); finish(true); }}>
      <input ref={input} class="inp" aria-label={label} value={text} maxLength={LANE_LIMITS.title} onInput={(e) => setText(e.currentTarget.value)} onBlur={() => finish(true)}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); finish(false); } }} />
    </form>
  );
}

/** The menu at the head of a lane. */
export function LaneMenu({ lane, tools, onRename, onAddAfter, onAll }: { lane: Lane; tools: LaneTools; onRename: () => void; onAddAfter: (index: number) => void; onAll: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const { lanes } = tools.layout, i = lanes.findIndex((l) => l.id === lane.id);
  const pick = (run: () => void) => () => { setAt(null); run(); };
  return (
    <>
      <span class="lane-more" data-open={at ? "" : undefined}>
        <IconButton icon="more" size={14} label={`Lane options: ${lane.title}`} haspopup="menu" expanded={at !== null} onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt(at ? null : { x: r.right - MENU_WIDTH, y: r.bottom + 4 });
        }} />
      </span>
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_WIDTH} label={`Lane options: ${lane.title}`} onClose={() => setAt(null)}>
          <MenuItem icon="edit" onClick={pick(onRename)}>Rename</MenuItem>
          <ColorDots menu value={lane.color ?? ""} label={`Colour of ${lane.title}`} onPick={(c) => { setAt(null); tools.color(lane.id, c); }} />
          <MenuSep />
          {i > 0 && <MenuItem icon="left" onClick={pick(() => tools.move(lane.id, i - 1))}>Move left</MenuItem>}
          {i < lanes.length - 1 && <MenuItem icon="right" onClick={pick(() => tools.move(lane.id, i + 1))}>Move right</MenuItem>}
          {lanes.length < LANE_LIMITS.lanes && <MenuItem icon="plus" onClick={pick(() => onAddAfter(i + 1))}>Add a lane after this</MenuItem>}
          <MenuItem icon="columns" onClick={pick(onAll)}>{EDIT_LANES}</MenuItem>
          {tools.removable(lane.id) && <><MenuSep /><MenuItem icon="trash" danger onClick={pick(() => tools.remove(lane.id))}>Remove lane</MenuItem></>}
        </Popover>
      )}
    </>
  );
}

/** Beside the last lane: a slim place for a new one, which opens to a name and a colour. */
export function NewLane({ tools, open, onOpen, onAdded }: { tools: LaneTools; /** Where the new lane goes; null while the form is closed. */ open: number | null; onOpen: (index: number | null) => void; onAdded: (id: string) => void }) {
  if (tools.layout.lanes.length >= LANE_LIMITS.lanes) return null;
  if (open === null) return <button type="button" class="lane-new" aria-label={ADD_LANE} title={ADD_LANE} onClick={() => onOpen(tools.layout.lanes.length)}><Icon name="plus" size={16} /></button>;
  return (
    <section class="lane lane-making" aria-label="New lane">
      <NewLaneForm tools={tools} index={open} onAdded={onAdded} onClose={() => onOpen(null)} />
    </section>
  );
}

/** A colour no lane here has yet, so a new lane can be told from the others at once. */
export const freshColor = (lanes: readonly Lane[]): Color => COLORS.find((c) => !lanes.some((l) => l.color === c)) ?? "blue";

function NewLaneForm({ tools, index, onAdded, onClose }: { tools: LaneTools; index?: number; onAdded: (id: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [color, setColor] = useState<Color | "">(() => freshColor(tools.layout.lanes));
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    form.current?.querySelector("input")?.focus({ preventScroll: true });
  }, []);
  const add = () => {
    const id = title.trim() === "" ? null : tools.add(title, color, index);
    if (id) onAdded(id);
  };
  return (
    <form ref={form} class="lane-form" data-color={color || undefined} onSubmit={(e) => { e.preventDefault(); add(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <input class="inp" aria-label="Name of the new lane" placeholder="Name the lane" maxLength={LANE_LIMITS.title} value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
      <ColorDots value={color} onPick={setColor} label="Colour of the new lane" />
      <div class="lane-form-foot">
        <Button size="sm" onClick={onClose}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={title.trim() === ""} onClick={add}>Add lane</Button>
      </div>
    </form>
  );
}

/** Every lane in one list: names, colours, order, a new one, and the ones that were taken off. Each change is made at once, as on the board. */
export function LanesSheet({ tools, cardsIn, onClose }: { tools: LaneTools; cardsIn: (lane: string) => number; onClose: () => void }) {
  const { lanes, gone } = tools.layout;
  const [coloring, setColoring] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // A row carried by its handle: where it would land, by the middles of the other rows. Nothing is written until it is let go.
  const [carry, setCarry] = useState<{ id: string; from: number; to: number; dy: number; h: number } | null>(null);
  const start = useRef<{ y: number; mids: number[] } | null>(null);
  const lift = (id: string, from: number) => (e: JSX.TargetedPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(":scope > li") ?? [])].map((r) => r.getBoundingClientRect());
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
    setColoring(null);
    start.current = { y: e.clientY, mids: rows.map((r) => r.top + r.height / 2) };
    setCarry({ id, from, to: from, dy: 0, h: rows[from]?.height ?? 0 });
  };
  const drag = (e: JSX.TargetedPointerEvent<HTMLElement>) => {
    const s = start.current;
    if (!s || !carry) return;
    const dy = e.clientY - s.y, at = (s.mids[carry.from] ?? 0) + dy;
    setCarry({ ...carry, dy, to: s.mids.filter((m, i) => i !== carry.from && m < at).length });
  };
  const drop = (keep: boolean) => () => {
    if (carry && keep && carry.to !== carry.from) tools.move(carry.id, carry.to);
    start.current = null;
    setCarry(null);
  };
  const shift = (i: number): number => {
    if (!carry || i === carry.from) return carry?.dy ?? 0;
    const pitch = carry.h + 4;
    return carry.from < i && i <= carry.to ? -pitch : carry.to <= i && i < carry.from ? pitch : 0;
  };
  const back = gone.slice(0, GONE_SHOWN);
  return (
    <Dialog title={EDIT_LANES} sub="Everyone in the session sees the same lanes." class="creative-lanes" width={480} onClose={onClose}
      footer={<><span class="grow" /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <ul ref={list} class="lanes-list" aria-label="Lanes" data-carrying={carry ? "" : undefined}>
        {lanes.map((l, i) => (
          <li key={l.id} class="lanes-row" data-color={l.color} data-carried={carry?.id === l.id ? "" : undefined} style={carry ? { transform: `translateY(${shift(i)}px)` } : undefined}>
            <div class="lanes-main">
              <span class="lanes-grip" aria-hidden="true" title="Drag to change the order" onPointerDown={lift(l.id, i)} onPointerMove={drag} onPointerUp={drop(true)} onPointerCancel={drop(false)}><Icon name="grip" size={14} /></span>
              <button type="button" class="lanes-swatch" aria-expanded={coloring === l.id} aria-label={`Colour of ${l.title}: ${l.color ? COLOR_NAME[l.color] : SESSION_COLOR}`} title="Colour" onClick={() => setColoring(coloring === l.id ? null : l.id)}>
                <Icon name={LANE_ICON[l.id] ?? "list"} size={14} />
              </button>
              <NameInput lane={l} onName={(t) => tools.rename(l.id, t)} />
              {cardsIn(l.id) > 0 && <span class="lanes-count" title={cardsIn(l.id) === 1 ? "1 card" : `${cardsIn(l.id)} cards`}>{cardsIn(l.id)}</span>}
              <IconButton icon="up" size={14} label={`Move ${l.title} earlier`} disabled={i === 0} onClick={() => tools.move(l.id, i - 1)} />
              <IconButton icon="down" size={14} label={`Move ${l.title} later`} disabled={i === lanes.length - 1} onClick={() => tools.move(l.id, i + 1)} />
              <IconButton icon="trash" size={14} label={`Remove ${l.title}`} disabled={!tools.removable(l.id)} onClick={() => tools.remove(l.id)} />
            </div>
            {coloring === l.id && <ColorDots value={l.color ?? ""} label={`Colour of ${l.title}`} onPick={(c) => tools.color(l.id, c)} />}
          </li>
        ))}
      </ul>
      {adding && lanes.length < LANE_LIMITS.lanes
        ? <NewLaneForm tools={tools} onAdded={() => setAdding(false)} onClose={() => setAdding(false)} />
        : lanes.length < LANE_LIMITS.lanes
          ? <Button icon="plus" onClick={() => setAdding(true)}>{ADD_LANE}</Button>
          : <p class="muted lanes-full">{`A session holds up to ${LANE_LIMITS.lanes} lanes.`}</p>}
      {back.length > 0 && (
        <section class="lanes-gone" aria-label="Removed lanes">
          <h3>Removed lanes</h3>
          <ul>
            {back.map((l) => (
              <li key={l.id} data-color={l.color || undefined}>
                <span class="lanes-dot" aria-hidden="true" /><span class="lanes-gone-name">{l.title}</span>
                <Button size="sm" disabled={lanes.length >= LANE_LIMITS.lanes} title="The cards nobody has moved since come back with it" onClick={() => tools.back(l.id)}>Bring back</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Dialog>
  );
}

/** A lane's name in the list: kept on Enter and on leaving the field, and put back when it cannot be a name. */
function NameInput({ lane, onName }: { lane: Lane; onName: (title: string) => void }) {
  const [text, setText] = useState(lane.title);
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(lane.title); }, [lane.title]);
  const keep = () => {
    typing.current = false;
    if (laneTitleProblem(text) !== null) setText(lane.title); else if (text.trim() !== lane.title) onName(text);
  };
  return (
    <input class="inp lanes-name" aria-label={`Name of ${lane.title}`} maxLength={LANE_LIMITS.title} value={text} onInput={(e) => { typing.current = true; setText(e.currentTarget.value); }} onBlur={keep}
      onKeyDown={(e) => {
        if (e.isComposing) return;
        if (e.key === "Enter") { e.preventDefault(); keep(); }
        else if (e.key === "Escape" && text !== lane.title) { e.preventDefault(); e.stopPropagation(); typing.current = false; setText(lane.title); }
      }} />
  );
}

/** How much of a tall lane goes along under the pointer. */
const CARRY_HEIGHT = 320;

/** The picture under the pointer while a lane is carried: the lane itself, tilted a little, as something picked up by its head. */
function carryPicture(lane: HTMLElement, e: DragEvent) {
  const root = lane.closest(".creative-app"), r = lane.getBoundingClientRect();
  if (!root || !e.dataTransfer?.setDragImage || r.width === 0) return;
  const frame = document.createElement("div"), copy = lane.cloneNode(true) as HTMLElement;
  frame.className = "lane-carried";
  frame.setAttribute("aria-hidden", "true");
  for (const el of [copy, ...copy.querySelectorAll("[id]")]) el.removeAttribute("id");
  copy.style.width = `${r.width}px`;
  copy.style.height = `${Math.min(r.height, CARRY_HEIGHT)}px`;
  frame.append(copy);
  root.append(frame);
  const pad = Number.parseFloat(getComputedStyle(frame).paddingTop) || 0;
  e.dataTransfer.setDragImage(frame, e.clientX - r.left + pad, e.clientY - r.top + pad);
  requestAnimationFrame(() => frame.remove());
}

const SLIDE_MS = 260;
/**
 * Lanes that change places glide to where they now stand, on every screen that has the session, and a new one grows into its place.
 * `order` is the lanes shown, in order; nothing moves when a window is resized or a session has just been opened.
 */
export function useLaneSlide(box: { readonly current: HTMLElement | null }, order: string) {
  const was = useRef("");
  useLayoutEffect(() => {
    const before = was.current === "" ? [] : was.current.split(" ");
    was.current = order;
    if (before.length === 0 || order === "" || motionLevel() !== "full") return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>(":scope > section.lane[data-lane]") ?? [])];
    const left = all.map((l) => l.offsetLeft);
    all.forEach((l, i) => {
      const from = before.indexOf(l.dataset.lane ?? "");
      // From the place in the row it had, measured as the row is now, so a window resized since does not matter.
      const dx = (left[Math.min(from, left.length - 1)] ?? 0) - (left[i] ?? 0);
      if (from >= 0 && dx === 0) return;
      l.animate?.(from < 0 ? [{ transform: "scale(.96)", opacity: 0 }, { transform: "none", opacity: 1 }] : [{ transform: `translateX(${dx}px)` }, { transform: "none" }],
        { duration: SLIDE_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
  }, [box, order]);
}

/** The type a lane's heading is dragged as, so a lane being moved is never taken for a card or a file. */
export const LANE_DRAG = "application/x-mini-lane";

/**
 * A lane carried by its heading, with a mouse: handlers for the board, which mark the lane that is lifted and the side of the lane
 * under the pointer it would land on. Marks are set on the page alone, so no lane is drawn again while the pointer moves.
 */
export function useLaneDrag(tools: LaneTools | undefined) {
  const now = useRef(tools);
  now.current = tools;
  const [on] = useState(() => {
    let lifted: HTMLElement | null = null, land: HTMLElement | null = null;
    const laneOf = (e: DragEvent) => (e.target as Element | null)?.closest?.<HTMLElement>("section.lane[data-lane]") ?? null;
    const clear = () => { land?.removeAttribute("data-land"); land = null; };
    const end = () => { clear(); lifted?.removeAttribute("data-lifted"); lifted = null; };
    /** Where the lane would stand, and the mark that says so; null where it stands already. */
    const place = (e: DragEvent): { over: HTMLElement; after: boolean; index: number } | null => {
      const over = laneOf(e), lanes = now.current?.layout.lanes ?? [], id = lifted?.dataset.lane;
      if (!over || !id) return null;
      const from = lanes.findIndex((l) => l.id === id), at = lanes.findIndex((l) => l.id === over.dataset.lane);
      if (from < 0 || at < 0 || from === at) return null;
      const r = over.getBoundingClientRect(), rtl = getComputedStyle(over).direction === "rtl", after = (e.clientX > r.left + r.width / 2) !== rtl;
      const gap = at + (after ? 1 : 0), index = gap > from ? gap - 1 : gap;
      return index === from ? null : { over, after, index };
    };
    return {
      onDragStart: (e: DragEvent) => {
        const head = (e.target as Element | null)?.closest?.("h2");
        lifted = head && now.current && e.target === head ? laneOf(e) : null;
        if (!lifted) return;
        e.dataTransfer?.setData(LANE_DRAG, lifted.dataset.lane ?? "");
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        carryPicture(lifted, e);
        // The browser takes its picture first; the lane then turns into the slot it left.
        const lane = lifted;
        requestAnimationFrame(() => { if (lifted === lane) lane.setAttribute("data-lifted", ""); });
      },
      onDragOver: (e: DragEvent) => {
        if (!lifted) return;
        const at = place(e);
        if (at?.over !== land) clear();
        if (!at) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        land = at.over;
        land.dataset.land = at.after ? "after" : "before";
      },
      onDrop: (e: DragEvent) => {
        if (!lifted) return;
        const at = place(e), id = lifted.dataset.lane;
        end();
        if (!at || !id) return;
        e.preventDefault();
        now.current?.move(id, at.index);
      },
      onDragEnd: end,
    };
  });
  return on;
}
