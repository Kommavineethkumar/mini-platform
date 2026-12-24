// "Bring things to a meeting" in the event dialog (bring.ts): a short list only this person sees, one press to open all of it, and a
// search over the other apps to add to it. One quiet line until something is there.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, Icon, IconButton, ListRow, useListMotion } from "@mini/kit";
import {
  BRING_MAX, addThing, broughtTo, countSaid, lastBrought, putBack, removeThing, sameKey, setEvery, thingIcon, thingWhere,
  type BringTo, type Brought, type Kept,
} from "./bring";
import { changedSaid, useChanged } from "./bringChanged";
import { canAsk, find, foundWhere, typedPage, type FindClient, type Found } from "./bringFind";
import { openAll, openThing, type BringHost } from "./bringOpen";
import { OWN_ESCAPE } from "./EditLine";
import { dayFromKey } from "./model";
import { RowMenu } from "./OutcomeRows";
import { openLinksAsGroup } from "./openLinks";
import { cut } from "./talk";
import type { BringStore } from "./useBring";

export const bringClient: FindClient = {
  invoke: (action, input) => mini.call(action, input) as Promise<unknown>,
  actions: () => mini.cap<unknown>("actions.invoke", "list", {}),
};
export const bringHost: BringHost = {
  request: (method, path) => mini.request<unknown>(method as "GET", path),
  openView: (o) => mini.ui.openView(o),
  send: (o) => mini.intents.send(o),
  openPages: (urls, name, current) => openLinksAsGroup({ invoke: (action, input) => mini.call(action, input) as Promise<never>, openView: (o) => mini.ui.openView(o) }, urls, name, current),
};
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Typing settles this long before the apps are asked. */
const SETTLE_MS = 180;

export interface BringListProps {
  store: BringStore;
  to: BringTo;
  /** The event's title: the name of the group its pages open in. */
  title: string;
  /** Other people see the event, so it is worth saying that they don't see this. */
  shared: boolean;
  /** When the time before this one ended, for a repeating event (bringChanged.ts). */
  last: number | null;
  /** Whether the schedule this was drawn for is still the one shown. */
  current: () => boolean;
}

export function BringList({ store, to, title, shared, last: before, current }: BringListProps) {
  const heading = useId();
  const kept = store.of(to.event);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [seen, setSeen] = useState(0);
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<void> } | null>(null);
  const root = useRef<HTMLElement>(null), live = useRef(true), here = useRef(current);
  here.current = current;
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    store.load(to.event);
    try { return mini.on("visibility", (v) => { if (v) { store.load(to.event, true); setSeen((n) => n + 1); } }); } catch { return undefined; /* not hosted */ }
  }, [to.event]);
  const items = kept ? broughtTo(kept, to) : [], last = kept ? lastBrought(kept, to) : null;
  const changed = useChanged(bringClient, items, seen);
  useListMotion(root, items.map((b) => b.id), { ready: !!kept });
  /** Where focus goes once what had it is gone. */
  const wanted = useRef<string | null>(null);
  useLayoutEffect(() => {
    const at = wanted.current;
    if (!at) return;
    const el = root.current?.querySelector<HTMLElement>(at);
    if (el) { wanted.current = null; el.focus(); }
  });
  if (!kept) return null;

  const still = () => live.current && here.current();
  const run = async (work: () => Promise<void>) => {
    setProblem(null);
    setSaid(null);
    try { await work(); } catch (e) { if (live.current) setProblem(explain(e)); }
  };
  const change = (fn: (k: Kept) => Kept) => store.change(to.event, (k) => ({ kept: fn(k), said: undefined }));
  const add = (things: readonly { title: string; what: Brought["what"] }[]) => run(async () => {
    const done = await store.change(to.event, (was) => {
      const ids: string[] = [];
      let k = was, full = false;
      for (const t of things) {
        const r = addThing(k, to, t, Date.now(), crypto.randomUUID());
        if (r.ok) { k = r.kept; ids.push(r.item.id); } else if (r.why === "full") full = true;
      }
      return { kept: k, said: { ids, full } };
    });
    if (!live.current) return;
    if (done.full) setProblem(`One meeting holds ${BRING_MAX} things. Remove one first.`);
    const one = done.ids.length === 1 ? things[0]?.title : undefined;
    if (done.ids.length > 0) setSaid({ text: one ? `Added “${cut(one, 60)}”.` : `Added ${countSaid(done.ids.length)}.`, undo: async () => { await change((k) => done.ids.reduce(removeThing, k)); } });
  });
  const remove = (b: Brought) => run(async () => {
    wanted.current = ".bring-more, [role=combobox]";
    await change((k) => removeThing(k, b.id));
    if (live.current) setSaid({ text: `Removed “${cut(b.title, 60)}”.`, undo: async () => { await change((k) => putBack(k, b)); } });
  });
  const every = (b: Brought, on: boolean) => run(async () => {
    await change((k) => setEvery(k, to, b.id, on));
    if (live.current) setSaid({ text: on ? `“${cut(b.title, 60)}” comes every time now.` : `“${cut(b.title, 60)}” is only for this time now.` });
  });
  const open = (b: Brought) => run(async () => {
    const wrong = await openThing(b, title, bringHost, still);
    if (wrong && live.current) setProblem(wrong);
  });
  const openThem = () => run(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await openAll(items, title, bringHost, still);
      if (r.said) try { mini.ui.toast(r.said); } catch { /* said when they come back */ }
      if (r.problem) { if (live.current) setProblem(r.problem); else mini.ui.toastError(r.problem); }
    } finally { if (live.current) setBusy(false); }
  });

  const lastDay = last && dayFromKey(last.day);
  const closeAdd = () => { wanted.current = ".bring-more"; setAdding(false); };
  return (
    <section ref={root} class="bring" aria-labelledby={heading}>
      <div class="bring-head">
        <h3 class="lbl" id={heading}>Have ready{items.length > 0 && <span class="sr-only">, {countSaid(items.length)}</span>}</h3>
        {items.length > 1 && <Button type="button" size="sm" icon="popout" busy={busy} onClick={() => void openThem()}>Open all {items.length}</Button>}
        {!adding && <Button type="button" size="sm" kind="ghost" icon="plus" class="bring-more" label="Add something to have ready" onClick={() => { setProblem(null); setSaid(null); setAdding(true); }}>Add</Button>}
      </div>
      {items.length === 0 && !adding && <p class="bring-said">Notes, files and pages for this meeting, one press away.{shared ? " Only you see them." : ""}</p>}
      {items.length > 0 && (
        <ul class="bring-list">
          {items.map((b) => (
            <li key={b.id} class="bring-row" data-flip-key={b.id}>
              <ListRow title={<bdi>{b.title}</bdi>} tip={b.title} sub={[thingWhere(b.what), to.day && b.day === undefined && "Every time", changedSaid(b, changed.get(b.id), before, Date.now())].filter(Boolean).join(" · ")}
                lead={<span class="bring-mark"><Icon name={thingIcon(b.what)} size={14} /></span>} onClick={() => void open(b)} aria-label={`Open “${b.title}”`} />
              <RowMenu label={`More for “${cut(b.title, 60)}”`} name="What to do with this" groups={[
                to.day ? [b.day === undefined ? { icon: "cal", words: "Only this time", run: () => void every(b, false) } : { icon: "refresh", words: "Have it ready every time", run: () => void every(b, true) }] : [],
                [{ icon: "trash", words: "Remove from this meeting", run: () => void remove(b) }],
              ]} />
            </li>
          ))}
        </ul>
      )}
      {last && lastDay !== null && !adding && (
        <p class="bring-said">
          Last time, {new Date(lastDay).toLocaleDateString(undefined, { day: "numeric", month: "short" })}: {last.items.slice(0, 2).map((b) => cut(b.title, 40)).join(", ")}{last.items.length > 2 ? ` and ${last.items.length - 2} more` : ""}.{" "}
          <Button type="button" size="sm" kind="ghost" onClick={() => void add(last.items)}>{last.items.length === 1 ? "Add it again" : "Add them again"}</Button>
        </p>
      )}
      {adding && <FindThing chosen={items} onPick={(f) => add([{ title: f.title, what: f.what }])} onClose={closeAdd} />}
      {items.length > 0 && shared && !adding && <p class="bring-said">Only you see this list.</p>}
      <div class="bring-news" role="status">
        {said && <>{said.text}{said.undo && <Button type="button" size="sm" kind="ghost" onClick={() => { const { undo } = said; if (undo) { wanted.current = ".bring-more, [role=combobox]"; void run(undo); } }}>Undo</Button>}</>}
      </div>
      {problem && <ErrorNote error={problem} />}
    </section>
  );
}

/** One field over every app here. Arrow keys move, Enter adds and stays for the next one, Escape leaves the field and not the dialog. */
function FindThing({ chosen, onPick, onClose }: { chosen: readonly Brought[]; onPick: (f: Found) => Promise<void>; onClose: () => void }) {
  const id = useId(), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: Found[]; done: boolean }>({ q: "", rows: [], done: false });
  const [at, setAt] = useState(0);
  const can = useRef<Promise<ReadonlySet<string>> | null>(null);
  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    let alive = true;
    can.current ??= canAsk(bringClient);
    const timer = setTimeout(() => {
      void can.current?.then((ids) => (alive ? find(bringClient, ids, q, (rows) => { if (alive) setFound({ q, rows, done: false }); }) : null))
        .then((rows) => { if (alive && rows) setFound({ q, rows, done: true }); });
    }, q ? SETTLE_MS : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [q]);
  const typed = typedPage(q), had = new Set(chosen.map((b) => sameKey(b.what)));
  // A whole address is that page and nothing else.
  const rows = typed.found ? [typed.found] : typed.problem ? [] : found.rows;
  const shown = rows.filter((f) => !had.has(sameKey(f.what)));
  const on = Math.min(at, shown.length - 1), pick = shown[on];
  useLayoutEffect(() => { list.current?.querySelector("[data-active]")?.scrollIntoView?.({ block: "nearest" }); }, [on]);
  const take = (f: Found | undefined) => {
    if (!f) return;
    input.current?.focus();
    void onPick(f);
    if (typed.found) setQ("");
  };
  const settled = found.done && found.q === q;
  return (
    <div class="bring-find" {...{ [OWN_ESCAPE]: "" }}>
      <div class="bring-field">
        <input ref={input} class="inp bring-input" type="text" role="combobox" autocomplete="off" autocapitalize="off" spellcheck={false} maxLength={2048}
          aria-label="Find a note, file, page or app to have ready" aria-expanded={shown.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={pick ? `${id}-${on}` : undefined} aria-describedby={typed.problem ? `${id}-p` : undefined} aria-invalid={typed.problem ? true : undefined}
          placeholder="Find a note, file or page, or paste a link" value={q}
          onInput={(e) => { setQ(e.currentTarget.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (shown.length) setAt((on + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length); }
            else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) take(pick); }
            else if (e.key === "Escape") { e.preventDefault(); if (q) { setQ(""); setAt(0); } else onClose(); }
          }} />
        <IconButton icon="check" label="Done adding" title="Done" onClick={onClose} />
      </div>
      {typed.problem && <p class="bring-said" id={`${id}-p`} role="alert">{typed.problem}</p>}
      <div ref={list} class="bring-found" id={`${id}-list`} role="listbox" aria-label={q.trim() ? "Found" : "Recent"}>
        {shown.map((f, i) => (
          <ListRow key={sameKey(f.what)} id={`${id}-${i}`} role="option" active={i === on} selected={i === on} size="sm" title={<bdi>{f.title}</bdi>} tip={f.title} meta={foundWhere(f)}
            lead={<span class="bring-mark"><Icon name={thingIcon(f.what)} size={14} /></span>} onMouseMove={() => { if (i !== on) setAt(i); }} onClick={() => take(f)} />
        ))}
      </div>
      {shown.length === 0 && !typed.problem && <p class="bring-said" role="status">{!settled ? "Looking…" : q.trim() ? "Nothing here matches that. Try fewer words, or paste a link." : "Type to find something, or paste a link."}</p>}
    </div>
  );
}
