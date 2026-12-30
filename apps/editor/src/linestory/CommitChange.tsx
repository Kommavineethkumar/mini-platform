// "Show the change" of the story of a line (Labs, `labsLineStory`): what one commit changed, in this file, or in all of its files when it
// was opened from a task's list. In the shape of an earlier version (../gitchanges/EarlierVersions.tsx), over the column. It only reads.
import type { EditorView } from "@codemirror/view";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { parsePatch } from "@mini/types";
import { Empty, Icon, IconButton, Spinner } from "@mini/kit";
import { type FileDiff, rowsOf } from "../commit/model";
import { DiffView } from "../DiffView";
import { specOf } from "../gitchanges/model";
import { gitHere } from "../repos/here";
import "../gitchanges/review.css";
import type { Commit } from "./story";
import { ago, exact, whyNone } from "./words";

const MOST_FILES = 50;
interface Shown { files: { path: string; diff: FileDiff }[]; more: number }

async function changeOf({ sha, path }: Commit): Promise<Shown> {
  const d = await gitHere.diff({ commit: sha, ...(path ? { paths: [specOf(path)] } : {}) }), files = parsePatch(d.patch ?? "");
  return { files: files.slice(0, MOST_FILES).map((f, i) => ({ path: f.path, diff: rowsOf(f.text, d.truncated && i === files.length - 1) })), more: Math.max(0, d.files.length - MOST_FILES) };
}

export function CommitChange({ change, view, onBack }: { change: Commit; view: EditorView | null; onBack(): void }) {
  const [got, setGot] = useState<Shown | { why: string } | null>(null), body = useRef<HTMLElement>(null), { subject, author, at, path, line } = change;
  useEffect(() => { body.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    let here = true;
    changeOf(change).then((c) => { if (here) setGot(c); }, (e: unknown) => { if (here) setGot({ why: whyNone(e) }); });
    return () => { here = false; };
  }, [change]);
  // The line the story is about, where it came in.
  useLayoutEffect(() => {
    const i = got && "files" in got && line ? got.files[0]?.diff.rows.findIndex((r) => r.kind === "add" && r.b === line) ?? -1 : -1, row = i < 0 ? undefined : body.current?.querySelectorAll<HTMLElement>(".diff > .dr")[i];
    row?.setAttribute("data-at", "");
    row?.scrollIntoView?.({ block: "center" });
  }, [got]);
  const column = view?.dom.closest(".col") ?? document.querySelector(".ed .col");
  return column && createPortal(
    <section class="rv" aria-label={`The change “${subject}”`} onKeyDown={(e) => { if (!e.defaultPrevented && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onBack(); } }}>
      <div class="rv-bar">
        <IconButton icon="left" label="Back to the story" shortcut="Escape" onClick={onBack} />
        <h2 title={subject}><Icon name="history" size={14} /><span class="n">{subject}</span></h2>
      </div>
      <div class="rv-what"><span title={exact(at)}>{author}, {ago(at, Date.now())}</span><span class="s">{path ?? (got && "files" in got ? `${got.files.length + got.more} ${got.files.length + got.more === 1 ? "file" : "files"}` : "")}</span></div>
      <section ref={body} class="rv-body" tabIndex={-1} aria-label={path ? `What it changed in ${path}` : "What it changed"}>
        {!got ? <div class="center"><Spinner color="var(--muted)" /></div>
          : "why" in got ? <div class="center"><Empty icon="info" title="This change can't be shown" sub={got.why} /></div>
          : !got.files.length ? <div class="center"><Empty icon="info" title="No lines were changed" sub="A merge, or a commit without files." /></div>
          : got.files.map((f) => (
            <div key={f.path}>
              {!path && <h3 class="ls-file">{f.path}</h3>}
              {f.diff.rows.length ? <DiffView rows={f.diff.rows} note={f.diff.note} label={`What it changed in ${f.path}`} /> : <p class="ls-file-note">{f.diff.binary ? "Not shown as text." : f.diff.note}</p>}
            </div>
          ))}
        {got && "files" in got && got.more > 0 && <p class="ls-file-note">{got.more.toLocaleString("en-US")} more {got.more === 1 ? "file is" : "files are"} not shown.</p>}
      </section>
    </section>, column);
}
