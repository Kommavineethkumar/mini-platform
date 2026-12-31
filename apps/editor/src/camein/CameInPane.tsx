// What came in between two commits, to read (`show.changes` with `between`, sent by Terminal's line after a pull): the list of files
// with the commits over it, and one file after another in the Diff view's rows. In the place and the look of a review
// (../gitchanges/ReviewPane.tsx), but there is nothing to tick, commit or put back: it is all in the project already.
import { Button, Disclosure, Empty, formatShortcut, Icon, IconButton, Kbd, ListRow, Spinner, Waiting } from "@mini/kit";
import { listStep } from "@mini/kit/src/keys";
import { resolvePath } from "@mini/kit/src/resolvePath";
import type { Between } from "@mini/sdk/came-in";
import type { GitDiffFile } from "@mini/types";
import { useEffect, useRef, useState } from "preact/hooks";
import { DiffView } from "../DiffView";
import { fileIcon } from "../fileIcon";
import { whenWords } from "../leftoff/found";
import { basename, dirname } from "../paths";
import "../gitchanges/review.css";
import "./camein.css";
import { fileIn, type Listed, listed, type Shown } from "./read";

/** A longer list than this can be narrowed down by typing. */
const FILTER_FROM = 20;
/** Rows drawn at once; typing finds the rest. */
const MAX_ROWS = 500;
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

function whyNot(e: unknown): string {
  const x = e as { code?: string; message?: string } | null;
  if (x?.code === "capability_not_granted" || x?.code === "capability_not_declared") return "The Editor is not allowed to read this project's history. You can allow it on the Editor's page in the Library.";
  return /revision/i.test(x?.message ?? "") ? "These commits are not in the project any more." : "What came in could not be read just now.";
}
const Count = ({ added, removed }: { added: number; removed: number }) => <span class="num ci-num"><span class="add">+{added.toLocaleString("en-US")}</span> <span class="del">−{removed.toLocaleString("en-US")}</span></span>;

/** `onOpen`: a file by its full path. `onClose`: back to what was in front. */
export function CameInPane({ between, title, onOpen, onClose }: { between: Between; title: string; onOpen(path: string): void; onClose(): void }) {
  const [all, setAll] = useState<Listed | null>(null), [error, setError] = useState<string | null>(null), [tries, again] = useState(0);
  const [at, setAt] = useState<string | null>(null), [q, setQ] = useState(""), [now, setNow] = useState<{ path: string; is?: Shown; error?: string } | null>(null);
  const root = useRef<HTMLElement>(null), body = useRef<HTMLElement>(null), left = useRef<string | null>(null);
  const files = all?.files ?? [], i = files.findIndex((f) => f.path === at), file = files[i], is = now && now.path === file?.path ? now : undefined;

  useEffect(() => {
    let here = true;
    setAll(null); setError(null); setAt(null); setQ("");
    listed(between).then((l) => { if (here) setAll(l); }, (e: unknown) => { if (here) setError(whyNot(e)); });
    return () => { here = false; };
  }, [between, tries]);
  useEffect(() => {
    if (!file) return;
    let here = true;
    fileIn(between, file).then((s) => { if (here) setNow({ path: file.path, is: s }); }, (e: unknown) => { if (here) setNow({ path: file.path, error: whyNot(e) }); });
    return () => { here = false; };
  }, [between, file]);
  // The keyboard is in here from the start: on the file that was looked at, on the first row, or in the text.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (file) { left.current = file.path; body.current?.scrollTo?.({ top: 0 }); body.current?.focus({ preventScroll: true }); return; }
    const rows = [...el.querySelectorAll<HTMLElement>(".ci-list [data-path]")];
    (rows.find((r) => r.dataset.path === left.current) ?? el.querySelector<HTMLElement>(".ci-find") ?? rows[0] ?? body.current)?.focus({ preventScroll: true });
  }, [file, !!all, error]);

  const step = (dir: 1 | -1) => { const to = files[i + dir]; if (file && to) setAt(to.path); };
  const back = () => { if (file) setAt(null); else if (q) setQ(""); else onClose(); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    const done = (fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (e.key === "Escape") { done(back); return; }
    const el = e.target as HTMLElement, typing = !!el.closest("input");
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (file && !typing) {
      const k = /^Key[JK]$/.test(e.code) ? e.code[3]?.toLowerCase() : e.key.toLowerCase();
      if (k === "j") done(() => step(1)); else if (k === "k") done(() => step(-1));
      return;
    }
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(".ci-list [data-path]") ?? [])], n = rows.indexOf(el);
    if (typing && e.key === "ArrowDown") { if (rows[0]) done(() => rows[0]?.focus()); return; }
    const to = n < 0 ? null : listStep(e.key, n, rows.length);
    if (to !== null) done(() => rows[to]?.focus());
  };

  const words = q.trim().toLowerCase(), found = words ? files.filter((f) => f.path.toLowerCase().includes(words)) : files;
  const row = (f: GitDiffFile) => {
    const name = basename(f.path), dir = dirname(f.path);
    return <li key={f.path}><ListRow icon={fileIcon(name)} title={<>{name}{(dir || f.oldPath) && <span class="ci-dir">{f.oldPath ? `${dir ? `${dir}, ` : ""}was ${f.oldPath}` : dir}</span>}</>} meta={f.binary ? undefined : <Count added={f.additions} removed={f.deletions} />} tip={f.path} data-path={f.path} aria-label={`${f.path}, ${f.additions} added, ${f.deletions} removed`} onClick={() => setAt(f.path)} /></li>;
  };
  const name = file ? basename(file.path) : "";
  return (
    <section ref={root} class="rv ci" aria-label={title} onKeyDown={key}>
      <div class={`rv-bar${file ? "" : " ci-top"}`}>
        {file ? <>
          <IconButton icon="left" label="Back to the list" shortcut="Escape" onClick={() => setAt(null)} />
          <h2 title={file.path}><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dirname(file.path)}</span></h2>
          <span class="rv-of" role="status">File {i + 1} of {files.length}</span>
          <IconButton icon="up" size={14} label="Previous file" shortcut="K" disabled={i <= 0} onClick={() => step(-1)} />
          <IconButton icon="down" size={14} label="Next file" shortcut="J" disabled={i >= files.length - 1} onClick={() => step(1)} />
          <span class="rv-acts">{is?.is && !is.is.gone && <Button size="sm" kind="ghost" icon="edit" title="Opens the file as it is now" onClick={() => onOpen(resolvePath(file.path, between.folder))}>Open the file</Button>}</span>
        </> : <>
          <h2><span class="n">{title}</span></h2>
          {all && <span class="rv-of" role="status">{many(files.length, "file")}</span>}
          <span class="rv-acts"><Button size="sm" onClick={onClose}>Done</Button></span>
        </>}
      </div>
      {file && <div class="rv-what">{is?.is && <><span>{is.is.says}</span>{is.is.rows.length > 0 && <Count added={is.is.added} removed={is.is.removed} />}</>}</div>}
      <section ref={body} class="rv-body" tabIndex={-1} aria-label={file ? `What came in for ${name}` : "Files that came in"}>
        {error ? <div class="center"><Empty icon="warn" title={error} action={<Button size="sm" icon="refresh" onClick={() => again((n) => n + 1)}>Try again</Button>} /></div>
          : !all || (file && !is) ? <Waiting class="center"><Spinner color="var(--muted)" /></Waiting>
          : file ? (is?.error ? <div class="center"><Empty icon="warn" title={is.error} /></div>
            : is?.is?.rows.length ? <DiffView rows={is.is.rows} note={is.is.note} label={`What came in for ${name}`} />
            : <div class="center"><Empty icon="info" title={is?.is?.note ?? ""} /></div>)
          : <div class="ci-list">
            {all.commits.length > 0 && <Disclosure defaultOpen={all.commits.length <= 5} title={all.more ? `The newest ${many(all.commits.length, "commit")}` : many(all.commits.length, "commit")}>
              <ul class="ci-commits">{all.commits.slice(0, 50).map((c) => <li key={c.sha}><span class="w">{c.subject}</span><span class="d">{c.author}, {whenWords(c.at, Date.now())}</span></li>)}{all.commits.length > 50 && <li class="d">and {many(all.commits.length - 50, "more commit")}</li>}</ul>
            </Disclosure>}
            {files.length > FILTER_FROM && <input class="ci-find" type="search" aria-label="Find a file that came in" placeholder="Type part of a file's name" value={q} spellcheck={false} autocomplete="off" onInput={(e) => setQ(e.currentTarget.value)} />}
            <span class="sr-only" role="status">{!words ? "" : found.length ? `${many(found.length, "file")} found` : `No file matches “${q.trim()}”.`}</span>
            {found.length ? <ul>{found.slice(0, MAX_ROWS).map(row)}</ul> : <p class="ci-none">{words ? `No file matches “${q.trim()}”.` : "The files are the same as before."}</p>}
            {found.length > MAX_ROWS && <p class="ci-none">The first {MAX_ROWS} of {found.length.toLocaleString("en-US")}. Type to find the rest.</p>}
          </div>}
      </section>
      <div class="rv-foot"><span class="rv-keys">{file ? <><Kbd>J</Kbd><Kbd>K</Kbd> file <Kbd>esc</Kbd> list</> : <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> look <Kbd>esc</Kbd> done</>}</span></div>
    </section>
  );
}
