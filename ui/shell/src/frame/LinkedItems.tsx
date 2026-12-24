// "Linked items": the sheet at the window's right edge with what an item belongs with in other apps (docs/design/item-links.md).
// Loaded when first opened. Like the team shelf it is no modal: the app beside it stays in view and in use, and Escape closes it.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Empty, ErrorNote, IconButton, ListRow, StatePanel, useExit, useFocusScope, useKeepFocus, useListMotion, useOverlayHold, useScrollEdges } from "@mini/kit";
import type { LinkedRow } from "@mini/types/linkedItem";
import { api, explain } from "../api/client";
import { announce } from "../state/announce";
import { closeLinkedSheet, findToLink, linkTo, linkedOf, linkedSheet, loadLinked, openLinked, unlink, type Linkable } from "../state/linkedItems";
import { appById } from "../state/store";
import { focusFrontView } from "./focusReturn";
import { LINKED_ITEMS } from "./LinkedButton";
import "./teamSheet.css";
import "./linkedItems.css";

/** Long enough that a word is not looked up letter by letter. */
const TYPING_MS = 220;

export function LinkedItems() {
  const v = linkedSheet.value;
  return v ? <Sheet key={`${v.appId} ${v.key}`} item={v} /> : null;
}

const about = (r: LinkedRow): string => [`${r.kind} in ${r.appName}`, r.detail].filter(Boolean).join(" · ");
const icon = (app: string) => <AppIcon src={appById.value.has(app) ? api.iconUrl(app) : ""} size={18} fallback="box" />;

function Sheet({ item }: { item: Linkable }) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [adding, setAdding] = useState(false);
  // Escape in the search leaves the search, not the sheet.
  useFocusScope(box, { onEscape: closeLinkedSheet, canEscape: () => !document.activeElement?.closest(".linked-find"), trap: false, first: [".linked-list .mini-lr-main", ".mini-empty button", "button"] });
  useOverlayHold("sheet");
  useExit(box);
  useScrollEdges(body);
  const state = linkedOf(item), rows = state?.rows ?? [];
  useListMotion(list, rows.map((r) => r.id ?? ""));
  useKeepFocus(list); // a row taken off while it has the keyboard hands it to the next one
  const open = (r: LinkedRow) => { if (openLinked(item, r)) { closeLinkedSheet(); focusFrontView(); } };
  const start = <Button kind={rows.length ? undefined : "primary"} size={rows.length ? "sm" : undefined} icon="plus" onClick={() => setAdding(true)}>Link an item</Button>;
  const stop = () => { setAdding(false); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".linked-add button, .mini-empty button")?.focus()); };
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-labelledby={id} class="mini-sheet linked">
      <div class="dh">
        <div class="linked-name">
          <h2 class="tt" id={id}>{LINKED_ITEMS}</h2>
          <div class="st">{`What belongs with ${item.title}. Only you see this.`}</div>
        </div>
        <IconButton icon="x" label="Close" onClick={closeLinkedSheet} />
      </div>
      <div class="db linked-body" ref={body}>
        {rows.length > 0 && (
          <ul class="team-list linked-list" ref={list} aria-label={LINKED_ITEMS}>
            {rows.map((r) => (
              <li key={r.id} data-flip-key={r.id}>
                {r.there
                  ? <ListRow size="lg" lead={icon(r.app)} title={r.title} sub={about(r)} onClick={() => open(r)}
                    actions={<IconButton icon="x" label={`Remove the link to ${r.title}`} onClick={() => void unlink(item, r)} />} />
                  : <ListRow size="lg" lead={icon(r.app)} title={r.appName} sub={<span class="linked-gone">{r.why}</span>}
                    trail={<IconButton icon="x" label={`Remove this link to ${r.appName}`} onClick={() => void unlink(item, r)} />} />}
              </li>
            ))}
          </ul>
        )}
        {state?.failed && <><ErrorNote error={state.failed} /><div class="linked-add"><Button size="sm" onClick={() => void loadLinked(item)}>Try again</Button></div></>}
        {!state ? <StatePanel kind="loading" title="Looking for linked items" rows={2} />
          : adding ? <Find item={item} onDone={stop} />
            : rows.length ? <div class="linked-add">{start}</div>
              : !state.failed && <Empty icon="link" title="Nothing linked yet" sub="Link the note, the event or the bill that belongs with it, and go from one to the other." action={start} />}
      </div>
    </aside>
  );
}

/** Finds an item by its name in the apps that take part. A press links it; the search stays for the next one. */
function Find({ item, onDone }: { item: Linkable; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; rows: LinkedRow[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const words = query.trim(), has = linkedOf(item)?.rows.length;
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => {
    if (!words) { setFound(null); setFailed(null); return; }
    let live = true;
    const t = setTimeout(() => void findToLink(item, words).then((rows) => {
      if (!live) return;
      setFound({ query: words, rows }); setFailed(null);
      announce(rows.length ? `${rows.length} found` : "Nothing found");
    }, (e) => { if (live) setFailed(explain(e)); }), TYPING_MS);
    return () => { live = false; clearTimeout(t); };
  }, [words, has]);
  const pick = async (r: LinkedRow) => {
    if (busy) return;
    setBusy(true); setFailed(null);
    const no = await linkTo(item, r);
    setBusy(false);
    if (no) { setFailed(no); return; }
    setQuery("");
    field.current?.focus();
  };
  return (
    <div class="linked-find" role="search" aria-label="Link an item" onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onDone(); } }}>
      <div class="linked-field">
        <input ref={field} class="inp" type="search" maxLength={200} aria-label="Find an item by its name" placeholder="Name of a note, an event, a bill…" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        <Button size="sm" onClick={onDone}>Done</Button>
      </div>
      {failed && <ErrorNote error={failed} />}
      {found && words && (found.rows.length > 0
        ? <ul class="team-list" aria-label="Found">
          {found.rows.map((r) => <li key={`${r.app} ${r.key}`}><ListRow size="lg" lead={icon(r.app)} title={r.title} sub={about(r)} aria-label={`Link ${r.title}, ${about(r)}`} onClick={() => void pick(r)} /></li>)}
        </ul>
        : <p class="linked-quiet">{`Nothing ${has ? "else " : ""}is called “${found.query}”.`}</p>)}
    </div>
  );
}
