// "2FA codes": the current code of every login that has one, on one screen. Mini makes them from keys that stay in the vault
// (crates/mini-caps/src/vault_codes.rs) and answers for all of them in one call. A code is held here only while this is in view.
import { Banner, Button, EmptyPanel, Icon, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AddCode } from "./later";
import { type CodeDraft, noCode, type NewWithCode } from "./codeDraft";
import { refusalMessage } from "./approval";
import { filterItems, itemLine, siteLabel, type Item } from "./core";
import { focusFell } from "./focus";
import { favouritesFirst } from "./orderCore";
import { grouped } from "./otpauth";
import "./codes.css";

export interface Live { code: string; next: string | null; digits: number; period: number; /** When it changes, in Unix ms. */ until: number }
/** Seconds before a code goes when the one after it shows too. */
const NEXT_S = 10;
/** Codes are covered when the window has been left this long: long enough to type one into the window beside it. */
export const AWAY_MS = 30_000;
const COPIED_MS = 2_000;
/** From how many codes on there is a search. */
const SEARCH_FROM = 6;

export function readCodes(answer: { codes?: unknown[] } | null | undefined, now = Date.now()): Map<string, Live | null> {
  const out = new Map<string, Live | null>();
  for (const c of (answer?.codes ?? []) as Record<string, unknown>[]) {
    if (typeof c?.id !== "string") continue;
    const period = Number(c.period), left = Number(c.secondsRemaining);
    out.set(c.id, typeof c.code === "string" && period > 0 && left > 0 ? { code: c.code, next: typeof c.next === "string" ? c.next : null, digits: c.code.length, period, until: now + left * 1000 } : null);
  }
  return out;
}
/** Codes whose time is over give way to the one after them, so nothing out of date is on screen while Mini is asked again. */
export function turn(codes: Map<string, Live | null>, now: number): Map<string, Live | null> | null {
  let turned = false;
  const out = new Map<string, Live | null>();
  for (const [id, live] of codes) {
    if (!live || now < live.until) { out.set(id, live); continue; }
    turned = true;
    if (live.next && now < live.until + live.period * 1000) out.set(id, { ...live, code: live.next, next: null, until: live.until + live.period * 1000 });
  }
  return turned ? out : null;
}

export function Codes({ draft, onDraft, items, logins, waitingOn, onCopy, onSaid, onOpen, onCreate, onSaved, onClose }: {
  /** A code being added; null: the list. */
  draft: CodeDraft | null;
  onDraft: (change: (was: CodeDraft | null) => CodeDraft | null) => void;
  /** The logins with 2FA, in the order of the list. */
  items: readonly Item[];
  logins: readonly Item[];
  waitingOn: <T>(work: Promise<T>) => Promise<T>;
  onCopy: (text: string) => Promise<boolean>;
  onSaid: (text: string) => void;
  onOpen: (item: Item) => void;
  onCreate: (start: NewWithCode) => void;
  /** A key was saved, so the logins are read again. */
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const [codes, setCodes] = useState<Map<string, Live | null> | null>(null);
  const [problem, setProblem] = useState("");
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(Date.now);
  const [covered, setCovered] = useState(false);
  const [copied, setCopied] = useState("");
  const adding = !!draft, setAdding = (on: boolean) => onDraft(() => on ? noCode() : null);
  // What came of an export is read once: shown again after Vault was hidden, its codes would stand there to be added.
  useLayoutEffect(() => { if (draft?.finished) setAdding(false); }, []);
  const [fresh, setFresh] = useState("");
  const [stop, setStop] = useState(0);
  const card = useRef<HTMLElement>(null), search = useRef<HTMLInputElement>(null);
  const alive = useRef(true), asked = useRef(0), held = useRef(codes);
  held.current = codes;

  async function load() {
    const id = ++asked.current;
    try {
      const next = readCodes(await waitingOn(Promise.resolve().then(() => mini.vault.totpCodes())));
      if (!alive.current || id !== asked.current) return;
      setNow(Date.now()); setCodes(next); setProblem("");
    } catch (error) { if (alive.current && id === asked.current) { setCodes(null); setProblem(refusalMessage(error, "Mini could not make the codes. Check that the vault is unlocked and try again.")); } }
  }
  const has = items.map(item => item.id).join();
  useEffect(() => { alive.current = true; if (items.length) void load(); return () => { alive.current = false; asked.current++; }; }, [has]);
  // Left for a while, the digits are covered and forgotten. They are made again on the way back.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, away = false;
    const left = () => { clearTimeout(timer); timer = setTimeout(() => { away = true; asked.current++; setCovered(true); setCodes(null); }, AWAY_MS); };
    const back = () => { clearTimeout(timer); if (!away) return; away = false; setCovered(false); void load(); };
    window.addEventListener("blur", left); window.addEventListener("focus", back); window.addEventListener("pointerdown", back);
    return () => { clearTimeout(timer); window.removeEventListener("blur", left); window.removeEventListener("focus", back); window.removeEventListener("pointerdown", back); };
  }, []);
  const running = !!codes?.size && !covered;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      const at = Date.now(), next = held.current && turn(held.current, at);
      setNow(at);
      if (next) { held.current = next; setCodes(next); void load(); }
    }, 500);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  // "/" goes to the search here, as it does over the list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || !search.current || /^(INPUT|TEXTAREA|SELECT)$/.test(at?.tagName ?? "")) return;
      e.preventDefault(); search.current.focus(); search.current.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const mode = adding ? "add" : "list", was = useRef(mode);
  useLayoutEffect(() => {
    if (was.current === mode) return;
    was.current = mode;
    if (mode === "list" && focusFell()) (card.current?.querySelector<HTMLElement>(".code-card[data-fresh]") ?? card.current?.querySelector<HTMLElement>(".code-add, .mini-empty-panel .btn") ?? card.current)?.focus({ preventScroll: true });
  }, [mode]);

  const shown = useMemo(() => favouritesFirst(filterItems([...items], query, "all")), [items, query]);
  const tabStop = Math.min(stop, shown.length - 1);
  async function copy(item: Item) {
    const live = codes?.get(item.id);
    if (!live) return;
    if (await onCopy(live.code)) { setCopied(item.id); onSaid(`Code for ${item.name} copied.`); }
  }
  /** Arrows go from card to card as they lie on screen; Home and End to the first and last. */
  function onKey(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    const cards = [...(card.current?.querySelectorAll<HTMLElement>(".code-card") ?? [])], at = cards.indexOf(e.currentTarget as HTMLElement);
    const top = cards[0]?.offsetTop, across = Math.max(1, cards.filter(c => c.offsetTop === top).length);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "ArrowDown" ? at + across : e.key === "ArrowUp" ? at - across : e.key === "Home" ? 0 : e.key === "End" ? cards.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    if (to < 0 && e.key === "ArrowUp") { search.current?.focus(); return; }
    cards[Math.max(0, Math.min(cards.length - 1, to))]?.focus({ focusVisible: true } as FocusOptions);
  }

  return <section ref={card} tabIndex={-1} class="create-card transfer-card codes" aria-labelledby="codes-title" onKeyDown={e => { if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return; if (adding) setAdding(false); else onClose(); }}>
    <div class="card-head">
      <h2 id="codes-title">{adding ? "Add a 2FA code" : "2FA codes"}</h2>
      <span class="codes-head">{!adding && items.length > 0 && <Button size="sm" icon="plus" class="code-add" onClick={() => { setFresh(""); setAdding(true); }}>Add code</Button>}
        <IconButton icon="x" label={adding ? "Close adding a code" : "Close 2FA codes"} onClick={() => adding ? setAdding(false) : onClose()} /></span>
    </div>
    {draft ? <AddCode draft={draft} onDraft={change => onDraft(was => was && change(was))} logins={logins} waitingOn={waitingOn} onCreate={onCreate} onSaved={async (id, name) => { await onSaved(); setQuery(""); setFresh(id); setAdding(false); onSaid(`${name} has 2FA codes now.`); }}
      onMany={onSaved} onDone={() => { setQuery(""); setAdding(false); }} />
      : !items.length ? <EmptyPanel size="compact" icon="clock" title="No 2FA codes yet" body="When a site asks you to set up an authenticator app, give Vault the setup key instead. The codes show here." action={{ label: "Add code", icon: "plus", onClick: () => setAdding(true) }} />
      : <>
        {problem && <Banner role="status" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{problem}</Banner>}
        {items.length >= SEARCH_FROM && <label class="search codes-search"><Icon name="search" size={14} /><span class="sr-only">Search codes</span>
          <input ref={search} type="search" autoCapitalize="none" autoCorrect="off" spellcheck={false} placeholder="Search codes" value={query} onInput={e => { setQuery(e.currentTarget.value); setStop(0); }}
            onKeyDown={e => {
              if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); return; }
              const first = e.key === "ArrowDown" || (e.key === "Enter" && query.trim()) ? card.current?.querySelector<HTMLElement>(".code-card") : null;
              if (first) { e.preventDefault(); first.focus({ focusVisible: true } as FocusOptions); if (e.key === "Enter") first.click(); }
            }} /></label>}
        {!shown.length && <p class="transfer-text" role="status">No code matches “{query.trim()}”.</p>}
        <ul class="code-list">{shown.map((item, index) => {
          const live = codes?.get(item.id), left = live ? Math.max(0, Math.ceil((live.until - now) / 1000)) : 0, soon = !!live && left <= NEXT_S, broken = codes?.get(item.id) === null;
          const under = item.username || itemLine(item);
          return <li key={item.id}>
            {broken ? <div class="code-card broken"><CardHead item={item} under={under} />
              <p class="code-broken">The saved setup key cannot be read. Set 2FA up again on the site, then add the new key.</p>
              <Button size="sm" kind="ghost" onClick={() => onOpen(item)}>Show login</Button></div>
              : <button type="button" class="code-card" data-soon={soon ? "" : undefined} data-fresh={fresh === item.id ? "" : undefined} disabled={!live && !covered} tabIndex={index === tabStop ? 0 : -1} onFocus={() => setStop(index)} onKeyDown={onKey}
                aria-label={`Copy the 2FA code for ${item.name}${under ? `, ${under}` : ""}`} aria-describedby={live ? `code-said-${index}` : undefined} title="Copy" onClick={() => void copy(item)}>
                <CardHead item={item} under={under} />
                <span class="code-digits" aria-hidden={!live}>{live ? <span key={live.code} class="code-in">{grouped(live.code)}</span> : "••• •••"}</span>
                <span class="code-foot">{copied === item.id ? <span class="code-copied"><Icon name="check" size={12} />Copied</span> : live ? <span>{left} s left</span> : <span>{covered ? "Hidden while you are away" : "…"}</span>}
                  {soon && live?.next && <span class="code-next">next {grouped(live.next)}</span>}</span>
                {live && <span class="code-bar" aria-hidden="true"><Drain key={live.until} period={live.period} until={live.until} /></span>}
              </button>}
            {/* The button's name takes the place of what stands in it, so the digits are told beside it, one by one. */}
            {live && !broken && <span id={`code-said-${index}`} hidden>{[...live.code].join(" ")}</span>}
            {fresh === item.id && <p class="code-fresh" role="status">Type this code on the site to finish setting it up.</p>}
          </li>;
        })}</ul>
      </>}
  </section>;
}

/** The time left, running down by itself: where it starts is worked out once, so a new second does not move it. */
function Drain({ period, until }: { period: number; until: number }) {
  const [style] = useState(() => ({ animationDuration: `${period}s`, animationDelay: `${Math.min(0, Math.round(until - Date.now() - period * 1000))}ms` }));
  return <span style={style} />;
}

function CardHead({ item, under }: { item: Item; under: string }) {
  const site = siteLabel(item.site ?? "");
  return <span class="code-head"><span class="item-icon mini-tone" data-tone="blue" aria-hidden="true"><Icon name={item.favourite ? "star" : "globe"} size={16} /></span>
    <span class="item-text"><strong title={site || undefined}>{item.name}</strong>{under && <small>{under}</small>}</span></span>;
}
