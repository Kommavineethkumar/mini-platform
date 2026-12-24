/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the list that has the focus */
// The code of a task (Labs, `labsTask`): every place it touched, by file, with the first line as it reads now. In the shape of the list
// of changed files (../gitchanges/ChangedFiles.tsx). Under them, the commits that name the task.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, formatShortcut, Icon, Kbd, useFocusScope } from "@mini/kit";
import { fileIcon } from "../fileIcon";
import { useGiveBack } from "../keyboard";
import { basename, dirname } from "../paths";
import type { FileRows, Row, TaskDesk } from "./desk";
import { ago } from "../linestory/words";
import { commitsWords, type TaskCommit } from "./commits";
import { MAX_PLACES, placesWords, placeWords, taskOf, type TaskRef } from "./model";
import { Dot, standing, useSnap } from "./TaskChip";

export function TaskPlaces({ desk, task }: { desk: TaskDesk; task: TaskRef }) {
  const { kept, now } = useSnap(desk), places = taskOf(kept, task.id)?.places ?? [], stamp = places.map((p) => `${p.id}:${p.path}:${p.line}:${p.to}`).join();
  const [files, setFiles] = useState<FileRows[] | null>(null), [at, setAt] = useState<string | null>(null), id = useId();
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useEffect(() => { let live = true; void desk.rows(task.id).then((f) => { if (live) setFiles(f); }); return () => { live = false; }; }, [desk, task.id, stamp]);

  const [commits, setCommits] = useState<TaskCommit[]>([]);
  useEffect(() => { let live = true; void desk.commits(task).then((c) => { if (live) setCommits(c); }); return () => { live = false; }; }, [desk, task.id, task.title]);

  const rows: { file: FileRows; row: Row }[] = (files ?? []).flatMap((file) => file.rows.map((row) => ({ file, row })));
  const ids = [...rows.map((r) => r.row.place.id), ...(files ? commits.map((c) => c.sha) : [])];
  const i = Math.max(0, ids.indexOf(at ?? "")), on = rows[i], has = ids.length > 0;
  useLayoutEffect(() => { (list.current ?? root.current)?.focus({ preventScroll: true }); }, [has]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i, ids.length]);

  const pick = (r = on) => { if (r && r.file.missing !== "gone") void desk.go(r.row.place); };
  /** What is not there any more can be let go here, since it has no mark in the text to press. */
  const lost = on && (on.file.missing === "gone" ? on.file.rows.map((r) => r.place.id) : !on.file.missing && on.row.code === undefined ? [on.row.place.id] : null);
  const letGo = () => { if (!lost) return; setAt(rows[i + lost.length]?.row.place.id ?? rows[i - 1]?.row.place.id ?? null); desk.takeOff(task.id, lost); list.current?.focus(); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); desk.closePanel(); return; }
    if (e.target !== list.current || !has) return;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : null;
    if (to !== null) { e.preventDefault(); setAt(ids[Math.max(0, Math.min(ids.length - 1, to))] ?? null); }
    else if (e.key === "Enter") { e.preventDefault(); const c = commits[i - rows.length]; if (e.repeat) return; if (c) desk.showCommit(c.sha); else pick(); }
    else if (e.key === "Delete" && lost) { e.preventDefault(); letGo(); }
  };
  const stands = standing(desk, task.id);
  let n = -1;
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={desk.closePanel} />
      <div ref={root} class="qo fif gitc tk-list" role="dialog" aria-label={`The code of ${task.title}`} tabIndex={-1} onKeyDown={key}>
        <div class="qo-in"><Dot id={task.id} /><h2 title={task.title}>{task.title}</h2>{stands && <span class="gitc-branch"><span class="gitc-name">{stands}</span></span>}</div>
        <div class="fif-status" role="status">{files && has && <>{[places.length ? placesWords(places) : "", commits.length ? commitsWords(commits.length) : ""].filter(Boolean).join(" and ")}, on this device{places.length >= MAX_PLACES && `. Only the newest ${MAX_PLACES} places are kept.`}</>}</div>
        {!files && <EmptyPanel size="inline" icon={null} title="Looking for its lines…" />}
        {files && !has && <EmptyPanel size="compact" icon="code" title="No code is kept for this task on this device" body={now?.id === task.id ? "Lines you change are kept here when you save the file." : "Work on it, and the lines you change are kept here when you save a file."} />}
        {has && <div ref={list} class="qo-list" id={id} role="listbox" aria-label={commits.length ? "Its places and commits" : "Its places"} tabIndex={0} aria-activedescendant={`${id}-${i}`}>
          {files?.map((file) => {
            const name = basename(file.path);
            return [
              <div key={file.path} class="fif-file head" role="presentation" title={file.path}><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dirname(file.path)}</span>{file.missing && <span class="tk-why">{file.missing === "gone" ? "Deleted" : "Could not be read"}</span>}</div>,
              ...file.rows.map((row) => {
                n++;
                const mine = n, words = placeWords(row.place, row.lines), said = file.missing === "gone" ? "Deleted" : row.code === undefined && !file.missing ? "Changed since" : "";
                return (
                  <div key={row.place.id} id={`${id}-${mine}`} class={`tk-row${said ? " lost" : ""}`} role="option" aria-selected={mine === i} aria-label={[words, name, said || row.code].filter(Boolean).join(", ")}
                    onMouseMove={() => { if (mine !== i) setAt(row.place.id); }} onClick={() => { setAt(row.place.id); pick({ file, row }); }}>
                    <span class="tk-w">{words}</span>{row.code ? <code>{row.code}</code> : said && !file.missing && <span class="tk-why">{said}</span>}
                  </div>
                );
              }),
            ];
          })}
          {commits.length > 0 && <div class="fif-file head" role="presentation"><Icon name="branch" size={14} /><span class="n">Commits</span></div>}
          {commits.map((c, k) => { const mine = rows.length + k, when = ago(c.at, Date.now()); return (
            <div key={c.sha} id={`${id}-${mine}`} class="tk-row" role="option" aria-selected={mine === i} aria-label={`Commit, ${c.subject}, ${when}`} title={c.short}
              onMouseMove={() => { if (mine !== i) setAt(c.sha); }} onClick={() => desk.showCommit(c.sha)}>
              <span class="tk-c">{c.subject}</span><span class="tk-when">{when}</span>
            </div>
          ); })}
        </div>}
        <div class="qo-foot">
          {has && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> {on || !commits.length ? "go there" : "open it"} </>}<Kbd>esc</Kbd> close
          {lost && <Button size="sm" kind="ghost" class="gitc-ask" onClick={letGo}>{on?.file.missing === "gone" ? "Take this file off" : "Take this place off"}</Button>}
          {now?.id !== task.id && <Button size="sm" kind="primary" class="gitc-ask" onClick={() => { desk.closePanel(); desk.take(task); }}>Work on this</Button>}
        </div>
      </div>
    </>
  );
}
