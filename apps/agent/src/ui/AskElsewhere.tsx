// "Ask in another project…" in the ⋯ menu of a message of the person's own: the menu turns into a list of their other projects and
// workspaces, and a press opens the Agent there with the message's words in a new chat. They read them there and press Send.
// Which messages have the row and what goes along: core/askElsewhere.ts. Nothing the agent answered goes, so an answer has no row.
import { Icon, IconButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { askThere, askableMessage, carriedLine, carriedOf, chatIsAt, findPlaces, otherPlaces, placeAt, type AskPlace, type Carried } from "../core/askElsewhere";
import type { Conversation } from "../core/types";
import type { Controller } from "./controller";
import { toastError } from "./common";
import { placesKept, placesOf } from "./places";
import "./ask-elsewhere.css";

export const ASK_ELSEWHERE_ROW = "[data-ask-elsewhere]";
/** With more places than this there is a field to find one. */
export const FIND_FROM = 9;
const ICON = { project: "folder", workspace: "layers" } as const;

export interface ElsewhereAsk { label: string; places: readonly AskPlace[]; carried: Carried }

/** What the row and its panel show, while the menu is open. Null: there is no row. */
export function useAskElsewhere(c: Controller, itemId: string, open: boolean): ElsewhereAsk | null {
  const conv = open ? c.state.conv : undefined, runs = c.state.runs;
  const item = useMemo(() => (open ? askableMessage(conv, runs, (c.mini as { room?: unknown } | undefined)?.room, itemId) : undefined), [open, conv, runs, itemId]);
  const [all, setAll] = useState(() => placesKept(c));
  // The last list shows at once; one that was left, renamed or made since is right a moment later.
  useEffect(() => {
    if (!item) return;
    let live = true;
    setAll(placesKept(c));
    void placesOf(c).then((p) => { if (live) setAll(p); });
    return () => { live = false; };
  }, [c, !!item]);
  return useMemo(() => {
    const places = item && conv ? otherPlaces(all, chatIsAt(conv, c.mini.context)) : [];
    return item && places.length ? { label: `Ask in another ${places.some((p) => p.kind === "project") ? "project" : "workspace"}…`, places, carried: carriedOf(item) } : null;
  }, [item, conv, all]);
}

/** Up, Down, Home and End in a menu. Whether the key was one of them. */
function moveInMenu(e: KeyboardEvent, menu: Element | null | undefined): boolean {
  const items = [...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])], i = items.indexOf(document.activeElement as HTMLElement);
  const to = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : e.key === "ArrowUp" ? (i <= 0 ? items.length : i) - 1 : -1;
  if (to < 0 || !items.length) return false;
  items[to]?.focus();
  return true;
}

/** The panel. */
export function AskElsewhere({ c, places, carried, onBack, onClose, onResize }: ElsewhereAsk & { c: Controller; onBack: () => void; onClose: () => void; onResize: () => void }) {
  const box = useRef<HTMLDivElement>(null), now = useRef(onBack), [typed, setTyped] = useState("");
  now.current = onBack;
  const find = places.length >= FIND_FROM, shown = findPlaces(places, find ? typed : ""), line = carriedLine(carried);
  useLayoutEffect(onResize, [shown.length]);
  useLayoutEffect(() => {
    box.current?.querySelector<HTMLElement>(find ? "input" : '[role="menuitem"]')?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const field = document.activeElement instanceof HTMLInputElement;
      if (e.key === "Escape") { e.preventDefault(); now.current(); }
      // Home and End are the field's own while it is typed in; Enter goes on to the first place found.
      else if (field && (e.key === "Home" || e.key === "End")) return;
      else if (field && e.key === "Enter") { e.preventDefault(); box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(); }
      else if (moveInMenu(e, box.current?.querySelector('[role="menu"]'))) e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const press = (p: AskPlace) => {
    onClose();
    try { c.mini.ui.openView(askThere(p, carried)); } catch { toastError(c, "Could not open it there. Your message is still here."); }
  };
  return (
    <div ref={box} class="ag-ask">
      <div class="ag-ask-head"><IconButton icon="left" size={13} label="Back" onClick={onBack} /><h3>Ask in</h3></div>
      {find && <input class="inp ag-ask-find" type="search" aria-label="Find a project or workspace" placeholder="Find a project or workspace" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} />}
      <div class="ag-ask-rows ag-ask-places" role="menu" aria-label="Ask in">
        {shown.map((p) => (
          <button key={p.key} type="button" role="menuitem" class="mrow ag-ask-row" data-place={p.key} onClick={() => press(p)}>
            <Icon name={ICON[p.kind]} size={16} />
            <span class="t"><span>{p.name}</span><span class="s">{p.line}</span></span>
          </button>
        ))}
      </div>
      {!shown.length && <p class="ag-ask-say muted" role="status">Nothing has that name.</p>}
      {line && <p class="ag-ask-say muted">{line}</p>}
    </div>
  );
}

/** Over the message box of a chat with nothing in it yet: the project or workspace it is in. */
export function AskedHere({ c, conv }: { c: Controller; conv: Conversation }) {
  const at = placeAt(placesKept(c), chatIsAt(conv, c.mini.context)), name = at?.name ?? conv.project;
  if (!name || conv.bot) return null;
  return <div class="ag-asked-here muted" role="status"><Icon name={ICON[at?.kind ?? "project"]} size={13} /><span>New chat in {name}</span></div>;
}
