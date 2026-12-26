// "Linked items": the sheet at the window's right edge with what an item belongs with in other apps (docs/design/item-links.md).
// Loaded when first opened. Like the team shelf it is no modal: the app beside it stays in view and in use, and Escape closes it.
import { useId, useRef, useState } from "preact/hooks";
import { Button, Empty, ErrorNote, IconButton, ListRow, StatePanel, useExit, useFocusScope, useKeepFocus, useListMotion, useOverlayHold, useScrollEdges } from "@mini/kit";
import type { LinkedRow } from "@mini/types/linkedItem";
import { closeLinkedSheet, findToLink, linkTo, linkedAdding, linkedOf, linkedSheet, loadLinked, openLinked, unlink, wordToTry, type Linkable } from "../state/linkedItems";
import { focusFrontView } from "./focusReturn";
import { ItemPicker } from "./ItemPicker";
import { ItemFacts, StatePill, aboutItem, itemIcon } from "./ItemPreview";
import { LINKED_ITEMS } from "./LinkedButton";
import "./teamSheet.css";
import "./linkedItems.css";

export function LinkedItems() {
  const v = linkedSheet.value;
  return v ? <Sheet key={`${v.appId} ${v.key}`} item={v} /> : null;
}

/** One item: a press opens it in its own app. "Details" folds out what its app says of it. One that can't be shown can only be taken away. */
function Row({ item, row: r, onOpen }: { item: Linkable; row: LinkedRow; onOpen: (r: LinkedRow) => void }) {
  const [more, setMore] = useState(false);
  if (!r.there) {
    return (
      <li data-flip-key={r.id}>
        <ListRow size="lg" lead={itemIcon(r.app)} title={r.appName} sub={<span class="linked-gone">{r.why}</span>}
          trail={<IconButton icon="x" label={`Remove this link to ${r.appName}`} onClick={() => void unlink(item, r)} />} />
      </li>
    );
  }
  return (
    <li data-flip-key={r.id}>
      <ListRow size="lg" lead={itemIcon(r.app)} title={r.title} sub={aboutItem(r)} trail={r.state && <StatePill state={r.state} />} onClick={() => onOpen(r)}
        actions={<>
          {!!r.facts?.length && <IconButton icon={more ? "up" : "down"} label={`Details of ${r.title}`} expanded={more} onClick={() => setMore(!more)} />}
          <IconButton icon="x" label={`Remove the link to ${r.title}`} onClick={() => void unlink(item, r)} />
        </>} />
      {more && <div class="linked-more"><ItemFacts item={r} /></div>}
    </li>
  );
}

function Sheet({ item }: { item: Linkable }) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [adding, setAdding] = useState(() => linkedAdding.peek());
  // Escape in the search leaves the search, not the sheet.
  useFocusScope(box, { onEscape: closeLinkedSheet, canEscape: () => !document.activeElement?.closest(".item-picker"), trap: false, first: [".linked-list .mini-lr-main", ".mini-empty button", "button"] });
  useOverlayHold("sheet");
  useExit(box);
  useScrollEdges(body);
  const state = linkedOf(item), rows = state?.rows ?? [], to = rows.filter((r) => !r.from), from = rows.filter((r) => r.from);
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
          <div class="linked-list" ref={list}>
            {to.length > 0 && <ul class="team-list" aria-label={LINKED_ITEMS}>{to.map((r) => <Row key={r.id} item={item} row={r} onOpen={open} />)}</ul>}
            {from.length > 0 && (
              <section aria-labelledby={`${id}-from`}>
                <h3 class="linked-from" id={`${id}-from`}>Linked from</h3>
                <ul class="team-list" aria-labelledby={`${id}-from`}>{from.map((r) => <Row key={r.id} item={item} row={r} onOpen={open} />)}</ul>
              </section>
            )}
          </div>
        )}
        {rows.some((r) => r.late) && !state?.failed && <div class="linked-add"><Button size="sm" onClick={() => void loadLinked(item)}>Try again</Button></div>}
        {state?.failed && <><ErrorNote error={state.failed} /><div class="linked-add"><Button size="sm" onClick={() => void loadLinked(item)}>Try again</Button></div></>}
        {!state ? <StatePanel kind="loading" title="Looking for linked items" rows={2} />
          : adding ? <ItemPicker verb="Link" find={(words) => findToLink(item, words)} suggest={wordToTry(item.title)} version={rows.length} onPick={(r) => linkTo(item, r)} onDone={stop} />
            : rows.length ? <div class="linked-add">{start}</div>
              : !state.failed && <Empty icon="link" title="Nothing linked yet" sub="Link the note, the event or the bill that belongs with it, and go from one to the other." action={start} />}
      </div>
    </aside>
  );
}
