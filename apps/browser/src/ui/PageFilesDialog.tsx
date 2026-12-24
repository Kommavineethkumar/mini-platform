// "Save files from this page": the files the page links to and its larger pictures, by kind. Tick what to keep, press Save, and the line
// under the page (SavingFiles.tsx) takes over. The panel is about the page as it was read: when that page changes or closes, it says so
// and offers nothing from it any more.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel } from "@mini/kit";
import { FILE_KINDS, FILE_LIMITS, LARGE_BYTES, TROUBLE_LINE, fileLine, firstTicks, leftOutLines, tickGroup, totalLine, totalOf, withFacts, type PageFile, type PageFiles } from "../core/pageFiles";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { askFacts, filesTab, policyNote, readPageFiles, saveFiles, saving, savingNow, type FilesRead } from "../pageFiles";
import { activeTab } from "../state";
import { useOcclusion } from "../tabActions";
import "./PageFiles.css";

const TITLE = "Save files from this page";
/** A long group opens on this many, so the next kind is in sight. */
const FIRST_ROWS = 8;

const SAYS = {
  reading: { kind: "loading", title: "Looking for files on this page…" },
  loading: { kind: "empty", title: "This page is still loading", body: "Wait until it has finished, then try again.", again: "Try again" },
  failed: { kind: "empty", title: "Mini couldn't read this page", body: "Try again in a moment. Some pages can't be read.", again: "Try again" },
  changed: { kind: "empty", title: "This page has changed", body: "The files here were from the page as it was before. Read it again to see what it links to now.", again: "Read again" },
  gone: { kind: "empty", title: "This page is closed", body: "Its files can't be listed any more." },
  none: { kind: "empty", title: "No files on this page", body: "Mini looks for links to documents, archives, audio and video, and for larger pictures. Some pages show theirs only after you scroll to them or open a section.", again: "Look again" },
} as const;

export function PageFilesDialog() {
  const tabId = filesTab.value;
  return tabId ? <Panel key={tabId} tabId={tabId} /> : null;
}

const close = () => { filesTab.value = null; };

function Panel({ tabId }: { tabId: string }) {
  useOcclusion(true, "page-files");
  const [read, setRead] = useState<FilesRead | { state: "reading" }>({ state: "reading" });
  // Each reading has a number: an answer to an earlier one is dropped.
  const asked = useRef(0);
  const start = () => {
    const mine = ++asked.current;
    setRead({ state: "reading" });
    void readPageFiles(tabId).then((r) => { if (asked.current === mine) setRead(r); });
  };
  useEffect(() => { start(); return () => { asked.current++; }; }, []);

  // Read while drawing, so a page that moves on takes its files off the panel at once; the effect makes that final.
  const now: FilesRead | { state: "reading" } = read.state !== "ready" || isCurrentPageActionSource(read.source) ? read : { state: capturePageActionSource(tabId) ? "changed" : "gone" };
  useEffect(() => { if (now !== read) setRead(now); }, [now.state]);
  const front = activeTab.value?.id === tabId, open = capturePageActionSource(tabId) !== undefined;
  useEffect(() => {
    if (front || !open) return;
    close();
    quietToast("The list of files was closed because another tab is in front.");
  }, [front, open]);

  if (now.state === "ready" && now.list.files.length) return <Files key={asked.current} source={now.source} first={now.list} onRead={start} />;
  const none = now.state === "ready" ? now.list : null;
  const says = SAYS[now.state === "ready" ? "none" : now.state];
  return (
    <Dialog title={TITLE} width={600} onClose={close} class="pf-dialog" footer={<Button onClick={close}>Close</Button>}>
      <EmptyPanel key={now.state} size="compact" kind={says.kind} announce title={says.title} icon={null} body={"body" in says ? says.body : undefined}
        action={"again" in says ? { label: says.again, onClick: start } : undefined} />
      {none && <LeftOut list={none} />}
    </Dialog>
  );
}

const filesAnd = (list: PageFiles): string => {
  const p = list.files.filter((f) => f.kind === "pictures").length, n = list.files.length - p;
  return [n ? (n === 1 ? "1 file" : `${n} files`) : "", p ? (p === 1 ? "1 picture" : `${p} pictures`) : ""].filter(Boolean).join(" and ");
};

function Files({ source, first, onRead }: { source: PageActionSource; first: PageFiles; onRead: () => void }) {
  const [list, setList] = useState(first);
  // What an earlier press saved from this page, while its line is still there: listed, and not ticked again.
  const saved = useMemo(() => new Set(saving.peek()?.tabId === source.tabId ? saving.peek()?.items.flatMap((i) => (i.state === "saved" ? [i.file.url] : [])) : []), []);
  const [ticks, setTicks] = useState(() => firstTicks(first.files.filter((f) => !saved.has(f.url))));
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const save = useRef<HTMLDivElement>(null);
  const picked = list.files.filter((f) => ticks.has(f.id));
  const n = picked.length, full = n >= FILE_LIMITS.save, busy = savingNow();

  const known = useRef(first);
  useEffect(() => askFacts(source, first, (facts) => {
    const was = known.current, next = withFacts(was, facts);
    known.current = next;
    setList(next);
    // A file that is not there, or is a page, is not saved unless the person ticks it.
    const fine = new Set(was.files.filter((f) => !f.trouble).map((f) => f.id));
    const bad = new Set(next.files.filter((f) => f.trouble && fine.has(f.id)).map((f) => f.id));
    if (bad.size) setTicks((t) => new Set([...t].filter((id) => !bad.has(id))));
  }), []);
  useEffect(() => { box.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true }); }, []);
  // The question stands where the buttons were, so the keyboard goes there too.
  useEffect(() => { if (asking) save.current?.querySelector<HTMLElement>("button")?.focus(); }, [asking]);

  const tick = (next: Set<number>) => { setTicks(next); setAsking(false); };
  const go = () => {
    if (!asking && totalOf(picked).bytes > LARGE_BYTES) { setAsking(true); return; }
    if (saveFiles(source, picked)) close();
    else { setAsking(false); quietToast("Mini couldn't start saving. Read the page again."); }
  };
  const total = totalLine(picked), label = n === 1 ? "Save 1 file" : `Save ${n} files`, note = policyNote();
  const status = busy ? "Mini is still saving the files you chose before." : !n ? "Tick the files to save." : asking ? `${n === 1 ? "This is" : "Together these are"} ${total.replace(/^About/, "about")}. Save anyway?` : `${n} ticked${total ? `, ${total.replace(/^About/, "about")}` : ""}.${full ? ` Mini saves up to ${FILE_LIMITS.save} at a time.` : ""}`;

  return (
    <Dialog title={TITLE} width={600} onClose={close} class="pf-dialog" sub={`Mini found ${filesAnd(list)}. What you tick is saved to Downloads.`}
      footer={<div ref={save} class="pf-foot">
        <span class="pf-status" role="status">{status}</span>
        <div class="pf-buttons">
          {asking ? <Button onClick={() => setAsking(false)}>Go back</Button> : <Button onClick={close}>Cancel</Button>}
          <Button kind="primary" onClick={go} disabled={!n || busy}>{asking ? "Save anyway" : n ? label : "Save files"}</Button>
        </div>
      </div>}>
      <div ref={box} class="pf-list">
        {FILE_KINDS.map((k) => {
          const group = list.files.filter((f) => f.kind === k.id);
          return group.length > 0 && <Group key={k.id} label={k.label} group={group} ticks={ticks} full={full} saved={saved} onTick={tick} />;
        })}
      </div>
      <LeftOut list={list} onRead={list.later ? onRead : undefined} />
      {note && <p class="pf-note">{note}</p>}
    </Dialog>
  );
}

function Group({ label, group, ticks, full, saved, onTick }: { label: string; group: PageFile[]; ticks: Set<number>; full: boolean; saved: Set<string>; onTick: (next: Set<number>) => void }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const here = group.filter((f) => ticks.has(f.id)).length, can = group.filter((f) => !f.trouble).length;
  const on = here > 0 && here >= can;
  const shown = all || group.length <= FIRST_ROWS + 2 ? group : group.slice(0, FIRST_ROWS);
  const reveal = () => { setAll(true); requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>("input")[FIRST_ROWS]?.focus({ preventScroll: true })); };
  return (
    <section class="pf-group" aria-label={label}>
      <div class="pf-head">
        <Checkbox checked={on} disabled={full && !here} inputRef={(el) => { if (el) el.indeterminate = here > 0 && !on; }}
          onChange={() => onTick(tickGroup(ticks, group, !on))}
          label={<><strong>{label}</strong> <span class="pf-count">{here && here < group.length ? `${here} of ${group.length}` : group.length}</span></>} />
      </div>
      <ul ref={list} class="pf-files">
        {shown.map((f) => {
          const ticked = ticks.has(f.id);
          return (
            <li key={f.id}>
              <Checkbox checked={ticked} disabled={full && !ticked} onChange={(v) => { const next = new Set(ticks); if (v) next.add(f.id); else next.delete(f.id); onTick(next); }}
                label={<span class="pf-name">{f.words || f.name}</span>}
                sub={<span class="pf-sub">{fileLine(f)}{saved.has(f.url) ? " · Saved just now" : ""}{f.trouble && <span class="pf-trouble">{TROUBLE_LINE[f.trouble]}</span>}</span>} />
            </li>
          );
        })}
      </ul>
      {shown.length < group.length && <Button size="sm" kind="ghost" onClick={reveal}>{`Show ${group.length - shown.length} more`}</Button>}
    </section>
  );
}

function LeftOut({ list, onRead }: { list: PageFiles; onRead?: (() => void) | undefined }) {
  const lines = leftOutLines(list);
  if (!lines.length) return null;
  return (
    <div class="pf-left">
      {lines.map((l) => <p key={l} class="pf-note">{l}</p>)}
      {onRead && <Button size="sm" kind="ghost" onClick={onRead}>Read the page again</Button>}
    </div>
  );
}
