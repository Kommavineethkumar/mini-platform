// The costs and payments in their days. The whole list is one stop for Tab: the arrow keys move from entry to entry, Enter opens
// one, Delete deletes it (with an undo).
import { Button, EmptyPanel, Icon, KindTile, ListRow, listStep, MenuItem, pictureOf, Popover, SearchField, useKeepFocus, useListMotion } from "@mini/kit";
import { banknoteGlyph, receiptGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { dayName, dayTitle } from "./days";
import { useChanged } from "./motion";
import { costs, type Desk, type EntryOut, type GroupFull, minorOf, paidAs, personCalled } from "./shared";
import { columnDecimals } from "./viewMoney";
import { foundWords, paymentWords, questionWords } from "./words";

/** Entries drawn at first; a button draws the rest. */
const FIRST = 120;
/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 12;
/** The menu's width, and with the line about Spending, which stays whole in large text. */
const MENU = 200, MENU_WIDE = 260;

const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function EntryList({ desk, group: g, newest, fixed, onOpen, onRemove, onSpend, onConfirm, onQuestion }: { desk: Desk; group: GroupFull; newest: string | null; /** Only to look at. */ fixed: boolean; onOpen: (e: EntryOut) => void; onRemove: (e: EntryOut) => void; onSpend: (e: EntryOut) => void; onConfirm: (e: EntryOut, came: boolean) => void; /** Ask about a cost, or take that back. */ onQuestion: (e: EntryOut, open: boolean) => void }) {
  const { say, today } = desk;
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  const [query, setQuery] = useState(""), [at, setAt] = useState<string | null>(null), [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ entry: EntryOut; x: number; y: number; spend?: "add" | "there" } | null>(null);

  const mine = g.people.find((p) => p.me)?.name;
  /** What the menu says about Spending, for a cost I have a part in. An entry deleted there since can be added again. */
  function openMenu(e: EntryOut, at: HTMLElement): void {
    const r = at.getBoundingClientRect(), ready = desk.spending.there && desk.spending.ready && e.shares?.some((s) => s.person === mine && s.part > 0);
    const show = (spend?: "add" | "there"): void => setMenu({ entry: e, x: r.right - (spend ? MENU_WIDE : MENU), y: r.bottom + 4, spend });
    show(ready ? (e.inSpending ? "there" : "add") : undefined);
    if (ready && e.inSpending) costs.call("sharedcosts.spending.state.v1", { group: g.id }).then((s) => { if (s.ready && !s.ids.includes(e.id)) setMenu((m) => (m?.entry === e ? { ...m, spend: "add" } : m)); }, () => {});
  }

  const rows = useMemo(() => g.entries.map((e) => {
    const title = e.kind === "payment" ? paymentWords(personCalled(g, e.from), personCalled(g, e.to)) : e.what;
    // Who wrote it down is worth a word only when it is not the one who paid.
    const added = e.addedBy && !(e.paid?.length === 1 && e.paid[0]?.person === e.addedBy);
    const about = [[e.about, paidAs(e, g.currency, say)].filter(Boolean).join(", "), e.next ? `Every month, next on ${dayName(e.next, today)}` : "", added ? `Added by ${e.addedBy}` : ""].filter(Boolean).join(". "), amount = say(minorOf(e.value, g.currency), g.currency);
    return { e, title, about, amount, asks: e.question ? questionWords(e.question) : "", words: plain([title, about, amount, e.value, e.note, ...(e.paid ?? []).map((p) => p.person), ...(e.shares ?? []).map((s) => s.person)].join(" ")) };
  }), [g, say, today]);
  // Amounts stand under each other, so all are written with as many decimals.
  const decimals = useMemo(() => columnDecimals(g.entries.map((e) => minorOf(e.value, g.currency)), g.currency), [g]);
  const wanted = plain(query).split(/\s+/).filter(Boolean);
  const found = wanted.length ? rows.filter((r) => wanted.every((w) => r.words.includes(w))) : rows;
  const shown = all ? found : found.slice(0, FIRST);
  const comesTo = wanted.length ? foundWords(found.map(({ e }) => ({ kind: e.kind, value: minorOf(e.value, g.currency), mine: minorOf(e.shares?.find((s) => s.person === mine)?.part ?? 0, g.currency) })), g.currency, say, !!mine) : "";
  // In one pass: with years of costs shown, going through them all once for each day took a tenth of a second at every key.
  const days = new Map<string, typeof shown>();
  for (const r of shown) { const of = days.get(r.e.date); if (of) of.push(r); else days.set(r.e.date, [r]); }

  // When the entry the keyboard was on is gone, the one that took its place is next.
  const place = useRef(0), here = shown.findIndex((r) => r.e.id === at);
  if (here >= 0) place.current = here;
  const stop = shown[Math.min(place.current, shown.length - 1)]?.e.id;

  // An entry that is added, moved to another day or taken away, with its day when it is the only one. The rest of a long list, asked for, is simply there.
  useListMotion(box, [...days].flatMap(([d, of]) => [d, ...of.map((r) => r.e.id)]), { still: useChanged(all) });

  useEffect(() => { if (newest) box.current?.querySelector(`[data-entry="${CSS.escape(newest)}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [newest, g]);

  function onKeyDown(ev: KeyboardEvent): void {
    // Down goes from the search box to the first entry that was found.
    if (ev.key === "ArrowDown" && !ev.isComposing && (ev.target as HTMLElement).tagName === "INPUT" && shown[0]) { ev.preventDefault(); setAt(shown[0].e.id); box.current?.querySelector<HTMLElement>("[data-entry] button")?.focus(BY_KEY); return; }
    const row = (ev.target as HTMLElement).closest<HTMLElement>("[data-entry]"), i = shown.findIndex((r) => r.e.id === row?.dataset.entry), now = shown[i];
    if (!now || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "Delete" && !fixed) { ev.preventDefault(); onRemove(now.e); return; }
    const next = shown[listStep(ev.key, i, shown.length) ?? -1];
    if (!next) return;
    ev.preventDefault();
    setAt(next.e.id);
    box.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(next.e.id)}"] button`)?.focus();
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons inside; nothing here is pressed
    <div ref={box} class="days" onKeyDown={onKeyDown}>
      {(rows.length >= SEARCH_FROM || query) && <SearchField label="Search costs" placeholder="Search" value={query} onInput={setQuery} />}
      {/* Always there, so that a screen reader hears it change. */}
      <p class={comesTo ? "found muted" : "sr-only"} role="status">{comesTo}</p>
      {!found.length && <EmptyPanel size="compact" icon="search" announce title={`Nothing found for “${query.trim()}”`} action={{ label: "Show all", onClick: () => setQuery("") }} />}
      {[...days].map(([d, of]) => (
        <section key={d}>
          <h3 class="day mini-home-label" data-flip-key={d}>{dayTitle(d, today)}</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="card-list mini-home-list" role="list">
            {of.map(({ e, title, about, amount, asks }) => (
              <li key={e.id} data-entry={e.id} data-flip-key={e.id} data-new={e.id === newest || undefined}>
                <ListRow wrap aria-label={[title, amount, about, e.note, asks].filter(Boolean).join(", ")} tabIndex={e.id === stop ? 0 : -1} aria-keyshortcuts={fixed ? undefined : "Delete"} onFocus={() => setAt(e.id)} onClick={() => onOpen(e)}
                  lead={e.kind === "payment" ? <KindTile glyph={banknoteGlyph} tone="green" /> : <KindTile {...pictureOf(title, { glyph: receiptGlyph, tone: "amber" })} />} title={title} sub={<>{e.note ? `${about}. ${e.note}` : about}{asks && <>{about && ". "}<span class="asks" data-open={e.question?.kept ? undefined : ""}>{asks}</span></>}</>}
                  trail={<span class="num amount">{say(minorOf(e.value, g.currency), g.currency, decimals)}</span>}
                  actions={!fixed && (
                    <button type="button" class="ib mini-ib" aria-label={`More for ${title}`} title="More" aria-haspopup="menu" aria-expanded={menu?.entry.id === e.id} tabIndex={e.id === stop ? 0 : -1} onFocus={() => setAt(e.id)}
                      onClick={(ev) => openMenu(e, ev.currentTarget)}><Icon name="more" size={16} /></button>
                  )} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {shown.length < found.length && <Button kind="ghost" onClick={() => setAll(true)}>{`Show ${found.length - shown.length} more`}</Button>}
      {menu && (
        <Popover label={`More for ${menu.entry.kind === "payment" ? paymentWords(personCalled(g, menu.entry.from), personCalled(g, menu.entry.to)) : menu.entry.what}`} x={menu.x} y={menu.y} width={menu.spend ? MENU_WIDE : MENU} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={() => { setMenu(null); onOpen(menu.entry); }}>Edit</MenuItem>
          {menu.spend === "add" && <MenuItem icon="chart" onClick={() => { setMenu(null); onSpend(menu.entry); }}>Add my share to Spending</MenuItem>}
          {menu.spend === "there" && <MenuItem icon="check" disabled>In Spending</MenuItem>}
          {menu.entry.confirmed !== undefined && menu.entry.to === mine && <MenuItem icon="check" onClick={() => { setMenu(null); onConfirm(menu.entry, !menu.entry.confirmed); }}>{menu.entry.confirmed ? "Take confirmation back" : "Confirm it came"}</MenuItem>}
          {menu.entry.addedBy && mine && (!menu.entry.question || menu.entry.question.kept) && menu.entry.kind === "cost" && <MenuItem icon="chat" onClick={() => { setMenu(null); onQuestion(menu.entry, true); }}>Ask about this cost…</MenuItem>}
          {menu.entry.question?.mine && <MenuItem icon="x" onClick={() => { setMenu(null); onQuestion(menu.entry, false); }}>Take question back</MenuItem>}
          <MenuItem icon="trash" danger shortcut="Delete" onClick={() => { setMenu(null); onRemove(menu.entry); }}>Delete</MenuItem>
        </Popover>
      )}
    </div>
  );
}
