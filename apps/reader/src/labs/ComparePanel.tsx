// "Compare with another version" (Labs, `labsCompare`): pick the other PDF, then read what changed as a list beside the page,
// each change one press from its place in the PDF that is open. The other file is read in memory and closed; nothing is
// stored, and nothing leaves the device. The rules are in diff.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, Spinner } from "@mini/kit";
import { activeContext, api, explain, sameWorkspace } from "../api";
import type { DocRecord } from "../core";
import { PdfPasswordError } from "../pdf";
import { isPdfPath, WORKSPACE } from "../policy";
import type { DocState } from "../session";
import { clipSegments, compareModels, comparisonText, leftOut, shownAt, spaced, summary, swapped, type Change, type Comparison, type Segment } from "./diff";
import { copyText, onRowKey, PanelShell, textStatus } from "./PanelShell";
import type { LabsApi } from "./useReaderLabs";
import { fileLabel, folderOf, versionsBeside } from "./versions";

/** What was compared, and where the person is in it. `comparison` is read with the open PDF as the newer one. */
export interface CompareMemory { generation: number; name: string; comparison: Comparison; openIsNewer: boolean; at: number }

type Step =
  | { is: "pick"; problem?: string }
  | { is: "reading"; name: string; done: number; total: number }
  | { is: "comparing"; name: string }
  | { is: "done" };

const KIND = { changed: "Changed", added: "Added", removed: "Removed" } as const;
/** Longest run of added or removed text a row shows; the page shows the rest. */
const ROW_TEXT = 420;

export function ComparePanel({ api: labs, s, narrow }: { api: LabsApi; s: DocState; narrow: boolean }) {
  const { deps, compared } = labs;
  const kept = compared.current?.generation === s.generation ? compared.current : null;
  const [, redraw] = useState(0);
  const [step, setStep] = useState<Step>(() => (kept ? { is: "done" } : { is: "pick" }));
  const [folded, setFolded] = useState(false);
  const run = useRef<{ stop: boolean } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => () => { if (run.current) run.current.stop = true; }, []);
  // The light goes with the panel; opened again on the same change, it comes back.
  useEffect(() => { if (kept) show(kept.at, false); }, []);

  // Folded is for a pane where the panel lies over the page; made wider, the list is back.
  const small = folded && narrow;
  const memory = step.is === "done" ? kept : null;
  const view = memory ? (memory.openIsNewer ? memory.comparison : swapped(memory.comparison)) : null;
  const open = memory?.openIsNewer === false ? "older" : "newer";
  const title = s.title || s.name;

  const keep = (patch: Partial<CompareMemory>) => { if (compared.current) { compared.current = { ...compared.current, ...patch }; redraw((n) => n + 1); } };
  /** Go to change `i` and light it. */
  function show(i: number, fold = true) {
    const m = compared.current;
    if (!m) return;
    const c = (m.openIsNewer ? m.comparison : swapped(m.comparison)).changes[i];
    if (!c) return;
    keep({ at: i });
    const at = shownAt(c, m.openIsNewer ? "newer" : "older");
    if (at) labs.go({ page: at.page, blockId: at.blockId, text: at.text, marks: c.kind === "changed" ? at.marks : [] }); else labs.unlight();
    if (fold && narrow) setFolded(true);
  }
  const move = (by: 1 | -1) => {
    if (!memory || !view?.changes.length) return;
    const n = view.changes.length, i = memory.at < 0 ? (by > 0 ? 0 : n - 1) : (memory.at + by + n) % n;
    show(i);
    const c = view.changes[i] as Change;
    deps.say(`Change ${i + 1} of ${n}, ${KIND[c.kind].toLowerCase()}, page ${shownAt(c, open)?.label ?? ""}`);
  };
  const at = memory?.at ?? -1;
  useLayoutEffect(() => { if (at >= 0) list.current?.children[at]?.scrollIntoView?.({ block: "nearest" }); }, [at, small]);

  async function compare(from: { path: string } | { file: File }, name: string) {
    if (run.current) run.current.stop = true;
    const mine = { stop: false };
    run.current = mine;
    const cancelled = () => mine.stop || deps.session.state.generation !== s.generation;
    labs.unlight();
    compared.current = null;
    setStep({ is: "reading", name, done: 0, total: 0 });
    try {
      let shown = 0;
      const other = await deps.session.readAside(from, { isCancelled: cancelled, onProgress: (done, total) => {
        // A few dozen updates for a long file, not one a page.
        if (cancelled() || (done !== total && done - shown < total / 40)) return;
        shown = done;
        setStep({ is: "reading", name, done, total });
      } });
      if (cancelled()) return;
      if (!other) { setStep({ is: "pick", problem: `${name} has no text to compare. It looks like a scan.` }); return; }
      setStep({ is: "comparing", name });
      const mineModel = await deps.session.ensureModel();
      if (cancelled()) return;
      if (!mineModel) { setStep({ is: "pick", problem: textStatus(deps.session.state)?.text ?? "The PDF that is open has no text to compare." }); return; }
      const comparison = await compareModels(other, mineModel, { cancelled });
      if (cancelled()) return;
      compared.current = { generation: s.generation, name, comparison, openIsNewer: true, at: -1 };
      setStep({ is: "done" });
    } catch (e) {
      if (cancelled()) return;
      // Neither cancelled here nor by another PDF: the workspace it was read from is not the one the person is in now.
      if ((e as Error | null)?.name === "AbortError") { setStep({ is: "pick", problem: `${name} was put away before it was read. Choose it again.` }); return; }
      setStep({ is: "pick", problem: e instanceof PdfPasswordError ? `${name} is password protected, so it cannot be compared here. Save a copy without the password first.` : explain(e) });
    }
  }
  const stop = () => { if (run.current) run.current.stop = true; setStep({ is: "pick" }); };
  const pickFile = (file?: File) => {
    if (!file) return;
    if (!isPdfPath(file.name) && file.type !== "application/pdf") { setStep({ is: "pick", problem: `${file.name} is not a PDF.` }); return; }
    void compare({ file }, file.name);
  };

  const wait = textStatus(s);
  if (step.is === "done" && memory && view) {
    const names = open === "newer" ? { older: memory.name, newer: title } : { older: title, newer: memory.name };
    const n = view.changes.length;
    return (
      <PanelShell title="What changed" region="compare" onClose={labs.close} folded={small} onUnfold={() => setFolded(false)}
        status={small && at >= 0 ? <FoldedRow c={view.changes[at] as Change} open={open} /> : summary(view, open)}
        top={<div class="cmp-names">
          <dl>
            <div><dt>Earlier</dt><dd title={names.older}>{names.older}{open === "older" && <span class="cmp-this"> (open here)</span>}</dd></div>
            <div><dt>Later</dt><dd title={names.newer}>{names.newer}{open === "newer" && <span class="cmp-this"> (open here)</span>}</dd></div>
          </dl>
          <Button size="sm" icon="sync" title="Swap which one is the later version" label="Swap which one is the later version" onClick={() => { keep({ openIsNewer: !memory.openIsNewer }); if (at >= 0) show(at, false); }}>Swap</Button>
        </div>}
        foot={<>
          {n > 0 && <span class="cmp-step">
            <button type="button" class="tool plain" aria-label="Previous change" title="Previous change" onClick={() => move(-1)}><Icon name="up" size={14} /></button>
            <button type="button" class="tool plain" aria-label="Next change" title="Next change" onClick={() => move(1)}><Icon name="down" size={14} /></button>
            <span class="cmp-at">{at >= 0 ? `${at + 1} of ${n}` : `${n}`}</span>
          </span>}
          {!small && n > 0 && <Button size="sm" icon="copy" onClick={() => void copyText(comparisonText(view, names, open), "List of changes copied", deps)}>Copy the list</Button>}
          {!small && <Button size="sm" kind="ghost" onClick={() => { labs.unlight(); compared.current = null; setStep({ is: "pick" }); }}>Compare another</Button>}
        </>}>
        {n === 0
          ? <p class="labs-note">{view.capped || view.blank ? "No changes were found in the text that was compared." : "Both PDFs say the same thing."} Line breaks, page numbers and lines repeated at the top or foot of the pages are not counted, and pictures are not compared.</p>
          : <ol class="labs-list" ref={list} aria-label="Changes" onKeyDown={onRowKey}>
            {view.changes.map((c, i) => <ChangeRow key={c.id} c={c} open={open} current={i === at} onGo={() => show(i)} />)}
          </ol>}
        <Notes c={view} />
      </PanelShell>
    );
  }
  if (step.is === "reading" || step.is === "comparing") {
    const text = step.is === "comparing" ? (s.model ? "Comparing the words…" : textStatus(s)?.text ?? "Comparing the words…")
      : step.total ? `Reading ${step.name}: ${step.done} of ${step.total} pages` : `Opening ${step.name}…`;
    return (
      <PanelShell title="What changed" region="compare" onClose={labs.close} foot={<Button size="sm" onClick={stop}>Cancel</Button>}>
        <p class="labs-wait"><Spinner size={12} /><span role="status">{text}</span></p>
      </PanelShell>
    );
  }
  return (
    <PanelShell title="What changed" region="compare" onClose={labs.close}>
      {wait && !wait.reading ? <p class="labs-note" role="status">{wait.text}</p> : <>
        <p class="labs-lead">Choose the other version of <b>{title}</b>.</p>
        <p class="labs-note">It is read on this device and closed again. The PDF you have open stays open.</p>
        {step.is === "pick" && step.problem && <p class="labs-problem" role="alert"><Icon name="warn" size={14} />{step.problem}</p>}
        <input ref={picker} type="file" accept="application/pdf,.pdf" class="sr" tabIndex={-1} aria-hidden="true" data-compare-file=""
          onChange={(e) => { const i = e.currentTarget; pickFile(i.files?.[0]); i.value = ""; }} />
        <Button kind="primary" icon="folder" onClick={() => picker.current?.click()}>Choose a file…</Button>
        <Recent except={s.path} look={labs.deps.session.inThisWorkspace() && !labs.deps.session.folder.closed} onPick={(path, name) => void compare({ path }, name)} />
      </>}
    </PanelShell>
  );
}

/** The other versions in the open PDF's folder, by their names, and the PDFs opened lately in this workspace. `look`: that folder may be listed. */
function Recent({ except, look, onPick }: { except: string; look: boolean; onPick(path: string, name: string): void }) {
  const [beside, setBeside] = useState<string[]>([]);
  const [docs, setDocs] = useState<DocRecord[] | null | undefined>(undefined);
  const [asked, setAsked] = useState(() => activeContext());
  // Another workspace has its own PDFs, and the same path there is another file.
  useEffect(() => { const off = mini.on("context", () => setAsked((was) => { const now = activeContext(); return sameWorkspace(was, now) ? was : now; })); return () => { off?.(); }; }, []);
  useEffect(() => {
    let live = true;
    setDocs(undefined);
    void api.library(20, asked).then((r) => { if (live) setDocs(Array.isArray(r?.documents) ? r.documents.filter((d) => typeof d?.path === "string" && d.path !== except) : null); }, () => { if (live) setDocs(null); });
    return () => { live = false; };
  }, [except, asked]);
  useEffect(() => {
    let live = true;
    setBeside([]);
    const folder = folderOf(except);
    if (look && except) void Promise.resolve().then(() => mini.fs.list(folder ? `${WORKSPACE}/${folder}` : WORKSPACE))
      .then((entries) => { if (live) setBeside(versionsBeside(except, entries)); }, () => { /* a folder that can't be listed offers nothing */ });
    return () => { live = false; };
  }, [except, asked, look]);
  const pick = (path: string, name: string) => { if (sameWorkspace(asked, activeContext())) onPick(path, name); };
  const others = docs?.filter((d) => !beside.includes(d.path)) ?? [];
  // A version keeps the title of the one before it, so its row says what tells the two apart: the file's name.
  const row = (path: string, name: string, title: string) => <li key={path}><button type="button" class="labs-row" data-row="" title={path} onClick={() => pick(path, name)}><span class="cmp-doc">{title}</span><span class="labs-sub">{path}</span></button></li>;
  return <>
    {beside.length > 0 && (
      <section class="cmp-recent" aria-label="In the same folder">
        <h3>In the same folder</h3>
        <ul class="labs-list" onKeyDown={onRowKey}>{beside.map((path) => row(path, fileLabel(path), fileLabel(path)))}</ul>
      </section>
    )}
    {docs === undefined ? <p class="labs-note" role="status">Checking recent PDFs…</p>
      : docs === null ? <p class="labs-note" role="status">Recent PDFs could not be read. You can still choose a file.</p>
      : others.length > 0 && (
        <section class="cmp-recent" aria-label="Recent PDFs">
          <h3>Or a recent PDF</h3>
          <ul class="labs-list" onKeyDown={onRowKey}>{others.map((d) => row(d.path, d.title || d.path, d.title || d.path))}</ul>
        </section>
      )}
  </>;
}

const cut = (t: string) => {
  if (t.length <= ROW_TEXT) return t;
  // Chinese or Japanese has none near, or only one after a number.
  const space = t.lastIndexOf(" ", ROW_TEXT);
  return `${t.slice(0, space > ROW_TEXT * 0.7 ? space : ROW_TEXT).replace(/[\ud800-\udbff]$/, "")}…`;
};

/** The words of a change: removed ones struck through, added ones underlined, and both named for a screen reader. */
export function Words({ segments }: { segments: readonly Segment[] }) {
  return <>{segments.map((s, i) => {
    const gap = i > 0 && spaced((segments[i - 1] as Segment).text, s.text) ? " " : "";
    return s.kind === "same" ? <span key={i}>{gap}{s.text}</span>
      : <span key={i}>{gap}<span class="sr">{s.kind === "del" ? "removed: " : "added: "}</span>{s.kind === "del" ? <del>{cut(s.text)}</del> : <ins>{cut(s.text)}</ins>}<span class="sr">, </span></span>;
  })}</>;
}
const where = (c: Change, open: "older" | "newer") => {
  const here = c[open], there = c[open === "newer" ? "older" : "newer"];
  return here ? `p. ${here.label}` : there ? `p. ${there.label} of the ${open === "newer" ? "earlier" : "later"} version` : "";
};

function ChangeRow({ c, open, current, onGo }: { c: Change; open: "older" | "newer"; current: boolean; onGo(): void }) {
  return (
    <li>
      <button type="button" class="labs-row" data-row="" data-change={c.kind} aria-current={current ? "true" : undefined} onClick={onGo}>
        <span class="labs-meta"><span class="cmp-kind">{KIND[c.kind]}</span><span class="labs-page">{where(c, open)}</span></span>
        <span class="cmp-words"><Words segments={c.kind === "changed" ? clipSegments(c.segments) : c.segments} /></span>
        {current && !c[open] && <span class="labs-sub">{c.near ? "This passage is not in the PDF that is open. The passage before it is lit." : "This passage is not in the PDF that is open."}</span>}
      </button>
    </li>
  );
}
function FoldedRow({ c, open }: { c: Change; open: "older" | "newer" }) {
  return <span class="cmp-words"><b>{KIND[c.kind]}</b> <span class="labs-page">{where(c, open)}</span> <Words segments={clipSegments(c.segments, 4)} /></span>;
}

/** What the list leaves out, said under it. */
function Notes({ c }: { c: Comparison }) {
  const lines = leftOut(c);
  return lines.length ? <div class="labs-notes">{lines.map((t) => <p key={t}>{t}</p>)}</div> : null;
}
