/** biome-ignore-all lint/a11y/useFocusableInteractive: the combobox pattern with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the field that has the focus */
// Switch branches from the Editor (Labs, `labsBranches`), the menu: a field over the branches, what can be done with the one
// that is open under it, and a page each for a new branch, for bringing one in, for what was put aside, and for a refusal with
// its way on. Loaded with the first press.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ago, Button, formatShortcut, Icon, IconButton, Kbd, Popover, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { copyText } from "../clipboard";
import { AsidePage } from "./AsidePage";
import { asideTitle, type BranchRow, branchName, files, findRows, groupsOf, MOST_ROWS, rowState } from "./model";
import type { Way } from "./trouble";
import { type Branches, useBranchState } from "./useBranches";
import { useRepoState } from "./useRepoLook";
import "./branches.css";

type Page = { at: "list" } | { at: "new"; typed?: string } | { at: "bring" } | { at: "aside" } | { at: "delete"; row: BranchRow };
const DOING = { switch: "Switching…", new: "Starting…", get: "Getting the newest…", look: "Looking…", send: "Sending…", bring: "Bringing it in…", aside: "Putting aside…", back: "Bringing back…", drop: "Throwing away…", delete: "Deleting…" };

export function BranchMenu({ branches: b, x, y, onClose }: { branches: Branches; x: number; y: number; onClose(toText?: boolean): void }) {
  const { host, look } = b, s = useBranchState(host), repo = useRepoState(look);
  const [page, setPage] = useState<Page>(b.page === "new" ? { at: "new" } : { at: "list" });
  const root = useRef<HTMLDivElement>(null);
  /** Closed meanwhile, what was done is said by the host itself (job.ts). */
  const here = useRef(true);
  useEffect(() => { here.current = true; host.watch(true); void host.read(); return () => { here.current = false; host.watch(false); host.hush(); }; }, [host]);
  // Something moved in the repository while it is open (a command in Terminal, say): the list is read again.
  const looks = useRef(repo.looks);
  useEffect(() => { if (looks.current !== repo.looks && !s.busy) { looks.current = repo.looks; void host.read(); } }, [repo.looks, s.busy, host]);
  const go = (next: Page) => { host.hush(); setPage(next); };
  const list = () => go({ at: "list" });
  /** Done where the text is the next thing to look at: the menu goes and says so in passing. */
  const leave = async (run: Promise<boolean>) => { if (!await run || !here.current) return; const { said } = host.state(); onClose(true); if (said) mini.ui.toast(said); };
  const switchTo = (row: BranchRow) => { if (row.place === "open") onClose(true); else void leave(host.switchTo(row)); };
  const bring = (row: BranchRow) => { void leave(host.bring(row)); };
  const way = (w: Way) => {
    if (w.do === "new") { go({ at: "new" }); return; }
    const stays = w.do === "get" || w.do === "send" || w.do === "sendTo" || (w.do === "aside" && s.stop?.doing === "get");
    if (stays) void host.way(w); else void leave(host.way(w));
  };
  // What had the keyboard went with its page: it goes to the first thing of the new one.
  const showing = s.stop ? "stop" : page.at;
  useLayoutEffect(() => { const el = root.current; if (el && !el.contains(document.activeElement)) for (const s of ["input", "[data-first]", ".br-ways button:not(:disabled)", "button:not(:disabled)"]) { const to = el.querySelector<HTMLElement>(s); if (to) { to.focus(); break; } } }, [showing, s.busy]);

  const open = repo.branch ?? "this commit", others = s.rows.filter((r) => r.place !== "open");
  const line = s.busy ? <p class="br-line" role="status"><Spinner label="" color="var(--muted)" /><span>{DOING[s.busy.doing]}</span></p>
    : s.said ? <p class="br-line ok" role="status"><Icon name="check" size={13} /><span>{s.said}</span></p> : <span class="sr-only" role="status" />;
  // Escape goes back a page first, and closes the menu from its first one (the kit's own rule).
  const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && (s.stop || page.at !== "list")) { e.preventDefault(); e.stopPropagation(); if (s.stop) host.hush(); else list(); } };

  return (
    <Popover x={x} y={y} up width={page.at === "aside" && !s.stop ? 440 : 380} role="dialog" modal label={repo.branch ? `Branches. ${repo.branch} is open` : "Branches"} onClose={() => onClose()}>
      <div ref={root} class="br" data-own-escape={s.stop || page.at !== "list" ? "" : undefined} onKeyDownCapture={key}>
        {repo.seen === "shut" && repo.shut ? <div class="br-page"><p class="br-says">{repo.shut.text}</p></div>
          : s.stop ? <StopPage stop={s.stop} busy={!!s.busy} onWay={way} onBack={() => host.hush()} />
          : page.at === "new" ? <NewPage open={open} rows={s.rows} typed={page.typed} busy={!!s.busy} onBack={list} onStart={(name) => void leave(host.start(name))} onGo={switchTo} />
          : page.at === "aside" ? <AsidePage host={host} list={s.aside ?? []} busy={!!s.busy} dirty={repo.changed > 0} onBack={list} onBringBack={(entry) => void leave(host.bringBack(entry))} />
          : page.at === "delete" ? (
            <div class="br-page">
              <Head title={`Delete ${page.row.name}?`} onBack={list} />
              <p class="br-says">All of its commits are in another branch, so nothing is lost. {page.row.onlyHere ? "" : "Its copy on the server stays."}</p>
              <div class="br-ways"><Button kind="danger" disabled={!!s.busy} onClick={() => { void host.remove(page.row).then((ok) => { if (ok) setPage({ at: "list" }); }); }}>Delete {page.row.name}</Button><Button onClick={list}>Keep it</Button></div>
            </div>
          ) : <>
            {page.at === "bring" && <Head title={`Bring which branch into ${open}?`} onBack={list} />}
            <Finder key={page.at} rows={page.at === "bring" ? others : s.rows} listed={s.listed} busy={!!s.busy} label={page.at === "bring" ? "Find the branch to bring in" : "Find or start a branch"} choose={page.at === "bring" ? "bring in" : "switch"}
              onPick={page.at === "bring" ? bring : switchTo} onDelete={page.at === "bring" ? undefined : (row) => go({ at: "delete", row })} onNew={page.at === "bring" ? undefined : (typed) => go({ at: "new", typed })} />
          </>}
        {line}
        {repo.seen === "repo" && !s.stop && page.at === "list" && (
          <div class="br-acts">
            <Act icon="plus" onClick={() => go({ at: "new" })}>Start a new branch from here…</Act>
            {(repo.upstream || repo.server !== false) && repo.head && repo.branch && <Act icon="download" busy={!!s.busy} note={repo.behind ? `${files2(repo.behind)} waiting` : undefined} onClick={() => void host.get()}>{repo.upstream ? "Get the newest" : "Look for new branches on the server"}</Act>}
            {repo.branch && repo.head && (repo.upstream ? repo.ahead > 0 : repo.server !== false) && <Act icon="upload" busy={!!s.busy} onClick={() => void host.send()}>{repo.upstream ? `Send ${files2(repo.ahead)}` : "Send this branch to the server"}</Act>}
            {repo.branch && others.length > 0 && !repo.busy && <Act icon="move" onClick={() => go({ at: "bring" })}>Bring another branch into this one…</Act>}
            {repo.changed > 0 && repo.head && !repo.busy && <Act icon="box" busy={!!s.busy} note={files(repo.changed)} onClick={() => void host.putAside()}>Put my changes aside</Act>}
            {!!s.aside?.length && <Act icon="history" note={s.aside.length === 1 ? ago(s.aside[0]?.at ?? 0) : s.aside.length.toLocaleString("en-US")} onClick={() => go({ at: "aside" })}>{s.aside.length === 1 ? `Put aside: ${asideTitle(s.aside[0] as never)}` : "Changes put aside"}</Act>}
          </div>
        )}
      </div>
    </Popover>
  );
}
const files2 = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "commit" : "commits"}`;

function Act({ icon, note, busy, onClick, children }: { icon: string; note?: string; busy?: boolean; onClick(): void; children: ComponentChildren }) {
  return <button type="button" class="br-act" aria-disabled={busy ? "true" : undefined} onClick={() => { if (!busy) onClick(); }}><Icon name={icon} size={14} /><span class="t">{children}</span>{note && <span class="s">{note}</span>}</button>;
}

export function Head({ title, onBack }: { title: string; onBack(): void }) {
  return <div class="br-head"><IconButton icon="left" size={14} label="Back to the branches" onClick={onBack} /><h2>{title}</h2></div>;
}

/** The field and the rows under it. */
function Finder({ rows: all, listed, busy, label, choose, onPick, onDelete, onNew }: { rows: BranchRow[]; listed: boolean; busy: boolean; label: string; choose: string; onPick(r: BranchRow): void; onDelete?(r: BranchRow): void; onNew?(typed: string): void }) {
  const [q, setQ] = useState(""), [i, setI] = useState<number | null>(null);
  const id = useId(), list = useRef<HTMLDivElement>(null), composing = useRef(false);
  const found = useMemo(() => findRows(all, q), [all, q]);
  const groups = useMemo(() => (q.trim() ? [{ title: "", rows: found.slice(0, MOST_ROWS) }] : groupsOf(found.filter((r) => r.place !== "server").slice(0, MOST_ROWS).concat(found.filter((r) => r.place === "server").slice(0, MOST_ROWS)))), [found, q]);
  const rows = groups.flatMap((g) => g.rows), slug = branchName(q);
  const fresh = onNew && slug && !all.some((r) => r.name === slug) ? slug : "";
  const count = rows.length + (fresh ? 1 : 0);
  // It begins at the branch used last, not at the one that is open already.
  const at = Math.min(i ?? (q.trim() ? 0 : Math.max(0, rows.findIndex((r) => r.place !== "open"))), count - 1);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, q]);
  const pick = (n: number) => { if (busy) return; const r = rows[n]; if (r) onPick(r); else if (fresh && n === rows.length) onNew?.(q); };
  const key = (e: KeyboardEvent) => {
    if (composing.current || e.isComposing) return;
    const go = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 6, PageUp: at - 6 }[e.key];
    if (go !== undefined) { e.preventDefault(); setI(Math.max(0, Math.min(count - 1, go))); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) pick(at); }
  };
  let n = -1;
  const drawn = rows.length < found.length ? found.length - rows.length : 0;
  return <>
    <div class="br-find"><Icon name="search" size={13} /><input role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} aria-label={label} placeholder={label} value={q} spellcheck={false} autocomplete="off" autocapitalize="off"
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onInput={(e) => { setQ(e.currentTarget.value); setI(null); }} onKeyDown={key} /></div>
    <div ref={list} class="br-list" id={id} role="listbox" aria-label="Branches" aria-busy={busy}>
      {groups.map((g) => (
        // biome-ignore lint/a11y/useSemanticElements: a listbox may hold groups of options, not a fieldset
        <div key={g.title} role="group" aria-label={g.title || "Found"}>
          {g.title && groups.length > 1 && <div class="br-group" aria-hidden="true">{g.title}</div>}
          {g.rows.map((r) => { const k = ++n; return <Row key={r.ref} r={r} id={`${id}-${k}`} on={k === at} onAt={() => { if (k !== at) setI(k); }} onPick={() => pick(k)} onDelete={onDelete && r.merged ? () => onDelete(r) : undefined} />; })}
        </div>
      ))}
      {fresh && <div id={`${id}-${rows.length}`} class="br-row new" role="option" aria-selected={at === rows.length} onMouseMove={() => setI(rows.length)} onClick={() => pick(rows.length)}><Icon name="plus" size={13} /><span class="w"><span class="n">Start <b>{fresh}</b> from here</span></span></div>}
      {!listed && <p class="br-none" role="status">Reading the branches…</p>}
      {listed && !count && <p class="br-none" role="status">{all.length ? "No branch matches." : "There is no other branch here."}</p>}
      {drawn > 0 && <p class="br-none">{drawn.toLocaleString("en-US")} more. Type a part of the name to find one.</p>}
    </div>
    <span class="sr-only">Enter to {choose}. Tab for more.</span>
  </>;
}

function Row({ r, id, on, onAt, onPick, onDelete }: { r: BranchRow; id: string; on: boolean; onAt(): void; onPick(): void; onDelete?(): void }) {
  const state = rowState(r), when = r.at ? ago(r.at) : "";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the pointer only moves the highlight; the search field has the keys
    <div class="br-item" onMouseMove={onAt}>
      <div id={id} class="br-row" role="option" aria-selected={on} title={r.ref} onClick={onPick}
        aria-label={[r.name, r.place === "open" ? "open now" : r.place === "server" ? `only on ${r.server ?? "the server"}` : "", state, r.subject, when].filter(Boolean).join(", ")}>
        <span class="k">{r.place === "open" && <Icon name="check" size={13} />}</span>
        <span class="w"><span class="n"><b>{r.name}</b>{r.server && <span class="d">{r.server}</span>}</span><span class="d">{r.subject || "No commits yet"}</span></span>
        <span class="e"><span class="when">{when}</span>{state && <span class={`state${r.send || r.get ? " num" : ""}`}>{state}</span>}</span>
      </div>
      {onDelete && on && <span class="br-del"><IconButton icon="trash" size={13} label={`Delete ${r.name}, which is merged`} onClick={onDelete} /></span>}
    </div>
  );
}

function NewPage({ open, rows, typed = "", busy, onBack, onStart, onGo }: { open: string; rows: readonly BranchRow[]; typed?: string; busy: boolean; onBack(): void; onStart(name: string): void; onGo(r: BranchRow): void }) {
  const [text, setText] = useState(typed), [tried, setTried] = useState(false);
  const id = useId(), box = useRef<HTMLInputElement>(null);
  useEffect(() => { const el = box.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  const name = branchName(text), had = rows.find((r) => r.name === name || r.name.toLowerCase() === name.toLowerCase());
  const go = () => { if (busy) return; if (!name || had) { setTried(true); return; } onStart(name); };
  return (
    <form class="br-page" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <Head title={`Start a new branch from ${open}`} onBack={onBack} />
      <input ref={box} class="inp" aria-label="What the branch is for" aria-describedby={id} placeholder="What it is for, such as fix the rota" value={text} spellcheck={false} autocomplete="off" autocapitalize="off" maxLength={200} onInput={(e) => { setText(e.currentTarget.value); setTried(false); }} />
      <p id={id} class="br-says small" role="status">
        {had ? <>There already is a branch named <b>{had.name}</b>{had.place === "server" ? ", on the server" : ""}.</> : name ? <>It will be named <b class="br-name">{name}</b></> : text.trim() || tried ? "Type at least one letter or number." : "Changes you have not committed come along."}
      </p>
      <div class="br-ways">
        {had && had.place !== "open" ? <Button kind="primary" disabled={busy} onClick={() => onGo(had)}>Switch to {had.name}</Button> : <Button kind="primary" type="submit" disabled={busy || !name || !!had}>Start it<Kbd silent>{formatShortcut("Enter")}</Kbd></Button>}
      </div>
    </form>
  );
}

function StopPage({ stop, busy, onWay, onBack }: { stop: NonNullable<ReturnType<typeof useBranchState>["stop"]>; busy: boolean; onWay(w: Way): void; onBack(): void }) {
  const [copied, setCopied] = useState(false);
  const commands = stop.commands?.join("\n"), named = stop.files?.slice(0, 5) ?? [], rest = Math.max(stop.count ?? 0, stop.files?.length ?? 0) - named.length;
  return (
    <div class="br-page br-stop">
      <p class="br-says" role="alert"><Icon name="warn" size={14} /><span>{stop.text}</span></p>
      {named.length > 0 && <ul class="br-files">{named.map((f) => <li key={f} title={f}>{f}</li>)}{rest > 0 && <li class="more">and {rest.toLocaleString("en-US")} more</li>}</ul>}
      {commands && <div class="br-run"><pre>{commands}</pre><Button size="sm" onClick={() => { void copyText(commands).then(setCopied); }}>{copied ? "Copied" : "Copy"}</Button></div>}
      {stop.output && <pre class="br-out">{stop.output}</pre>}
      {stop.details && <details class="br-more"><summary>What git said</summary><pre class="br-out">{stop.details}</pre></details>}
      <div class="br-ways">{stop.ways.map((w, n) => <Button key={w.words} kind={n ? undefined : "primary"} disabled={busy} onClick={() => onWay(w)}>{w.words}</Button>)}<Button onClick={onBack}>{stop.ways.length ? "Leave it" : "Back"}</Button></div>
    </div>
  );
}
