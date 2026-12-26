// Chats in and out: the ones a person had with ChatGPT or Claude, from the file those services give them, and all chats here as a
// ZIP. The file is read twice, once to show what is in it and once for the chats that were ticked, so a long history is never
// held in memory. Nothing is sent anywhere and nothing from the file is run.
import { useGiven } from "@mini/bring/brought";
import { BringFiles, type BroughtFile } from "@mini/bring/drop";
import { saveZip } from "@mini/bring/save";
import { dayStamp, refusalWords } from "@mini/bring/text";
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Icon, LinkButton, ProgressLine } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { chatsHere, firstPick, saveChats, takeBack, type Here } from "../core/chats-import-save";
import { chatsZip } from "../core/chats-export";
import { IMPORT_BYTES_MAX, pickedChats, scanChats, type FoundChat, type ScannedFile } from "../core/chats-import";
import type { Run } from "../core/types";
import { toast } from "./common";
import type { Controller } from "./controller";
import "./importChats.css";

const SHOWN = 200;
const num = (n: number): string => n.toLocaleString();
export const chatsWord = (n: number): string => (n === 1 ? "1 chat" : `${num(n)} chats`);
const monthOf = (at: number): string => new Date(at).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const dayOf = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const fromWords = (from: readonly string[]): string => from.map((f) => (f === "Mini" ? "a Mini file" : f)).join(" and ");

/** The workspace the dialog was opened in: chats are read from and saved to the one that is open, so a change stops the work. */
const placeOf = (c: Controller): string => JSON.stringify([c.mini.context?.account, c.mini.context?.org, c.mini.context?.workspace]);

/** Takes an import back and says how it went. */
async function undoImport(c: Controller, id: string, tell?: (done: number) => void): Promise<string> {
  const place = placeOf(c);
  const r = await takeBack(c.store, c.store.kv, id, {
    remove: (chat) => {
      if (placeOf(c) !== place) throw new Error("Another workspace is open now, so the rest of the chats stayed. Go back to it to take them back.");
      return c.remove(chat, { forgetMemory: false });
    },
    ...(c.state.conv ? { open: c.state.conv.id } : {}), ...(tell ? { tell } : {}),
  });
  c.set({ convs: await c.store.listConversations() });
  if (!r.gone && !r.stayed) return "Those chats are gone already.";
  const stayed = r.stayed ? `${chatsWord(r.stayed)} you have used since ${r.stayed === 1 ? "stays" : "stay"}.` : "";
  return [r.gone ? `Took back ${chatsWord(r.gone)}.` : "", stayed].filter(Boolean).join(" ");
}

type Work = { what: string; done: number; of: number };

export function ImportChatsDialog({ c, brought, onClose }: { c: Controller; /** What the person brought into Mini for this window. */ brought?: BroughtFile[] | undefined; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [found, setFound] = useState<ScannedFile>();
  const [here, setHere] = useState<Here>();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState("");
  const [work, setWork] = useState<Work>();
  const place = useRef(placeOf(c)), asked = useRef(0), open = useRef(true);
  const sameplace = (): void => { if (placeOf(c) !== place.current) throw new Error("Another workspace is open now. Close this and start again there."); };
  useEffect(() => {
    void chatsHere(c.store, c.store.kv).then((h) => { if (open.current) setHere(h); }, () => undefined);
    return () => { open.current = false; };
  }, [c]);
  const words = (e: unknown): string => (e instanceof Error && e.name !== "FileRefusal" && e.message ? e.message : refusalWords(e));

  async function choose(next: File[]): Promise<void> {
    const mine = ++asked.current;
    setFiles(next);
    setFound(undefined);
    setError("");
    setWork({ what: "Reading the file", done: 0, of: 0 });
    try {
      const h = await chatsHere(c.store, c.store.kv);
      const s = await scanChats(next, Date.now(), (n) => { if (mine === asked.current) setWork({ what: `Reading the file, ${chatsWord(n)} so far`, done: 0, of: 0 }); });
      if (mine !== asked.current || !open.current) return;
      setHere(h);
      setPicked(firstPick(s.chats, h));
      setFound(s);
    } catch (e) {
      if (mine === asked.current) setError(e instanceof Error && e.name === "FileRefusal" ? e.message : refusalWords(e));
    } finally {
      if (mine === asked.current) setWork(undefined);
    }
  }

  useGiven(brought, (given) => choose(given.map((x) => x.file)));

  async function add(): Promise<void> {
    const of = picked.size, now = Date.now();
    setError("");
    setWork({ what: "Adding", done: 0, of });
    try {
      const chats = pickedChats(files, picked, now);
      const checked = (async function* () { for await (const chat of chats) { sameplace(); yield chat; } })();
      const r = await saveChats(c.store, c.store.kv, checked, { now, newId: (p) => `${p}_${crypto.randomUUID()}`, tell: (done) => setWork({ what: "Adding", done, of }) });
      c.set({ convs: await c.store.listConversations(), undoNote: { id: now, text: `Added ${chatsWord(r.count)} from ${fromWords(r.from)}. Search finds what was said in them.`, undo: () => undoImport(c, r.id) } });
      onClose();
    } catch (e) {
      setError(words(e));
      setWork(undefined);
      // Some may be in already: show what is here now, with the way to take them back.
      const h = await chatsHere(c.store, c.store.kv).catch(() => undefined);
      if (h) setHere(h);
      c.set({ convs: await c.store.listConversations().catch(() => c.state.convs) });
    }
  }

  async function back(): Promise<void> {
    const last = here?.last;
    if (!last) return;
    setError("");
    setWork({ what: "Taking back", done: 0, of: last.count });
    try {
      const said = await undoImport(c, last.id, (done) => setWork({ what: "Taking back", done, of: last.count }));
      onClose();
      toast(c, said);
    } catch (e) { setError(words(e)); setWork(undefined); }
  }

  async function exportAll(): Promise<void> {
    const ids = c.state.convs.map((x) => x.id);
    setError("");
    setWork({ what: "Making the file", done: 0, of: ids.length });
    try {
      const zip = await chatsZip(ids, async (id) => {
        sameplace();
        const conv = await c.store.getConversation(id);
        if (!conv) return undefined;
        const got = await c.store.getRuns(conv.items.flatMap((it) => (it.kind === "run" ? [it.runId] : [])));
        return { conv, runs: Object.fromEntries(got) as Record<string, Run> };
      }, (done) => setWork({ what: "Making the file", done, of: ids.length }));
      if (!zip.count) throw new Error("There is nothing said in any chat yet.");
      if (!saveZip(`Mini chats ${dayStamp()}.zip`, zip.bytes)) throw new Error("The file could not be saved here.");
      toast(c, `Saved ${chatsWord(zip.count)} as a ZIP`);
      onClose();
    } catch (e) { setError(words(e)); setWork(undefined); }
  }

  const fresh = useMemo(() => (found?.chats ?? []).filter((x) => !here?.keys.has(x.key)), [found, here]);
  const size = useMemo(() => fresh.reduce((n, x) => n + (picked.has(x.key) ? x.bytes : 0), 0), [fresh, picked]);
  const room = here?.room ?? 0;
  const over = picked.size > room ? `Mini's chat list has room for ${room ? `${num(room)} more` : "no more"}. ${room ? `Untick ${num(picked.size - room)}, or delete` : "Delete"} chats you no longer need first.`
    : size > IMPORT_BYTES_MAX ? "That is more than one import can hold. Untick some and bring those in afterwards." : "";
  const known = (found?.chats.length ?? 0) - fresh.length;
  const busy = !!work;
  const inFile = !found ? "" : fresh.length ? `${chatsWord(fresh.length)} you can add from ${fromWords([...new Set(fresh.map((x) => x.from))])}` : found.chats.length ? "Every chat in this file is here already." : "Nothing was said in the chats in this file.";
  return (
    <Dialog title="Import or export chats" width={520} onClose={busy && work.of ? undefined : onClose} footer={<>
      <Button disabled={busy && work.of > 0} onClick={onClose}>{found && !fresh.length ? "Close" : "Cancel"}</Button>
      {found && fresh.length > 0 && <BusyButton kind="primary" busy={work?.what === "Adding"} busyLabel="Adding…" disabled={!picked.size || !!over || busy} onClick={() => void add()}>{picked.size ? `Add ${chatsWord(picked.size)}` : "Add chats"}</BusyButton>}
    </>}>
      <div class="ag-imp">
        {/* Always here: a line that comes with its words in it is not read out. */}
        <span class="sr-only" role="status">{work ? "" : inFile}</span>
        <BringFiles label="ChatGPT or Claude export" accept=".zip,.json,.html,.htm,.md,application/zip,application/json,text/html,text/markdown" multiple disabled={busy} fileNames={files.map((f) => f.name)} buttonLabel={files.length ? "Choose another file" : "Choose file"}
          hint={files.length ? undefined : "The ZIP that ChatGPT or Claude made when you asked to export your data, or a chat you saved from Mini. It is read on this device and sent nowhere."}
          onFiles={(f) => void choose(f.map((x) => x.file))} />
        <ErrorNote error={error} />
        {work && <div class="ag-imp-work" role="status"><span>{work.of ? `${work.what}, ${num(work.done)} of ${num(work.of)}` : work.what}</span><ProgressLine label={work.what} {...(work.of ? { value: work.done / work.of } : {})} /></div>}
        {found && !work && <>
          <p><b>{inFile}</b></p>
          {fresh.length > 0 && <Pick chats={fresh} picked={picked} onPick={setPicked} />}
          {over && <p class="ag-imp-over" role="alert">{over}</p>}
          <ul class="ag-imp-notes">
            {fresh.length > 0 && <li>Like every chat, each one is deleted 30 days after you last used it, or when you chose in Settings › Privacy and security. Today counts as used.</li>}
            {known > 0 && fresh.length > 0 && <li>{`${chatsWord(known)} ${known === 1 ? "is" : "are"} here already.`}</li>}
            {fresh.length > 0 && <li>What was said comes along. Pictures, files, voice, steps of tools and other versions of a message do not.</li>}
            {found.shortened > 0 && <li>{`${chatsWord(found.shortened)} ${found.shortened === 1 ? "is" : "are"} very long, so only the newer part comes along.`}</li>}
            {found.empty > 0 && <li>{`${chatsWord(found.empty)} with nothing said ${found.empty === 1 ? "is" : "are"} left out.`}</li>}
            {found.tooBig + found.unreadable > 0 && <li>{`${chatsWord(found.tooBig + found.unreadable)} could not be read and ${found.tooBig + found.unreadable === 1 ? "is" : "are"} left out.`}</li>}
          </ul>
        </>}
        {!files.length && !work && here?.last && <p class="muted ag-imp-last">{`Last import: ${chatsWord(here.last.count)} from ${fromWords(here.last.from)}, ${dayOf(here.last.at)}. `}<LinkButton size="inline" onClick={() => void back()}>Take them back</LinkButton></p>}
        {!files.length && !work && c.state.convs.length > 0 && (
          <div class="ag-imp-out">
            <span><b>Export all chats</b><span class="muted">A ZIP with a Markdown file for each chat. Mini can import it again.</span></span>
            <Button icon="download" onClick={() => void exportAll()}>Export</Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Which chats to bring: by month, each opened to its chats, or by words in a name. */
function Pick({ chats, picked, onPick }: { chats: readonly FoundChat[]; picked: ReadonlySet<string>; onPick: (next: ReadonlySet<string>) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const months = useMemo(() => {
    const out = new Map<string, FoundChat[]>();
    for (const x of chats) { const m = monthOf(x.lastAt), of = out.get(m); if (of) of.push(x); else out.set(m, [x]); }
    return [...out];
  }, [chats]);
  const query = q.trim().toLowerCase();
  const hits = query ? chats.filter((x) => x.title.toLowerCase().includes(query)) : chats;
  const count = (of: readonly FoundChat[]): number => of.reduce((n, x) => n + (picked.has(x.key) ? 1 : 0), 0);
  const set = (of: readonly FoundChat[], on: boolean): void => {
    const next = new Set(picked);
    for (const x of of) if (on) next.add(x.key); else next.delete(x.key);
    onPick(next);
  };
  const row = (x: FoundChat) => (
    <li key={x.key} class="ag-imp-chat"><Checkbox checked={picked.has(x.key)} onChange={(on) => set([x], on)} label={<span dir="auto">{x.title}</span>} sub={`${dayOf(x.lastAt)}, ${x.count === 1 ? "1 message" : `${num(x.count)} messages`}`} /></li>
  );
  const none = `No chat is named “${q.trim()}”.`;
  const ticked = count(hits), allOn = ticked === hits.length && hits.length > 0;
  return (
    <div class="ag-imp-pick">
      <input class="inp" type="search" aria-label="Search the chats in this file" placeholder="Search the names" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      <span class="sr-only" role="status">{!query ? "" : hits.length ? `${chatsWord(hits.length)} found` : none}</span>
      {hits.length > 0 && <div class="ag-imp-all"><Checkbox checked={allOn} onChange={(on) => set(hits, on)} label={query ? `Select these ${chatsWord(hits.length)}` : "Select all"} /><span class="muted" role="status">{`${num(ticked)} of ${num(hits.length)} selected`}</span></div>}
      <div class="ag-imp-list">
        {query ? (
          hits.length ? <ul>{hits.slice(0, SHOWN).map(row)}</ul> : <p class="muted">{none}</p>
        ) : months.map(([month, of]) => {
          const n = count(of), isOpen = open.has(month);
          return (
            <div key={month}>
              <div class="ag-imp-month">
                <Checkbox checked={n === of.length} onChange={(on) => set(of, on)} label={month} />
                <button type="button" class="ag-imp-open" aria-expanded={isOpen} aria-label={`${month}: ${n} of ${chatsWord(of.length)} selected`} onClick={() => setOpen((v) => { const next = new Set(v); if (!next.delete(month)) next.add(month); return next; })}>
                  <span class="muted">{n && n < of.length ? `${num(n)} of ${chatsWord(of.length)}` : chatsWord(of.length)}</span><Icon name={isOpen ? "down" : "right"} size={11} />
                </button>
              </div>
              {isOpen && <ul>{of.slice(0, SHOWN).map(row)}</ul>}
              {isOpen && of.length > SHOWN && <p class="muted ag-imp-more">{`And ${chatsWord(of.length - SHOWN)} more. Search to find one.`}</p>}
            </div>
          );
        })}
        {query && hits.length > SHOWN && <p class="muted ag-imp-more">{`And ${chatsWord(hits.length - SHOWN)} more.`}</p>}
      </div>
    </div>
  );
}
