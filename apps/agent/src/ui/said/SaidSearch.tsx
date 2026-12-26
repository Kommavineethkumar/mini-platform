// Search over everything said in the chats, as a page: the messages themselves under the chat they are in, filters, and beside them the
// message with what came before and after. A press opens the chat at that message, with its find bar on the words.
// docs/design/agent-search.md
import { Button, EmptyPanel, Icon, IconButton, LinkButton, SearchField, Select, Skeleton } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { filtersOn, findFor, NO_FILTERS, projectOf, saidExcerpt, saidTerms, searchSaid, type SaidFilters, type SaidGroup, type SaidHas, type SaidHit, type SaidSort, type SaidWhen, type SaidWho } from "../../core/saidSearch";
import { BotFace } from "../BotFace";
import { toastError } from "../common";
import type { Controller, UiState } from "../controller";
import { matchRanges } from "../FindInChat";
import { markWords } from "../foundWords";
import { Markdown } from "../markdown";
import "./said.css";

const WHO: { value: SaidWho; label: string }[] = [{ value: "all", label: "Anyone" }, { value: "you", label: "You" }, { value: "agent", label: "Agent" }];
const WHEN: { value: SaidWhen; label: string }[] = [{ value: "any", label: "Any time" }, { value: "day", label: "Today" }, { value: "week", label: "Last 7 days" }, { value: "month", label: "Last month" }, { value: "year", label: "Last year" }];
const HAS: { value: SaidHas; label: string }[] = [{ value: "any", label: "Any message" }, { value: "code", label: "With code" }, { value: "file", label: "With a file" }, { value: "link", label: "With a link" }];
const SORT: { value: SaidSort; label: string }[] = [{ value: "best", label: "Best match" }, { value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }];
/** Messages shown of a chat until all are asked for, and chats drawn at a time. */
const HITS_FIRST = 3, GROUPS_AT_ONCE = 25;
const TYPE_MS = 140;

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
function when(at: number, now: number): string {
  const d = new Date(at), today = new Date(now), time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return time;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
}
const fullDate = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });

type Highlights = { set: (name: string, h: unknown) => void; delete: (name: string) => void };
const highlights = (): Highlights | undefined => (globalThis as { CSS?: { highlights?: Highlights } }).CSS?.highlights;

/** The message under the pointer or the keyboard, with the one before and after it. */
function Peek({ c, s, group, hit, terms, onOpen }: { c: Controller; s: UiState; group: SaidGroup; hit: SaidHit | undefined; terms: readonly string[]; onOpen: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const lines = c.saidSearch.said.get(group.chat.id)?.lines ?? [], at = hit?.index ?? 0;
  const near = [lines[at - 1], lines[at], lines[at + 1]], mine = lines[at];
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>("[data-said-here]"), api = highlights();
    if (!el || !box.current) return;
    const ranges = terms.flatMap((t) => matchRanges([el], t)).sort((a, b) => a.compareBoundaryPoints(0, b));
    const Make = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (api && Make && ranges.length) api.set("ag-said", new Make(...ranges));
    // The words, or else the top of the message, a little under the top edge.
    const view = box.current.getBoundingClientRect(), to = ranges[0]?.getBoundingClientRect?.() ?? el.getBoundingClientRect();
    box.current.scrollTop += Math.max(0, to.top - view.top - (ranges.length ? view.height / 3 : 12));
    return () => api?.delete("ag-said");
  }, [group.chat.id, mine?.item, terms.join("\n")]);
  return (
    <aside class="sd-peek" aria-label="The message in its chat">
      <header>
        <div class="sd-peek-name"><strong>{group.chat.title}</strong><span>{mine ? fullDate(mine.at) : ""}</span></div>
        <Button size="sm" kind="primary" onClick={onOpen}>Open chat</Button>
      </header>
      <div ref={box} class="sd-peek-body" tabIndex={0} role="region" aria-label="Message">
        {near.map((l, i) => l && (
          <div key={l.item} class="sd-said" data-who={l.who} {...(i === 1 ? { "data-said-here": "" } : {})}>
            <span class="sd-said-who">{l.who === "you" ? "You" : <><BotOrAgent s={s} group={group} />{group.chat.bot ? group.chat.title : "Agent"}</>}</span>
            {l.files && <span class="sd-files">{l.files.map((f, n) => <span key={`${n}${f}`}><Icon name="file" size={12} />{f}</span>)}</span>}
            {l.who === "agent" ? <div class="msg-agent"><Markdown inert text={l.text} /></div> : l.text && <div class="sd-plain">{l.text}</div>}
          </div>
        ))}
      </div>
    </aside>
  );
}
const BotOrAgent = ({ s, group }: { s: UiState; group: SaidGroup }) => (group.chat.bot ? <BotFace s={s} bot={group.chat} size="xs" still /> : <Icon name="agent" size={13} />);

export function SaidSearch({ c, s, start, onOpen }: { c: Controller; s: UiState; /** What it opened with. */ start: string; /** A chat is on its way: the page goes. */ onOpen: () => void }) {
  const [query, setQuery] = useState(start);
  const [q, setQ] = useState(start);
  const [f, setF] = useState<SaidFilters>(NO_FILTERS);
  const [sort, setSort] = useState<SaidSort>("best");
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [again, setAgain] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [shown, setShown] = useState(GROUPS_AT_ONCE);
  const [all, setAll] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  const box = () => page.current?.querySelector<HTMLInputElement>('.sd-top input[type="search"]');

  useEffect(() => { box()?.focus(); box()?.select(); void c.saidSearch.recent().then(setRecent); return () => c.saidSearch.rest(); }, []);
  useEffect(() => { const t = setTimeout(() => setQ(query), query ? TYPE_MS : 0); return () => clearTimeout(t); }, [query]);
  const terms = useMemo(() => saidTerms(q), [q]);
  const asked = terms.length > 0 || filtersOn(f) > 0;

  // Read what is not known yet as soon as something is looked for. A chat that changed meanwhile is read again.
  const known = s.convs.map((x) => `${x.id}:${x.updatedAt}`).join("\n");
  useEffect(() => {
    if (!asked || !s.ready) return;
    let alive = true, drawn = 0;
    void c.saidSearch.read(s.convs, terms, (done, total) => {
      const now = performance.now();
      // Drawn a few times a second at most: a search over hundreds of chats is one list that grows, not a flicker.
      if (alive && (done === total || now - drawn > 180)) { drawn = now; setProgress({ done, total }); }
    }, () => alive).then((bad) => { if (alive) setFailed(bad); });
    return () => { alive = false; };
  }, [asked, known, s.ready, again, terms.join("\n")]);

  const now = Date.now();
  const found = useMemo(() => searchSaid(s.convs, c.saidSearch.said, q, f, sort, Date.now()), [q, f, sort, progress, known]);
  useEffect(() => { setShown(GROUPS_AT_ONCE); setAll(new Set()); setAt(undefined); page.current?.querySelector(".sd-list")?.scrollTo?.({ top: 0 }); }, [q, f, sort]);
  const reading = asked && (!progress || progress.done < progress.total);
  const rowsOf = (g: SaidGroup) => (all.has(g.chat.id) ? g.hits : g.hits.slice(0, HITS_FIRST));
  const keyOf = (g: SaidGroup, h?: SaidHit) => `${g.chat.id}#${h?.line.item ?? ""}`;
  const groups = found.groups.slice(0, shown);
  const rows = groups.flatMap((g) => (g.hits.length ? rowsOf(g).map((h) => ({ g, h: h as SaidHit | undefined })) : [{ g, h: undefined }]));
  const picked = rows.find(({ g, h }) => keyOf(g, h) === at) ?? rows[0];

  const projects = useMemo(() => {
    const by = new Map<string, string>();
    for (const x of s.convs) if (!x.bot && projectOf(x)) by.set(projectOf(x), x.project || x.projectId || "");
    return [...by].sort((a, b) => a[1].localeCompare(b[1]));
  }, [known]);
  const bots = useMemo(() => s.convs.filter((x) => x.bot).sort((a, b) => a.title.localeCompare(b.title)), [known]);
  const places = [{ value: "", label: "All chats" }, ...projects.map(([key, label]) => ({ value: `project:${key}`, label })), ...(bots.length ? [{ value: "bots", label: "All bots" }] : []), ...bots.map((b) => ({ value: `bot:${b.id}`, label: b.title }))];

  const open = (g: SaidGroup, h: SaidHit | undefined) => {
    if (terms.length) void c.saidSearch.remember(q);
    const item = h?.line.item;
    // The page goes first, so the chat's own thread is there to land in; one already open is on screen at once.
    onOpen();
    void c.saidSearch.openAt(g.chat.id, item, h ? findFor(h.line, q) : "").catch((e: unknown) => toastError(c, e instanceof Error ? e.message : String(e)));
  };
  const look = (words: string) => { setQuery(words); setQ(words); box()?.focus(); };
  const change = (patch: Partial<SaidFilters>) => setF((x) => ({ ...x, ...patch }));

  /** Down from the box goes to the first message, the arrows go through them, and Up from the first goes back to the box. */
  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const list = [...(page.current?.querySelectorAll<HTMLElement>("[data-said-row]") ?? [])], on = document.activeElement as HTMLElement | null, i = on ? list.indexOf(on) : -1;
    const inBox = on === box();
    if (e.key === "Enter" && inBox && picked && query === q) { e.preventDefault(); open(picked.g, picked.h); return; }
    if (e.key === "Escape" && inBox && !query) { e.preventDefault(); onOpen(); return; }
    if (e.key === "Escape" && i >= 0) { e.preventDefault(); e.stopPropagation(); box()?.focus(); return; }
    if (!list.length || (i < 0 && !inBox)) return;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" && !inBox ? 0 : e.key === "End" && !inBox ? list.length - 1 : undefined;
    if (to === undefined || (inBox && e.key === "ArrowUp")) return;
    e.preventDefault();
    if (to < 0) { box()?.focus(); return; }
    list[Math.min(to, list.length - 1)]?.focus();
    list[Math.min(to, list.length - 1)]?.scrollIntoView?.({ block: "nearest" });
  };

  const row = (g: SaidGroup, h: SaidHit) => {
    const key = keyOf(g, h), l = h.line;
    return (
      <button key={key} type="button" class="sd-row" data-said-row aria-current={picked && keyOf(picked.g, picked.h) === key ? "true" : undefined}
        onClick={() => open(g, h)} onFocus={() => setAt(key)} onPointerMove={() => { if (at !== key) setAt(key); }}>
        <span class="sd-who" data-who={l.who}>{l.who === "you" ? "You" : g.chat.bot ? "Bot" : "Agent"}</span>
        <span class="sd-text" dir="auto">{markWords(saidExcerpt(l, terms), terms)}</span>
        <span class="sd-end">
          {l.files && <span class="sd-tag" title={l.files.join(", ")}><Icon name="file" size={12} />{l.files.length}</span>}
          {l.code && <span class="sd-tag" title="With code"><Icon name="code" size={12} /></span>}
          <time dateTime={new Date(l.at).toISOString()} title={fullDate(l.at)}>{when(l.at, now)}</time>
        </span>
      </button>
    );
  };
  const line = !asked ? "" : found.groups.length ? `${found.messages ? `${count(found.messages, "message")} in ` : ""}${count(found.groups.length, "chat")}` : "";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys go between the box and the results in it, which are buttons
    <div ref={page} class="sd" data-mini-region="said-search" data-mini-region-label="Search chats" onKeyDown={keys}>
      <h1 class="visually-hidden">Search chats</h1>
      <div class="sd-top">
        <div class="sd-box">
          <IconButton icon="left" label="Back to the chat" onClick={onOpen} />
          <SearchField label="Search everything said in your chats" placeholder="Search everything said in your chats" value={query} onInput={setQuery} />
        </div>
        <div class="sd-filters" role="group" aria-label="Narrow down">
          <span class="sd-whos" role="group" aria-label="Who said it">{WHO.map((w) => <button key={w.value} type="button" aria-pressed={f.who === w.value} onClick={() => change({ who: w.value })}>{w.label}</button>)}</span>
          <Select ariaLabel="When" popup width="auto" value={f.when} options={WHEN} onChange={(v) => change({ when: v })} />
          <Select ariaLabel="What it has" popup width="auto" value={f.has} options={HAS} onChange={(v) => change({ has: v })} />
          {places.length > 1 && <Select ariaLabel="Where" popup width="auto" value={f.where} options={places} onChange={(v) => change({ where: v })} />}
          {filtersOn(f) > 0 && <LinkButton size="sm" onClick={() => { setF(NO_FILTERS); box()?.focus(); }}>Clear</LinkButton>}
          {found.groups.length > 1 && <span class="sd-sort"><Select ariaLabel="Sort by" popup width="auto" value={sort} options={SORT} onChange={setSort} /></span>}
        </div>
      </div>
      {asked && <div class="sd-line">
        <span role="status">{line}{reading && progress && <span class="muted">{line && " · "}Looking through {progress.done.toLocaleString()} of {count(progress.total, "chat")}</span>}</span>
        {reading && progress && <span class="sd-bar" aria-hidden="true"><i style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} /></span>}
        {!reading && failed.length > 0 && <span class="sd-bad" role="alert"><Icon name="warn" size={13} />{count(failed.length, "chat")} could not be read. <LinkButton size="sm" onClick={() => { setFailed([]); setAgain((n) => n + 1); }}>Try again</LinkButton></span>}
      </div>}
      <div class="sd-body">
        <div class="sd-list mini-scroll-fade">
          {!asked ? (
            <div class="sd-start">
              {recent.length > 0 && <section aria-labelledby="sd-recent">
                <div class="sd-recent-head"><h2 id="sd-recent">Recent searches</h2><LinkButton size="sm" onClick={() => { setRecent([]); void c.saidSearch.forget().catch((e: unknown) => toastError(c, e instanceof Error ? e.message : String(e))); box()?.focus(); }}>Clear</LinkButton></div>
                <div class="sd-recents">{recent.map((r) => <button key={r} type="button" class="sd-recent" data-said-row onClick={() => look(r)}><Icon name="history" size={14} /><span>{r}</span></button>)}</div>
              </section>}
              <EmptyPanel size="compact" icon="search" title={s.convs.length ? "Find anything you or the Agent said" : "No chats yet"}
                body={s.convs.length ? "Type a few words. Put them in quotes to find them side by side, or pick a filter alone, such as every message with a file." : "What you ask is kept here, and you can search it."} />
            </div>
          ) : !groups.length ? (reading ? <div class="sd-wait" aria-hidden="true">{[64, 82, 48, 73, 58].map((w) => <div key={w}><Skeleton width="30%" /><Skeleton width={`${w}%`} /></div>)}</div> : (
            <EmptyPanel size="compact" icon="search" announce title={terms.length ? `Nothing said matches “${q.trim()}”` : "No message is like that"}
              body={filtersOn(f) ? "Only the messages the filters let through were searched." : terms.length > 1 ? "Try fewer words, or another word for the same thing." : "Try another word for the same thing."}
              {...(filtersOn(f) ? { action: { label: terms.length ? "Search all messages" : "Clear filters", onClick: () => { setF(NO_FILTERS); box()?.focus(); } } } : {})} />
          )) : groups.map((g) => (
            <section key={g.chat.id} class="sd-group" aria-label={g.chat.title}>
              <header>
                <span class="sd-face">{g.chat.bot ? <BotFace s={s} bot={g.chat} size="sm" still /> : <Icon name="chat" size={14} />}</span>
                <button type="button" class="sd-name" title="Open this chat" {...(g.named ? { "data-said-row": "" } : {})} onFocus={() => { if (g.named) setAt(keyOf(g)); }} onClick={() => open(g, undefined)}>{markWords(g.chat.title, terms)}</button>
                <span class="sd-where">{[g.chat.project, g.chat.archived && "Archived", g.named && "In its name", g.apart && "Said in different messages"].filter(Boolean).join(" · ")}</span>
                <time title={fullDate(g.chat.updatedAt)}>{when(g.chat.updatedAt, now)}</time>
              </header>
              {rowsOf(g).map((h) => row(g, h))}
              {g.hits.length > HITS_FIRST && !all.has(g.chat.id) && <button type="button" class="sd-more" onClick={(e) => { const next = e.currentTarget.previousElementSibling; setAll((x) => new Set([...x, g.chat.id])); requestAnimationFrame(() => (next?.nextElementSibling as HTMLElement | null)?.focus()); }}>{count(g.hits.length - HITS_FIRST, "more message")} in this chat</button>}
            </section>
          ))}
          {found.groups.length > shown && <div class="sd-next"><Button size="sm" onClick={() => setShown((n) => n + GROUPS_AT_ONCE)}>Show more chats</Button></div>}
        </div>
        {picked && asked && <Peek c={c} s={s} group={picked.g} hit={picked.h} terms={terms} onOpen={() => open(picked.g, picked.h)} />}
      </div>
    </div>
  );
}
