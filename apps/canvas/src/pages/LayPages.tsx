// The dialog for laying pages out (useLayPages.tsx): what to lay out, the rows it comes to with a tick for each, and one button that does it.
// Nothing is on a board before that press.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, ProgressLine, Segmented } from "@mini/kit";
import type { LayAsk } from "./layAsk";
import { addressWords } from "./page";
import { rowsWords, tidyRows, type Row } from "./rows";
import { siteUrl } from "./siteMap";
import "./layPages.css";

export interface Found { rows: Row[]; /** What the board is called when a new one is made. */ title: string }
export interface LayPagesProps {
  ask: LayAsk;
  /** The Agent asked for it, by this name; null when the person opened it here. */
  by: string | null;
  /** They go on a new board of the person's own, and why. */
  fresh: string | null;
  /** A project can be laid out from here. */
  project: boolean;
  tabs(): Promise<Found>;
  site(url: string, gone: () => boolean): Promise<Found>;
  /** Puts these down. Answers why it could not, or null. */
  put(found: Found): Promise<string | null>;
  putProject(name: string | undefined): Promise<string | null>;
  onClose(): void;
}
type What = "tabs" | "site" | "project" | "pages";

export function LayPages(p: LayPagesProps) {
  const [what, setWhat] = useState<What>(p.ask.what), [url, setUrl] = useState(p.ask.site ?? "");
  const [found, setFound] = useState<Found | null>(p.ask.rows ? { rows: p.ask.rows, title: p.ask.title ?? "Pages" } : null), [off, setOff] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const turn = useRef(0), props = useRef(p);
  props.current = p;
  useEffect(() => () => { turn.current++; }, []);
  const look = async (get: (gone: () => boolean) => Promise<Found>) => {
    const mine = ++turn.current, gone = () => mine !== turn.current;
    setBusy(true); setProblem(""); setFound(null); setOff(new Set());
    try { const f = await get(gone); if (!gone()) setFound(f); } catch (e) { if (!gone()) setProblem(e instanceof Error && e.message ? e.message : "That could not be read. Try again."); } finally { if (!gone()) setBusy(false); }
  };
  useEffect(() => { if (what === "tabs") void look(() => props.current.tabs()); else if (what !== "pages") { turn.current++; setBusy(false); setProblem(""); setFound(null); } }, [what]);
  const address = siteUrl(url), { rows, over } = tidyRows(found?.rows ?? []), chosen = rows.filter((_, i) => !off.has(i)), n = chosen.reduce((sum, r) => sum + r.pages.length, 0);
  const read = () => { if (address && !busy) void look((gone) => props.current.site(address, gone)); };
  const put = async () => {
    if (busy) return;
    setBusy(true);
    const no = what === "project" ? await p.putProject(p.ask.project) : await p.put({ rows: chosen, title: found?.title ?? "Pages" });
    if (no) { setBusy(false); setProblem(no); } else p.onClose();
  };
  const site = what === "site" && !found, ready = what === "project" || n > 0;
  return (
    <Dialog title="Lay out pages" width={460} onClose={p.onClose} class="lay-pages" sub={p.by ? `${p.by} asks to put these on a board. Nothing is there until you say so.` : "Each page becomes a picture you can go into, in rows with names."}
      footer={<><Button kind="ghost" onClick={p.onClose}>{p.by ? "Not now" : "Cancel"}</Button>
        {site ? <Button kind="primary" disabled={!address || busy} onClick={read}>Find its pages</Button>
          : <Button kind="primary" disabled={busy || !ready} onClick={() => void put()}>{what === "project" ? "Lay out the project" : n ? `Lay out ${n === 1 ? "1 page" : `${n} pages`}` : "Lay out"}</Button>}</>}>
      {p.ask.what !== "pages" && <Segmented kind="choice" label="What to lay out" value={what} onChange={(v) => setWhat(v as What)} items={[{ value: "tabs", label: "Open tabs" }, { value: "site", label: "A site" }, ...(p.project ? [{ value: "project", label: "A project" }] : [])]} />}
      {what === "site" && <Field label="Address of the site" value={url} placeholder="docs.example.com" onInput={(v) => { setUrl(v); if (found) setFound(null); }} onEnter={read} />}
      {site && !busy && <p class="lay-note" data-tells>Mini opens it once, signed in to nothing, and reads its list of pages.</p>}
      {what === "project" && <p class="lay-note" data-tells>{p.ask.project ? `“${p.ask.project}” goes on a board of its own: its pages, notes, tasks and files, in a frame for each app.` : "The project Mini is in goes on a board of its own: its pages, notes, tasks and files, in a frame for each app."}</p>}
      {busy && <ProgressLine label={what === "site" ? "Looking for pages" : "Working"} />}
      {problem && <p class="lay-note" role="alert">{problem}</p>}
      {found && !busy && !rows.length && <p class="lay-note" role="status">{what === "tabs" ? "No page is open in the Browser. Private tabs are never listed." : "No pages were found there."}</p>}
      {rows.length > 0 && what !== "project" && <>
        <ul class="lay-rows" aria-label="Rows">
          {rows.map((r, i) => <li key={`${i} ${r.name}`}><Checkbox checked={!off.has(i)} label={r.name} sub={r.pages.slice(0, 3).map((q) => q.title ?? addressWords(q.url)).join(", ")} onChange={(on) => setOff((was) => { const next = new Set(was); if (on) next.delete(i); else next.add(i); return next; })} /><span class="lay-count">{r.pages.length}</span></li>)}
        </ul>
        <p class="lay-note" data-tells>{rowsWords(chosen)}.{over ? ` ${over} more are left out: a board takes 300 at a time.` : ""}{p.fresh ? ` ${p.fresh}` : ""}</p>
      </>}
    </Dialog>
  );
}
