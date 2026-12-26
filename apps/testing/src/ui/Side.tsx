// The list: collections, their requests and how each last went.
import { Button, Icon, IconButton, MenuItem, MenuSep, useKeepFocus } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { labelOf } from "../core/address";
import { type Book, EMPTY_BOOK, truth } from "../core/history";
import { sayPage } from "../core/pages";
import { newCollection } from "../core/request";
import { heldBack, type Outcome } from "../core/run";
import type { Collection, Req } from "../core/types";
import { DRAFT, type Tests } from "../model";
import { Mark, More, type Tone } from "./parts";
import { anyWay } from "./Ways";

/** How a request last went, from what is on screen now, else from what was remembered. */
export function wordOf(shown: Outcome | undefined, book: Book, id: string, busy: boolean): { tone: Tone; text: string } {
  if (busy) return { tone: "busy", text: "Sending" };
  // One that ran by itself since then is newer than what is on screen.
  const last = book.last[id], o = shown && last && last.at > shown.at ? undefined : shown, bad = o ? o.checks.filter((c) => !c.ok).length : last?.failed ?? 0;
  if (o ? o.state === "notrun" : last?.skip) return { tone: "skip", text: "Not run" };
  if ((o && heldBack(o)) || (!o && last?.not)) return { tone: "skip", text: "Not sent" };
  if (o ? o.state === "passed" : last?.ok) return { tone: "ok", text: "Passed" };
  if (!o && !last) return { tone: "none", text: "Not run" };
  if (o?.state === "error") return { tone: "bad", text: "No answer" };
  return { tone: "bad", text: bad ? `${bad} failed` : "Failed" };
}

export function Side({ m, onOpen, dialogs }: { m: Tests; onOpen: () => void; dialogs: { open: () => void; save: (id: string) => void; values: () => void; pages: (to?: string) => void } }) {
  const { sets, books, run, grid, watches, set: at, view, pages } = m.state, [shut, setShut] = useState<ReadonlySet<string>>(new Set()), [naming, setNaming] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const drag = useRef<string | null>(null), list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  const newRequest = (to?: string) => { m.blank(to); onOpen(); };
  const newSet = () => { const c = newCollection("New collection"); m.addSet(c); setNaming(c.id); };
  /** Said to a screen reader: a row that moved is only seen to have. */
  const [moved, setMoved] = useState("");
  const drop = (to: string, i: number) => { if (drag.current) m.move(drag.current, to, i); drag.current = null; setOver(null); };
  return (
    <nav class="ts-side" aria-label="Your tests">
      <header>
        <h1>Tests</h1>
        {pages?.length ? <More label="Add" icon="plus">{(close) => <>
          <MenuItem icon="send" onClick={() => { close(); newRequest(); }}>New request</MenuItem>
          <MenuItem icon="globe" onClick={() => { close(); dialogs.pages(); }}>Page check from Browser…</MenuItem>
        </>}</More> : <IconButton icon="plus" label="New request" onClick={() => newRequest()} />}
        <More label="More">{(close) => <>
          <MenuItem icon="folder" onClick={() => { close(); newSet(); }}>New collection</MenuItem>
          <MenuItem icon="tag" onClick={() => { close(); dialogs.values(); }}>Values…</MenuItem>
          <MenuSep />
          <MenuItem icon="upload" onClick={() => { close(); dialogs.open(); }}>Open a collection file…</MenuItem>
          <MenuItem icon="play" onClick={() => { close(); m.addPractice(); onOpen(); }}>Add the practice tea shop</MenuItem>
        </>}</More>
      </header>
      <p class="sr-only" role="status">{moved}</p>
      <div class="ts-sets" ref={list}>
        {sets.map((c) => {
          const book = books[c.id] ?? EMPTY_BOOK, open = !shut.has(c.id), running = (run?.set === c.id && !run.result) || (grid?.set === c.id && grid.live), said = truth(book.runs, Date.now()), draft = c.id === DRAFT, real = sets.filter((s) => s.id !== DRAFT), n = real.findIndex((s) => s.id === c.id);
          return (
            <section key={c.id} class="ts-set" aria-label={c.name}>
              <div class="ts-set-head">
                {naming === c.id ? <NameBox value={c.name} label="Collection name" onDone={(name) => { setNaming(null); if (name) m.changeSet(c.id, (s) => ({ ...s, name })); }} /> : (
                  <button type="button" class="ts-set-name" aria-expanded={open} onClick={() => setShut((s) => { const x = new Set(s); if (!x.delete(c.id)) x.add(c.id); return x; })}>
                    <Icon name={open ? "down" : "right"} size={12} /><span class="ell" title={c.name}>{c.name}</span>{m.state.labs.watch && watches[c.id] && !watches[c.id]?.stopped && <><Icon name="clock" size={12} /><span class="sr-only">, runs by itself</span></>}{m.pretend.at(c.id)?.state === "on" && <><Icon name="server" size={12} /><span class="sr-only">, pretends to be its server</span></>}
                  </button>
                )}
                {!draft && c.requests.length > 0 && <Button size="sm" kind="ghost" icon="play" label={`Run all in ${c.name}`} disabled={m.busy()} onClick={() => { void m.runAll(c.id); onOpen(); }}>Run all</Button>}
                {!draft && <More label={`More for ${c.name}`}>{(close) => <>
                  <MenuItem icon="plus" onClick={() => { close(); newRequest(c.id); }}>New request here</MenuItem>
                  {!!pages?.length && <MenuItem icon="globe" onClick={() => { close(); dialogs.pages(c.id); }}>Page check from Browser…</MenuItem>}
                  {(book.runs.length > 0 || (anyWay(m) && c.requests.length > 0)) && <MenuItem icon="history" onClick={() => { close(); m.showRun(c.id); onOpen(); }}>{anyWay(m) ? "Runs and ways to run" : "Past runs"}</MenuItem>}
                  <MenuItem icon="edit" onClick={() => { close(); setNaming(c.id); }}>Rename</MenuItem>
                  <MenuItem icon="copy" onClick={() => { close(); m.duplicateSet(c.id); }}>Duplicate</MenuItem>
                  {n > 0 && <MenuItem icon="up" onClick={() => { close(); m.moveSet(c.id, -1); setMoved(`${c.name} is now ${n} of ${real.length}.`); }}>Move up</MenuItem>}
                  {n < real.length - 1 && <MenuItem icon="down" onClick={() => { close(); m.moveSet(c.id, 1); setMoved(`${c.name} is now ${n + 2} of ${real.length}.`); }}>Move down</MenuItem>}
                  <MenuItem icon="pause" check={c.stopOnFail} onClick={() => { close(); m.changeSet(c.id, (s) => ({ ...s, stopOnFail: !s.stopOnFail })); }}>Stop at the first failure</MenuItem>
                  <MenuItem icon="download" onClick={() => { close(); dialogs.save(c.id); }}>Save as a file…</MenuItem>
                  <MenuSep />
                  <MenuItem icon="trash" danger onClick={() => { close(); m.removeSet(c.id); }}>Delete collection</MenuItem>
                </>}</More>}
              </div>
              {!draft && said && open && <button type="button" class="ts-set-said" data-tone={said.ok ? "ok" : said.part ? "skip" : "bad"} title={said.detail} aria-current={view !== "request" && at === c.id ? "page" : undefined} onClick={() => { m.showRun(c.id); onOpen(); }}>{running ? "Running now" : said.text}</button>}
              {open && (c.requests.length ? (
                <ul>{c.requests.map((r, i) => (
                  <li key={r.id} class="ts-req" data-over={over === r.id ? "" : undefined} draggable={!draft}
                    onDragStart={(e) => { drag.current = r.id; e.dataTransfer?.setData("text/plain", labelOf(r)); }} onDragEnd={() => { drag.current = null; setOver(null); }}
                    onDragOver={(e) => { if (drag.current && !draft) { e.preventDefault(); setOver(r.id); } }} onDrop={(e) => { e.preventDefault(); drop(c.id, i); }}>
                    <Row m={m} c={c} r={r} i={i} book={book} busy={m.state.sending[r.id] !== undefined || (running && run?.doing === r.id)} naming={naming === r.id} setNaming={setNaming} onOpen={onOpen} onMoved={setMoved} />
                  </li>
                ))}</ul>
              ) : <p class="ts-hint ts-set-empty">No requests yet. <button type="button" class="ts-link" onClick={() => newRequest(c.id)}>Add one</button></p>)}
            </section>
          );
        })}
      </div>
    </nav>
  );
}

function Row({ m, c, r, i, book, busy, naming, setNaming, onOpen, onMoved }: { m: Tests; c: Collection; r: Req; i: number; book: Book; busy: boolean; naming: boolean; setNaming: (id: string | null) => void; onOpen: () => void; onMoved: (said: string) => void }) {
  const { tone, text } = wordOf(m.state.outcomes[r.id], book, r.id, busy), name = labelOf(r), here = m.state.view === "request" && m.state.request === r.id, draft = c.id === DRAFT;
  if (naming) return <NameBox value={name} label="Name" onDone={(n) => { setNaming(null); if (n) m.change(r.id, (q) => ({ ...q, name: n })); }} />;
  const nudge = (by: number) => { const to = i + by; if (to < 0 || to >= c.requests.length) return; m.move(r.id, c.id, to); onMoved(`${name} is now ${to + 1} of ${c.requests.length}.`); };
  return (
    <>
      <button type="button" class="ts-req-open" aria-current={here ? "page" : undefined} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onClick={() => { m.show(r.id); onOpen(); }}
        onKeyDown={(e) => { if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return; e.preventDefault(); const el = e.currentTarget; nudge(e.key === "ArrowUp" ? -1 : 1); requestAnimationFrame(() => el.focus()); }}>
        <Mark tone={tone} />
        <span class="ts-req-words"><span class="ell" title={name}>{name}</span><span class="ts-req-sub">{r.page ? <Icon name="globe" size={12} /> : <span class="ts-verb">{r.method}</span>}<span data-tone={tone}>{text}</span>{r.page && <span class="ell" title={sayPage(r.page)}>{sayPage(r.page)}</span>}</span></span>
      </button>
      {!draft && <More label={`More for ${name}`}>{(close) => <>
        <MenuItem icon="edit" onClick={() => { close(); setNaming(r.id); }}>Rename</MenuItem>
        <MenuItem icon="copy" onClick={() => { close(); m.duplicate(r.id); }}>Duplicate</MenuItem>
        {i > 0 && <MenuItem icon="up" shortcut="⌥↑" onClick={() => { close(); nudge(-1); }}>Move up</MenuItem>}
        {i < c.requests.length - 1 && <MenuItem icon="down" shortcut="⌥↓" onClick={() => { close(); nudge(1); }}>Move down</MenuItem>}
        {m.state.sets.filter((s) => s.id !== c.id && s.id !== DRAFT).slice(0, 4).map((s) => <MenuItem key={s.id} icon="folder" onClick={() => { close(); m.move(r.id, s.id, s.requests.length); onMoved(`${name} is now in ${s.name}.`); }}>Move to {s.name}</MenuItem>)}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={() => { close(); m.remove(r.id); }}>Delete</MenuItem>
      </>}</More>}
    </>
  );
}

function NameBox({ value, label, onDone }: { value: string; label: string; onDone: (name: string) => void }) {
  const [v, setV] = useState(value), over = useRef(false);
  const end = (name: string) => { if (over.current) return; over.current = true; onDone(name.trim().slice(0, 120)); };
  return <input class="inp ts-name-box" aria-label={label} value={v} ref={(el) => { if (el && !el.dataset.on) { el.dataset.on = "1"; el.focus(); el.select(); } }} onInput={(e) => setV(e.currentTarget.value)} onBlur={() => end(v)} onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Enter") end(v); else if (e.key === "Escape") { e.stopPropagation(); end(""); } }} />;
}
