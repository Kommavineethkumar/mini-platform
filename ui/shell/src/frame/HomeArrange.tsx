// "Arrange Home" (docs/design/home.md, "Make it yours"): a panel beside the home page, never over it, with the page as it is behind, so
// every change is seen at once. Three tabs: the parts (a switch, and a place by drag, Alt with the arrows or buttons), the cover, and
// the apps. What can be done is state/homeArrange.ts; saving and Undo are state/homeArrangeStore.ts.
import { AppIcon, Button, EmptyPanel, Icon, IconButton, MenuItem, Popover, formatShortcut, modPressed, Segmented, Toggle } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api } from "../api/client";
import { FIRST_MAX, moved, orderFirst, orderParts, setAppsShow, setCover, setFirstApps, setTall, showPart, type AppsShow } from "../state/homeArrange";
import { arrange, arrangeUnread, arrangingHome, canArrange, canUndoArrange, homeArranged, homeView, loadHomeArrange, putHomeBack, undoArrange, type ArrangeTab } from "../state/homeArrangeStore";
import { HOME_COVERS, homeCover, type HomeCoverId } from "../state/homeCovers";
import { homePart, type HomePartId } from "../state/homeParts";
import { launchable } from "../state/store";
import { CoverArt } from "./HomeCover";
import { PartMini } from "./HomePartMini";
import { useReorder } from "./useReorder";
import "./homeArrange.css";

const TABS: { value: ArrangeTab; label: string }[] = [{ value: "parts", label: "Parts" }, { value: "cover", label: "Cover" }, { value: "apps", label: "Apps" }];
const HOW_MANY: { value: AppsShow; label: string }[] = [{ value: "few", label: "First 8" }, { value: "one", label: "One row" }, { value: "two", label: "Two rows" }, { value: "all", label: "All" }];
const place = (name: string, at: number, of: number) => `${name}, ${at + 1} of ${of}`;

/** Alt with the up and down arrows; on the grip itself the arrows alone. */
const stepOf = (e: KeyboardEvent): -1 | 1 | null => {
  if (e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return null;
  if (!e.altKey && !(e.target as HTMLElement).closest(".harr-grip")) return null;
  return e.key === "ArrowUp" ? -1 : 1;
};

/** A list in the panel whose rows change place: the grip, the keys, the two buttons, and the keyboard staying with the row that moved. */
function useMoves(keys: readonly string[], nameOf: (key: string) => string, onOrder: (order: string[], says: string) => void) {
  const box = useRef<HTMLUListElement>(null), refocus = useRef<{ key: string; on: string } | null>(null);
  const { order, dragging, start } = useReorder(box, keys, (next, key) => onOrder(next, `Moved ${place(nameOf(key), next.indexOf(key), next.length)}`));
  useLayoutEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    const row = [...(box.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])].find((el) => el.dataset.flipKey === r.key);
    // At an end the button that brought it there has nothing more to do, so the grip takes over.
    const at = row?.querySelector<HTMLButtonElement>(r.on);
    (at && !at.disabled ? at : row?.querySelector<HTMLElement>(".harr-grip"))?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  });
  const step = (key: string, dir: -1 | 1, on: string) => {
    const next = moved(keys, key, dir);
    if (next.join("\n") === keys.join("\n")) return;
    refocus.current = { key, on };
    onOrder(next, `Moved ${place(nameOf(key), next.indexOf(key), next.length)}`);
  };
  const row = (key: string) => ({
    "data-flip-key": key, "data-dragging": dragging === key ? "" : undefined, "data-rest-scope": "",
    onKeyDown: (e: KeyboardEvent) => { const dir = stepOf(e); if (dir) { e.preventDefault(); e.stopPropagation(); step(key, dir, ".harr-grip"); } },
  });
  const grip = (key: string, off: boolean) => (
    <button type="button" class="harr-grip" aria-label={`Move ${nameOf(key)}`} title="Drag to move" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" disabled={off} onPointerDown={start(key)}><Icon name="grip" size={14} /></button>
  );
  const arrows = (key: string, off: boolean) => {
    const at = keys.indexOf(key);
    return (
      <span class="harr-arrows" data-rest="hover">
        <span class="harr-up"><IconButton icon="up" size={13} label={`Move ${nameOf(key)} up`} title={`Move up (${formatShortcut("Alt+ArrowUp")})`} disabled={off || at === 0} onClick={() => step(key, -1, ".harr-up button")} /></span>
        <span class="harr-down"><IconButton icon="down" size={13} label={`Move ${nameOf(key)} down`} title={`Move down (${formatShortcut("Alt+ArrowDown")})`} disabled={off || at === keys.length - 1} onClick={() => step(key, 1, ".harr-down button")} /></span>
      </span>
    );
  };
  return { box, order, row, grip, arrows };
}

/** Which parts have something on the page now, followed while the panel is open. Suggestions come and go in cards of many kinds, so they are not told. */
function useDrawn(page: RefObject<HTMLElement>): ReadonlySet<string> {
  const read = () => new Set([...(page.current?.querySelectorAll<HTMLElement>("[data-home]") ?? [])].map((el) => el.dataset.home ?? "").concat(page.current?.querySelector(".home-ideas") ? "ideas" : []));
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const el = page.current;
    if (!el) return undefined;
    const look = () => setDrawn((was) => { const is = read(); return is.size === was.size && [...is].every((x) => was.has(x)) ? was : is; });
    look();
    if (typeof MutationObserver === "undefined") return undefined;
    const mo = new MutationObserver(look);
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return drawn;
}

/** The part a row is about, marked on the page while the pointer or the keyboard is on the row. */
function useLit(page: RefObject<HTMLElement>) {
  const [lit, setLit] = useState<string | null>(null);
  const of = (id: string) => page.current?.querySelector<HTMLElement>(id === "ideas" ? ".home-ideas" : `[data-home="${id}"]`);
  useEffect(() => {
    const el = lit ? of(lit) : null;
    if (!el) return undefined;
    el.dataset.lit = "";
    return () => { delete el.dataset.lit; };
  });
  return { setLit, show: (id: string) => of(id)?.scrollIntoView?.({ block: "nearest" }) };
}

function Parts({ listed, page, first }: { listed: readonly HomePartId[]; page: RefObject<HTMLElement>; first?: string }) {
  const view = homeView.value, off = !canArrange.value, drawn = useDrawn(page), { setLit, show } = useLit(page);
  const nameOf = (id: string) => homePart(id)?.name ?? "";
  const { box, order, row, grip, arrows } = useMoves(listed, nameOf, (next, says) => { arrange((r) => orderParts(r, next), says); });
  // Opened from a part's own menu: its row is where the keyboard is.
  useEffect(() => { if (first) box.current?.querySelector<HTMLElement>(`[data-flip-key="${first}"] .harr-grip`)?.focus(); }, [first]);
  return (
    <ul ref={box} class="harr-list" aria-label="Parts of Home">
      {(order as HomePartId[]).map((id) => {
        const part = homePart(id), on = !view.hidden.has(id);
        if (!part) return null;
        const empty = on && drawn.size > 0 && id !== "next" && !drawn.has(id);
        return (
          <li key={id} class="harr-row" data-off={on ? undefined : ""} {...row(id)} onPointerEnter={() => setLit(id)} onPointerLeave={() => setLit(null)} onFocusCapture={() => { setLit(id); show(id); }} onBlurCapture={() => setLit(null)}>
            {grip(id, off)}
            <PartMini id={id} />
            <span class="harr-words">
              <span class="harr-name">{part.name}</span>
              <span class="harr-line">{part.stays ?? part.line}{empty && <span class="harr-empty"> Nothing to show now.</span>}</span>
            </span>
            {arrows(id, off)}
            {part.stays ? <span class="harr-stays" title={part.stays}><Icon name="lock" size={14} /><span class="sr-only">Always shown</span></span>
              : <Toggle label={`Show ${part.name}`} on={on} disabled={off} onChange={(v) => { arrange((r) => showPart(r, id, v), `${part.name} is ${v ? "shown" : "hidden"}`); if (v) requestAnimationFrame(() => show(id)); }} />}
          </li>
        );
      })}
    </ul>
  );
}

function Cover({ page }: { page: RefObject<HTMLElement> }) {
  const { cover, tall } = homeView.value, off = !canArrange.value, id = useId();
  const all: (HomeCoverId | null)[] = [null, ...HOME_COVERS.map((c) => c.id)], box = useRef<HTMLDivElement>(null);
  const pick = (c: HomeCoverId | null) => {
    arrange((r) => setCover(r, c), c ? `Cover: ${homeCover(c)?.name}` : "No cover");
    if (page.current?.parentElement) page.current.parentElement.scrollTop = 0;
  };
  const onKey = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" ? 2 : e.key === "ArrowUp" ? -2 : 0;
    if (!by || e.altKey || e.ctrlKey || e.metaKey || off) return;
    const to = all.indexOf(cover) + by;
    e.preventDefault();
    if (to < 0 || to >= all.length) return;
    pick(all[to] ?? null);
    box.current?.querySelectorAll<HTMLElement>("[role=radio]")[to]?.focus();
  };
  return (
    <>
      <div ref={box} class="harr-covers" role="radiogroup" aria-label="Cover" onKeyDown={onKey}>
        {all.map((c) => (
          // biome-ignore lint/a11y/useSemanticElements: a picture to pick with the arrow keys, as the kit's RadioGroup draws its rows
          <button key={c ?? "none"} type="button" role="radio" class="harr-cover" aria-checked={c === cover} tabIndex={c === cover ? 0 : -1} disabled={off} onClick={() => pick(c)}>
            <span class="harr-art">{c ? <CoverArt id={c} /> : <span class="harr-none"><Icon name="minus" size={16} /></span>}{c === cover && <span class="harr-tick"><Icon name="check" size={12} /></span>}</span>
            <span class="harr-cover-name">{c ? homeCover(c)?.name : "None"}</span>
          </button>
        ))}
      </div>
      {cover && (
        <div class="harr-field"><span id={id}>Height</span>
          <Segmented<"small" | "tall"> kind="choice" label="Height of the cover" value={tall ? "tall" : "small"} items={[{ value: "small", label: "Small" }, { value: "tall", label: "Tall" }]} onChange={(v) => { arrange((r) => setTall(r, v === "tall"), v === "tall" ? "Tall cover" : "Small cover"); }} /></div>
      )}
    </>
  );
}

function AppsTab() {
  const { apps: show, first } = homeView.value, off = !canArrange.value, here = launchable.value;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const known = first.filter((id) => here.some((a) => a.id === id)), rest = here.filter((a) => !first.includes(a.id));
  const nameOf = (id: string) => here.find((a) => a.id === id)?.manifest.name ?? "";
  const { box, order, row, grip, arrows } = useMoves(known, nameOf, (next, says) => { arrange((r) => orderFirst(r, next), says); });
  const add = useRef<HTMLDivElement>(null);
  return (
    <>
      <div class="harr-field"><span>How many</span>
        <Segmented<AppsShow> kind="choice" label="How many apps Home shows" value={show} items={HOW_MANY} onChange={(v) => { arrange((r) => setAppsShow(r, v), `Apps: ${HOW_MANY.find((h) => h.value === v)?.label}`); }} /></div>
      <h4 class="harr-sub">Come first</h4>
      {known.length > 0 ? (
        <ul ref={box} class="harr-list" aria-label="Apps that come first">
          {order.map((id) => (
            <li key={id} class="harr-row harr-app" {...row(id)}>
              {grip(id, off)}
              <AppIcon src={api.iconUrl(id)} size={22} fallback="box" />
              <span class="harr-words"><span class="harr-name">{nameOf(id)}</span></span>
              {arrows(id, off)}
              <IconButton icon="x" size={13} label={`Don't put ${nameOf(id)} first`} title="Don't put first" disabled={off} onClick={() => {
                arrange((r) => setFirstApps(r, homeView.peek().first.filter((x) => x !== id)), `${nameOf(id)} no longer comes first`);
                add.current?.querySelector("button")?.focus();
              }} />
            </li>
          ))}
        </ul>
      ) : <EmptyPanel size="compact" icon="grid" title="No app chosen yet" body="The apps you add here stand first on Home, in your order." />}
      {rest.length > 0 && known.length < FIRST_MAX && (
        <div ref={add} class="harr-add"><Button size="sm" icon="plus" haspopup="menu" expanded={!!menu} disabled={off} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom }); }}>Add an app</Button></div>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={240} onClose={() => setMenu(null)} label="Add an app">
          {rest.map((a) => <MenuItem key={a.id} onClick={() => { setMenu(null); arrange((r) => setFirstApps(r, [...homeView.peek().first, a.id]), `${a.manifest.name} comes first`); }}>{a.manifest.name}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

export function HomeArrange({ page, listed, onClose }: { /** The column of the page. */ page: RefObject<HTMLElement>; /** The parts there are for this person here, in order, hidden ones too. */ listed: readonly HomePartId[]; onClose: () => void }) {
  const at = arrangingHome.value, tab = at?.tab ?? "parts", title = useId(), box = useRef<HTMLElement>(null);
  const { locked } = homeView.value;
  useEffect(() => {
    if (!at?.part) box.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (e.key.toLowerCase() === "z" && modPressed(e) && !e.shiftKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); undoArrange(); }
  };
  return (
    <section ref={box} class="harr" aria-labelledby={title} onKeyDown={onKey}>
      <header class="harr-head">
        <h3 id={title}>Arrange Home</h3>
        <IconButton icon="x" size={14} label="Close" onClick={onClose} />
      </header>
      <div class="harr-tabs"><Segmented<ArrangeTab> label="Arrange Home" value={tab} items={TABS} onChange={(v) => { arrangingHome.value = { tab: v }; }} /></div>
      {locked ? <p class="harr-note" role="status">Home was arranged in a newer Mini. Update Mini to change it here.</p>
        : arrangeUnread.value && <p class="harr-note" role="status">Mini couldn't read how Home is arranged. <Button size="sm" kind="ghost" onClick={() => void loadHomeArrange()}>Try again</Button></p>}
      <div key={tab} class="harr-body" role="tabpanel" aria-label={TABS.find((t) => t.value === tab)?.label} data-reorder-scroll="">
        {tab === "parts" ? <Parts listed={listed} page={page} first={at?.part} /> : tab === "cover" ? <Cover page={page} /> : <AppsTab />}
      </div>
      <footer class="harr-foot">
        <Button size="sm" kind="ghost" icon="undo" shortcut="Mod+Z" disabled={!canUndoArrange.value} onClick={undoArrange}>Undo</Button>
        <Button size="sm" kind="ghost" title="Home as Mini sets it up" disabled={!homeArranged.value || !canArrange.value} onClick={putHomeBack}>Put back as it was</Button>
        <Button size="sm" kind="primary" onClick={onClose}>Done</Button>
      </footer>
    </section>
  );
}
