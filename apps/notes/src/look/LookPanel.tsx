// "Icon and cover": one panel with two pages. A press takes effect at once and the panel stays, so that a person can try a few.
// Arrow keys walk the pictures, typing goes to the search, Escape closes.
import { Button, Field, Popover, Segmented } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NoteView } from "../core";
import { pictureName, picturesOf } from "../pictures/model";
import { COLORS, GRADIENTS, PATTERNS, type CoverChoice } from "./catalog";
import { Cover } from "./Cover";
import type { Emoji } from "./emoji";
import { lookOf, type LookPatch } from "./model";
import { recentIcons } from "./recent";
import "./look.css";

export type LookPage = "icon" | "cover";
const WIDTH = 348;
const PER_ROW = 9;

type Finder = typeof import("./emoji");
let finder: Finder | undefined;

export function LookPanel({ at, from, page: first, note, text, pictures, change, close }: {
  at: { x: number; y: number }; from: HTMLElement | undefined; page: LookPage; note: NoteView;
  /** The note's words as they stand, also where they are not saved yet. */
  text: string;
  /** Pictures can be shown in notes here. */
  pictures: boolean;
  change: (patch: LookPatch, said: string) => void; close: () => void;
}) {
  const [page, setPage] = useState(first);
  const { icon, cover } = lookOf(note), foot = useRef<HTMLDivElement>(null);
  // The button goes with what it took away: the keyboard goes to the one beside it.
  const none = (patch: LookPatch, said: string) => { foot.current?.querySelector<HTMLElement>("button:last-child")?.focus(); change(patch, said); };
  return (
    <Popover x={Math.max(8, at.x)} y={at.y} width={WIDTH} role="dialog" modal label={`Icon and cover of ${note.title}`} from={from} onClose={close}>
      <div class="look-panel">
        <Segmented items={[{ value: "icon", label: "Icon" }, { value: "cover", label: "Cover" }]} value={page} onChange={setPage} label="What to change" />
        {page === "icon" ? <Icons title={note.title} icon={icon} pick={(e) => change({ icon: e.emoji }, `Icon: ${e.name}.`)} /> : <Covers text={text} pictures={pictures} cover={cover} pick={(id, name) => change({ cover: id }, `Cover: ${name}.`)} />}
        <div ref={foot} class="look-foot">
          {page === "icon" ? icon && <Button size="sm" kind="ghost" icon="x" onClick={() => none({ icon: null }, "Icon removed.")}>Remove icon</Button>
            : cover && <Button size="sm" kind="ghost" icon="x" onClick={() => none({ cover: null }, "Cover removed.")}>Remove cover</Button>}
          <Button size="sm" onClick={close}>Done</Button>
        </div>
      </div>
    </Popover>
  );
}

/** Arrow keys among the pictures of a page, by where they stand; one Tab stop for all of them. */
function Walk({ children, stop, label }: { children: ComponentChildren; /** What it shows: another answer starts at its first. */ stop: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const all = () => [...(box.current?.querySelectorAll<HTMLButtonElement>("button[data-pick]") ?? [])];
  const settle = (on: HTMLButtonElement | undefined) => { for (const b of all()) { const t = b === on ? 0 : -1; if (b.tabIndex !== t) b.tabIndex = t; } };
  useLayoutEffect(() => { const list = all(); settle(list.find((b) => b === document.activeElement) ?? list.find((b) => b.getAttribute("aria-pressed") === "true") ?? list[0]); }, [stop]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!/^(Arrow|Home$|End$)/.test(e.key) || e.altKey || e.ctrlKey || e.metaKey || !(e.target instanceof HTMLButtonElement) || !("pick" in e.target.dataset)) return;
    const list = all(), i = list.indexOf(e.target), r = e.target.getBoundingClientRect();
    e.preventDefault();
    let to: HTMLButtonElement | undefined;
    if (e.key === "Home") to = list[0];
    else if (e.key === "End") to = list.at(-1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") to = list[i + ((e.key === "ArrowRight") === (getComputedStyle(e.target).direction !== "rtl") ? 1 : -1)];
    else {
      // The nearest one in the next row that way, whatever the group.
      const down = e.key === "ArrowDown", x = r.left + r.width / 2, among = down ? list.slice(i + 1) : list.slice(0, i).reverse();
      let row: number | undefined, best = Number.POSITIVE_INFINITY;
      for (const b of among) {
        const q = b.getBoundingClientRect();
        if (Math.abs(q.top - r.top) < 4) continue;
        if (row !== undefined && Math.abs(q.top - row) > 4) break;
        row = q.top;
        const off = Math.abs(q.left + q.width / 2 - x);
        if (off < best) { best = off; to = b; }
      }
      if (!to && !down) { box.current?.closest(".look-panel")?.querySelector<HTMLElement>("input")?.focus(); return; }
    }
    if (!to) return;
    settle(to); to.focus();
    to.scrollIntoView({ block: "nearest" });
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled group of pictures; a fieldset would bring a form's box
    <div ref={box} class="look-scroll" role="group" aria-label={label} onKeyDown={onKeyDown} onFocusIn={(e) => { if (e.target instanceof HTMLButtonElement && "pick" in e.target.dataset) settle(e.target); }}>{children}</div>
  );
}

function Icons({ title, icon, pick }: { title: string; icon: string | undefined; pick: (e: Emoji) => void }) {
  const [find, setFinder] = useState<Finder | undefined>(finder);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  // The first groups are there with the panel; the others come a moment later, so that it opens at once.
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    if (!find) import("./emoji").then((m) => { finder = m; if (live) setFinder(m); }, () => { if (live) setFailed(true); });
    if (!before.length) void recentIcons.read().then((l) => { if (live) setBefore(l); });
    return () => { live = false; };
  }, []);
  useEffect(() => { if (!find || all) return; const t = window.setTimeout(() => setAll(true), 60); return () => window.clearTimeout(t); }, [find]);
  // Those there are when the panel opens: a pick does not move the others from under the pointer.
  const [before, setBefore] = useState(recentIcons.now);
  const asked = query.trim();
  const groups = useMemo(() => {
    if (!find) return [];
    if (asked) return [{ name: "", list: find.findEmoji(asked) }];
    const fits = find.forTitle(title, PER_ROW), known = new Map(find.emojiGroups().flatMap((g) => g.list.map((e) => [e.emoji, e])));
    const lately = before.flatMap((e) => known.get(e) ?? []).slice(0, PER_ROW * 2);
    return [...(fits.length ? [{ name: "For this note", list: fits }] : []), ...(lately.length ? [{ name: "Used lately", list: lately }] : []), { name: "Good for notes", list: find.oftenUsed() }, ...find.emojiGroups().slice(0, all ? undefined : 2)];
  }, [find, asked, title, all]);
  const take = (e: Emoji) => { recentIcons.add(e.emoji); pick(e); };
  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: hears the search box's own arrow and Enter */}
      <div onKeyDown={(e) => {
        if (e.isComposing || !(e.target instanceof HTMLInputElement)) return;
        if (e.key === "ArrowDown") { const b = box.current?.querySelector<HTMLElement>("button[data-pick]"); if (b) { e.preventDefault(); b.focus(); } }
        const one = groups[0]?.list[0];
        if (e.key === "Enter" && asked && one) { e.preventDefault(); take(one); }
      }}><Field value={query} onInput={setQuery} placeholder="Search icons" ariaLabel="Search icons" icon="search" autoFocus emptiesFirst /></div>
      <div ref={box}>
        <Walk stop={`${asked}\n${groups.length}`} label="Icons">
          {failed ? <p class="look-none">The icons could not be loaded. Close this and open it again.</p>
            : find && asked && !groups[0]?.list.length ? <p class="look-none">No icon for “{asked}”. Try another word.</p>
            : groups.map((g) => (
              <section key={g.name} class="look-group" aria-label={g.name || "Icons found"} style={{ containIntrinsicSize: `auto ${Math.ceil(g.list.length / PER_ROW) * 37 + 30}px` }}>
                {g.name && <h3 class="look-cap">{g.name}</h3>}
                <div class="look-emojis">{g.list.map((e) => <button key={e.emoji} type="button" data-pick="" tabIndex={-1} class="look-icon" title={e.name} aria-label={e.name} aria-pressed={e.emoji === icon} onClick={() => take(e)}>{e.emoji}</button>)}</div>
              </section>
            ))}
        </Walk>
      </div>
      <span class="sr-only" role="status">{asked && find ? `${groups[0]?.list.length ?? 0} icons found` : ""}</span>
    </>
  );
}

function Covers({ text, pictures, cover, pick }: { text: string; pictures: boolean; cover: string | undefined; pick: (id: string, name: string) => void }) {
  const own = useMemo(() => (pictures ? picturesOf(text) : []), [text, pictures]);
  const group = (name: string, kind: string, list: readonly CoverChoice[]) => (
    <section key={kind} aria-label={name}>
      <h3 class="look-cap">{name}</h3>
      <div class="look-covers" data-kind={kind}>{list.map((c) => <button key={c.id} type="button" data-pick="" tabIndex={-1} title={c.name} aria-label={c.name} aria-pressed={c.id === cover} onClick={() => pick(c.id, c.name)}><Cover cover={c.id} /></button>)}</div>
    </section>
  );
  return (
    <Walk stop={`${own.length}`} label="Covers">
      {own.length > 0 && group("Pictures in this note", "picture", own.map((p) => ({ id: p.path, name: p.label || pictureName(p.path) })))}
      {group("Colours", "color", COLORS)}
      {group("Gradients", "gradient", GRADIENTS)}
      {group("Patterns", "pattern", PATTERNS)}
      {pictures && !own.length && <p class="look-hint look-cap">Add a picture to the note, and it can be its cover too.</p>}
    </Walk>
  );
}
