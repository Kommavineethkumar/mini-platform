// Labs: Sessions by what they are doing. All sessions at once: a small picture of each screen under the same name it has everywhere,
// by project. Typing finds one by its name; one more press finds the words in what every session printed (Lines.tsx). The arrows
// move, Enter goes there and Escape goes back. What can be done with a session is in its menu, on the keys it has in the terminal.
// Pictures are the terminal's own rows, drawn only while they can be seen and at most twice a second. Loaded when it is first opened.
import { Button, Dialog, EmptyPanel, Icon, IconButton, Kbd, MenuItem, MenuSep, Popover, formatShortcut, gridStep, useFocusScope } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SessionView } from "../sessions";
import { countWords, type Going, type Hit, type Hits } from "./find";
import { groups, nameOf, saidRow, tipOf, underLine } from "./model";
import { GroupName, Mark, Nth, useMinute } from "./parts";
import type { Ink, Picture } from "./picture";
import { ResultList, resultItems, useResults, type ResultItem } from "./Lines";

const DRAW_MS = 500;
const WORDS = 7;
/** The row under the cards that looks in what was printed: it is chosen and pressed like a card. */
const TEXT = "\n text";

/** What "run it again" would do with a session now: nothing to say when it cannot. */
export type Again = { do: "run" | "stop"; command: string } | null;

export interface OverviewDeps {
  /** The screen now, at once for a terminal that is here and from the host for one that is not. */
  picture(id: string): Picture | Promise<Picture>;
  /** What the failed command ended with, or null when its output is gone. */
  ending(id: string, lines: number): string[] | null | Promise<string[]>;
  /** Hear when more was printed; null when nobody here would. */
  watch(id: string, printed: () => void): (() => void) | null;
  /** Changes when the host says a session printed something. */
  stamp(id: string): number;
  /** The lines of what a session printed that hold these words. */
  find(id: string, words: string, going: Going): Promise<Hits>;
  /** Which of the terminal's own keys this is. */
  key(e: KeyboardEvent): "close" | "again" | "find" | null;
  keys: { close: string; again: string; find: string };
  againOf(v: SessionView): Again;
  again(id: string, plan: NonNullable<Again>): Promise<void>;
  /** A new shell where this one is. */
  restart(id: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  close(ids: readonly string[]): Promise<void>;
}
export interface OverviewProps {
  views: readonly SessionView[]; activeId: string | null; looking: boolean; nth(v: SessionView): number; deps: OverviewDeps;
  onPick(id: string): void; /** Go to a line of what it printed. */ onLine(id: string, hit: Hit, hits: Hits): void; onNew(): void; onClose(): void;
}

/** The sessions that hold every word that was typed, in their name, folder, branch, command or state. */
export function find(views: readonly SessionView[], query: string): SessionView[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...views];
  return views.filter((v) => { const hay = [nameOf(v), v.title, v.work?.title, v.work?.command, v.work?.project?.name, v.work?.project?.branch, v.cwd, v.agent?.label, v.work?.state === "waiting" ? "needs you waiting" : v.work?.state].join(" ").toLowerCase(); return terms.every((t) => hay.includes(t)); });
}

/** Closing it would stop something. */
export const works = (v: SessionView): boolean => !v.ended && (v.running === true || !!v.fg || !!v.agent || v.work?.state === "running" || v.work?.state === "up" || v.work?.state === "waiting");

export function Overview(p: OverviewProps) {
  const now = Math.max(useMinute(p.looking), Date.now());
  const [q, setQ] = useState(""), [text, setText] = useState(false);
  const [at, setAt] = useState<string | null>(p.activeId);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [asked, setAsked] = useState<readonly string[] | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), body = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  const back = () => input.current?.focus({ preventScroll: true });
  useLayoutEffect(back, []);
  /** After something that takes its time: the keyboard comes back only if it went behind this, not out of a name being typed here. */
  const home = () => { if (!root.current?.contains(document.activeElement)) back(); };
  // A terminal behind this takes the keyboard when it is drawn anew (a new shell in its place, a command run again): not while this is open.
  useEffect(() => {
    const kept = (e: FocusEvent) => { const t = e.target; if (t instanceof Element && root.current && !root.current.contains(t) && !t.closest(".mini-menu, .mini-dialog")) back(); };
    document.addEventListener("focusin", kept);
    return () => document.removeEventListener("focusin", kept);
  }, []);
  // The order of the grid is the one it opened with: a picture that moves away under a finger is worse than one out of order.
  const order = useRef<string[]>([]), first = useRef(true);
  const found = useMemo(() => find(p.views, q), [p.views, q]);
  const all = groups(p.views, order.current, !first.current);
  first.current = false;
  order.current = all.flatMap((g) => g.rows.map((v) => v.id));
  // One that was found and set to work goes by another name now, and stays where the person has it.
  const [held, setHeld] = useState<ReadonlySet<string>>(() => new Set());
  const shown = new Set([...found.map((v) => v.id), ...held]);
  const parts = all.map((g) => ({ ...g, cards: [...g.rows, ...g.ended].filter((v) => shown.has(v.id)) })).filter((g) => g.cards.length);
  const cards = parts.flatMap((g) => g.cards), many = parts.length > 1 || all.length > 1;

  // What the sessions printed, once it was asked for.
  const results = useResults(text, q, () => all.flatMap((g) => [...g.rows, ...g.ended]).map((v) => v.id), p.deps.find);
  const lines = text ? resultItems(results, open).filter((i) => p.views.some((v) => v.id === i.id)) : [];
  const offer = !text && q.trim().length > 1;
  const stops = text ? lines.map((i) => i.key) : [...cards.map((v) => v.id), ...(offer ? [TEXT] : [])];
  const on = at !== null && stops.includes(at) ? at : stops[0] ?? null, domId = (key: string) => `work-card-${key.replace(/\s+/g, "-")}`;
  const sel = useRef(on);
  sel.current = on;
  useEffect(() => { if (on) document.getElementById(domId(on))?.scrollIntoView?.({ block: "nearest" }); }, [on, q]);
  const card = text ? undefined : cards.find((v) => v.id === on);
  const picked = p.views.filter((v) => chosen.has(v.id)), choosing = picked.length > 0;
  const toggle = (id: string) => setChosen((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });

  // Which pictures can be seen. Without an observer (an old webview) all of them count.
  const [seen, setSeen] = useState<ReadonlySet<string> | null>(typeof IntersectionObserver === "undefined" ? null : new Set());
  const ids = cards.map((v) => v.id).join("\n");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !body.current) return;
    const io = new IntersectionObserver((es) => setSeen((s) => { const n = new Set(s); for (const e of es) { const id = (e.target as HTMLElement).dataset.session ?? ""; if (e.isIntersecting) n.add(id); else n.delete(id); } return n; }), { root: body.current, rootMargin: "120px" });
    for (const el of body.current.querySelectorAll("[data-session]")) io.observe(el);
    return () => io.disconnect();
  }, [ids, text]);

  // ---- what a press does
  const lookInText = () => { if (q.trim().length > 1) { setText(true); setOpen(new Set()); setChosen(new Set()); setAt(null); } back(); };
  const go = (key: string) => {
    if (key === TEXT) { lookInText(); return; }
    const i = lines.find((x) => x.key === key);
    if (i) pickLine(i); else if (choosing) toggle(key); else p.onPick(key);
  };
  const pickLine = (i: ResultItem) => { if ("more" in i) { setOpen((s) => new Set(s).add(i.id)); setAt(i.key.replace(/more$/, String(lines.filter((x) => x.id === i.id).length - 1))); back(); } else p.onLine(i.id, i.hit, i.hits); };
  const closeNow = (list: readonly string[]) => {
    const gone = new Set(list), from = cards.findIndex((v) => v.id === (gone.has(on ?? "") ? on : list[0]));
    setAt([...cards.slice(from + 1), ...cards.slice(0, Math.max(from, 0)).reverse()].find((v) => !gone.has(v.id))?.id ?? null);
    setAsked(null); setChosen(new Set());
    void p.deps.close(list).finally(home);
  };
  const close = (list: readonly string[]) => { if (!list.length) return; const views = p.views.filter((v) => list.includes(v.id)); if (list.length > 1 || views.some(works)) setAsked(list); else closeNow(list); };
  const again = (v: SessionView) => { const plan = p.deps.againOf(v); if (!plan) return; if (q) setHeld((s) => new Set(s).add(v.id)); void p.deps.again(v.id, plan).finally(home); };
  const menuOf = (id: string) => { const r = document.getElementById(domId(id))?.getBoundingClientRect(); if (r) setMenu({ x: r.left + 12, y: r.top + 40, id }); };
  const menuView = menu && p.views.find((v) => v.id === menu.id);

  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || composing.current || e.defaultPrevented || naming || asked || menu) return;
    const take = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape") { take(); if (choosing) setChosen(new Set()); else if (text) { setText(false); setAt(null); } else if (q) setQ(""); else p.onClose(); return; }
    const own = p.deps.key(e);
    if (own || ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f")) {
      take();
      if (e.repeat) return;
      if (own === "close") close(choosing ? picked.map((v) => v.id) : card ? [card.id] : []);
      else if (own === "again") { if (card) again(card); }
      else lookInText();
      return;
    }
    if (e.target instanceof HTMLButtonElement) return;
    if (e.key === "Enter") { e.preventDefault(); if (sel.current && !e.repeat) go(sel.current); return; }
    if (e.key === "F2" && card) { take(); setNaming(card.id); return; }
    if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && card) { take(); menuOf(card.id); return; }
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (!q && card && !e.repeat && (e.key === " " || e.key === "Delete")) { take(); if (e.key === " ") toggle(card.id); else close(choosing ? picked.map((v) => v.id) : [card.id]); return; }
    // Sideways belongs to the words while there are any.
    if (!/^Arrow/.test(e.key) || ((q || text) && /Left|Right/.test(e.key))) return;
    const rects = stops.map((k) => document.getElementById(domId(k))?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0 });
    const next = gridStep(e.key, stops.indexOf(sel.current ?? ""), stops.length, text ? { columns: 1 } : { rects });
    if (next === null) return;
    e.preventDefault();
    setAt(stops[next] ?? null);
  };

  return (
    <div ref={root} class="allsess" role="dialog" aria-modal="true" aria-label="All sessions" data-mini-region="all-sessions" data-mini-region-label="All sessions" onKeyDown={onKey}>
      <div class="allsess-head">
        {text ? <Button size="sm" kind="ghost" icon="left" onClick={() => { setText(false); setAt(null); back(); }}>All sessions</Button> : <h2>All sessions</h2>}
        <label class="allsess-find">
          <Icon name="search" size={14} />
          <input ref={input} class="inp" type="text" role="combobox" aria-expanded="true" aria-controls="all-sessions" aria-autocomplete="list" aria-activedescendant={on ? domId(on) : undefined} aria-describedby="all-sessions-help" aria-label={text ? "Find in what the sessions printed" : "Find a session"} placeholder={text ? "Find in what the sessions printed" : "Find a session"}
            spellcheck={false} autocomplete="off" value={q} onInput={(e) => { setQ(e.currentTarget.value); setAt(null); setHeld(new Set()); if (!e.currentTarget.value) setText(false); }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; setQ(e.currentTarget.value); }} />
        </label>
        <IconButton icon="x" label="Close" onClick={p.onClose} />
      </div>
      <div class="sr-only" id="all-sessions-help">Space chooses a session, F2 renames it, and the menu key shows what else can be done with it.</div>
      <div class="sr-only" role="status">{text ? (results.busy ? "" : results.found.length ? countWords(results.found.map((f) => f.hits)) : results.words ? "No line found" : "") : choosing ? `${picked.length} chosen` : q ? `${cards.length} of ${p.views.length} sessions` : ""}</div>
      <div class="allsess-body" id="all-sessions" ref={body} role="listbox" aria-label={text ? "Lines" : "Sessions"}>
        {text ? <>
          <ResultList r={results} items={lines} views={p.views} on={on} now={now} nth={p.nth} domId={domId} onPick={pickLine} />
          {!lines.length && !results.busy && <EmptyPanel icon="search" level={3} title={q.trim().length > 1 ? `No session printed “${q.trim()}”` : "Type two letters or more"} body="Only what is still in each terminal's history is looked at, on this computer." actions={<Button onClick={() => { setText(false); back(); }}>Back to the sessions</Button>} />}
        </> : <>
          {parts.map((g) => (
            // biome-ignore lint/a11y/useAriaPropsSupportedByRole: it has the name only when it is a group
            <div key={g.key} role={many ? "group" : "presentation"} aria-label={many ? [g.name, g.branch].filter(Boolean).join(", ") : undefined} class="allsess-group">
              {many && <div class="allsess-name" aria-hidden="true" title={g.key}><GroupName g={g} /></div>}
              <div class="allsess-grid" role="presentation">
                {g.cards.map((v) => (
                  // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: the field keeps the keyboard and names the chosen card (aria-activedescendant)
                  <div key={v.id} id={domId(v.id)} data-session={v.id} data-chosen={chosen.has(v.id) ? "" : undefined} class={`wcard ${v.work?.state ?? "idle"}`} role="option" aria-selected={v.id === on} aria-current={v.id === p.activeId ? "true" : undefined} aria-label={`${chosen.has(v.id) ? "Chosen: " : ""}${saidRow(v, now, many, p.nth(v))}`} title={naming === v.id ? undefined : tipOf(v)}
                    onClick={(e) => { if (naming === v.id) return; setAt(v.id); if (e.metaKey || e.ctrlKey || choosing) { toggle(v.id); back(); } else p.onPick(v.id); }}
                    onContextMenu={(e) => { e.preventDefault(); setAt(v.id); setMenu({ x: e.clientX, y: e.clientY, id: v.id }); }}>
                    <div class="wcard-top">
                      {chosen.has(v.id) ? <span class="wmark wtick" aria-hidden="true"><Icon name="check" size={12} /></span> : v.work && <Mark work={v.work} />}
                      {naming === v.id
                        ? <NameField view={v} onDone={(name) => { setNaming(null); back(); if (name !== null) void p.deps.rename(v.id, name); }} />
                        : <span class="t"><b>{nameOf(v)}<Nth n={p.nth(v)} /></b><span>{underLine(v, now, many).join(" · ")}</span></span>}
                      {/* The keyboard has the menu key; to a screen reader a card is one thing. */}
                      {!choosing && naming !== v.id && <span class="wcard-more" aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); setAt(v.id); const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right, y: r.bottom + 4, id: v.id }); }}><Icon name="more" size={14} /></span>}
                    </div>
                    <Shot id={v.id} failed={v.work?.state === "failed" && !v.agent} live={p.looking && (seen === null || seen.has(v.id))} stamp={p.deps.stamp(v.id)} deps={p.deps} />
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!cards.length && (p.views.length
            ? <p class="wnone">No session is called “{q.trim()}”.</p>
            : <EmptyPanel icon="term" level={3} title="No terminal sessions" body="Start one, and it shows here." actions={<Button kind="primary" icon="plus" onClick={p.onNew}>New session</Button>} />)}
          {offer && !!p.views.length && (
            // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: as the cards
            <div id={domId(TEXT)} role="option" aria-selected={on === TEXT} class="wtext" onClick={lookInText}><Icon name="search" size={14} /><b>Find “{q.trim()}” in what every session printed</b><Kbd>{p.deps.keys.find}</Kbd></div>
          )}
        </>}
      </div>
      {choosing
        ? <div class="allsess-foot chosen"><span>{picked.length} chosen</span><Button size="sm" onClick={() => { setChosen(new Set()); back(); }}>Clear</Button><Button size="sm" kind="danger" onClick={() => close(picked.map((v) => v.id))}>{`Close ${count(picked.length)}`}</Button></div>
        : <div class="allsess-foot" aria-hidden="true"><Kbd>{text ? "↑↓" : "↑↓←→"}</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> {text ? "go to the line" : "go there"} {!text && !q && <><Kbd>{formatShortcut("Space")}</Kbd> choose </>}<Kbd>esc</Kbd> back</div>}
      {menu && menuView && <CardMenu v={menuView} x={menu.x} y={menu.y} again={p.deps.againOf(menuView)} keys={p.deps.keys}
        onShut={() => { setMenu(null); back(); }} onGo={() => p.onPick(menuView.id)} onAgain={() => again(menuView)} onRename={() => setNaming(menuView.id)} onRestart={() => { void p.deps.restart(menuView.id).finally(home); }} onChoose={() => toggle(menuView.id)} onClose={() => close([menuView.id])} />}
      {asked && <AskClose views={p.views.filter((v) => asked.includes(v.id))} onNo={() => { setAsked(null); requestAnimationFrame(back); }} onYes={() => closeNow(asked)} />}
    </div>
  );
}

const count = (n: number) => `${n} ${n === 1 ? "session" : "sessions"}`;

function CardMenu({ v, x, y, again, keys, onShut, ...on }: { v: SessionView; x: number; y: number; again: Again; keys: OverviewDeps["keys"]; onShut(): void; onGo(): void; onAgain(): void; onRename(): void; onRestart(): void; onChoose(): void; onClose(): void }) {
  // Another row's work starts once the menu is gone, so it can take the keyboard.
  const then = (run: () => void) => () => { onShut(); run(); };
  const command = again?.command.split("\n")[0] ?? "", stops = works(v);
  return (
    <Popover x={x} y={y} width={320} onClose={onShut} label={`What to do with ${nameOf(v)}`}>
      <MenuItem icon="term" onClick={then(on.onGo)} shortcut={formatShortcut("Enter")}>Go there</MenuItem>
      {again && <MenuItem icon="refresh" onClick={then(on.onAgain)} shortcut={keys.again} sub={command.length > 60 ? `${command.slice(0, 59)}…` : command}>{again.do === "stop" ? "Stop it and run it again" : "Run it again"}</MenuItem>}
      <MenuItem icon="edit" onClick={then(on.onRename)} shortcut="F2">Rename…</MenuItem>
      <MenuItem icon="check" onClick={then(on.onChoose)} shortcut={formatShortcut("Space")}>Choose</MenuItem>
      <MenuSep />
      {!stops && <MenuItem icon="plus" onClick={then(on.onRestart)}>{v.ended ? "Start a new shell here" : "Replace it with a new shell"}</MenuItem>}
      <MenuItem icon="x" onClick={then(on.onClose)} shortcut={keys.close}>{stops ? "Close…" : "Close"}</MenuItem>
    </Popover>
  );
}

function AskClose({ views, onNo, onYes }: { views: readonly SessionView[]; onNo(): void; onYes(): void }) {
  const busy = views.filter(works), one = views.length === 1 ? views[0] : undefined, few = busy.slice(0, 6);
  return (
    <Dialog alert width={440} title={one ? `Close ${nameOf(one)}?` : `Close ${count(views.length)}?`} onClose={onNo}
      footer={<><Button onClick={onNo}>Cancel</Button><Button kind="danger" onClick={onYes}>{one ? "Close it" : `Close ${count(views.length)}`}</Button></>}>
      {!busy.length ? <p>Nothing is running in them. What they printed goes with them.</p>
        : one ? <p>Something is still running there, and it stops.</p>
        : <><p>{busy.length === 1 ? "This one is still working, and it stops:" : "These are still working, and they stop:"}</p><ul class="wbusy">{few.map((v) => <li key={v.id}>{v.work && <Mark work={v.work} />}<span>{nameOf(v)}</span></li>)}{busy.length > few.length && <li>and {busy.length - few.length} more</li>}</ul></>}
    </Dialog>
  );
}

/** Empty, it goes by what it is doing again. */
function NameField({ view, onDone }: { view: SessionView; onDone(name: string | null): void }) {
  const [name, setName] = useState(view.customName ?? ""), over = useRef(false), el = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { el.current?.focus(); el.current?.select(); }, []);
  const done = (to: string | null) => { if (over.current) return; over.current = true; const next = to?.trim().slice(0, 80) ?? null; onDone(next === (view.customName ?? "") ? null : next); };
  return <input ref={el} class="inp wname" value={name} maxLength={80} aria-label="Session name" placeholder={view.work?.title ?? view.title} onInput={(e) => setName(e.currentTarget.value)} onClick={(e) => e.stopPropagation()} onBlur={() => done(name)}
    onKeyDown={(e) => { if (e.isComposing) return; e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); done(name); } else if (e.key === "Escape") { e.preventDefault(); done(null); } }} />;
}

/** A line in its colours. */
function inked(line: string, inks: readonly Ink[]): (string | HTMLElement)[] {
  const out: (string | HTMLElement)[] = [];
  let at = 0;
  for (const i of inks) {
    if (i.from > at) out.push(line.slice(at, i.from));
    const el = document.createElement("span");
    el.style.color = i.color; el.textContent = line.slice(i.from, i.to);
    out.push(el); at = i.to;
  }
  if (at < line.length) out.push(line.slice(at));
  return out;
}

/** One screen, small. Of a command that failed the last lines instead, large enough to read. */
function Shot({ id, failed, live, stamp, deps }: { id: string; failed: boolean; live: boolean; stamp: number; deps: OverviewDeps }) {
  const pre = useRef<HTMLPreElement>(null), was = useRef("");
  const [words, setWords] = useState(false);
  useEffect(() => {
    if (!live) return;
    let gone = false, last = 0, t: ReturnType<typeof setTimeout> | null = null;
    const put = (x: Picture) => {
      const el = pre.current, key = JSON.stringify(x);
      if (gone || !el || key === was.current) return;
      was.current = key;
      if (x.inks?.some((l) => l.length)) el.replaceChildren(...x.lines.flatMap((l, i) => [...(i ? ["\n"] : []), ...inked(l, x.inks?.[i] ?? [])])); else el.textContent = x.lines.join("\n");
      el.style.setProperty("--cols", String(x.cols));
    };
    const draw = () => {
      t = null; last = Date.now();
      const end = failed ? deps.ending(id, WORDS) : null;
      const read = (lines: string[]) => { if (gone) return; setWords(true); put({ lines, cols: 1 }); };
      if (end instanceof Promise) { void end.then(read, () => {}); return; }
      if (end?.length) { read(end); return; }
      setWords(false);
      const got = deps.picture(id);
      if (got instanceof Promise) void got.then(put, () => {}); else put(got);
    };
    draw();
    const off = deps.watch(id, () => { t ??= setTimeout(draw, Math.max(0, last + DRAW_MS - Date.now())); });
    return () => { gone = true; if (t) clearTimeout(t); off?.(); };
  }, [id, failed, live, stamp, deps]);
  return <div class={`wshot${words ? " words" : ""}`} aria-hidden="true"><pre ref={pre} /></div>;
}
