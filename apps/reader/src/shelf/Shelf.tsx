// The reading shelf on the start screen (Labs: Projects; docs/design/projects.md "In the apps"): the project's PDFs as books, each
// where the project has it, with a ribbon as long as what is read and, with Study on, a flag at each marked page. The rules are in
// model.ts and marks.ts, what is read in useShelf.ts and useMarks.ts.
//
// The screen's one primary button stays "Open a PDF…"; going on with the last book is a plain button under the shelf. The shelf is one
// Tab stop whose arrows walk along it, and "Show as a list" gives the rows of RecentList.tsx instead.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, inProjectLabel, LinkButton, rovingNext, type ProjectHere } from "@mini/kit";
import type { DocRecord } from "../core";
import { RecentList } from "../RecentList";
import { asRow, bookName, nextBook, SHELF_FIRST, shelfSum, whereIn, type Book } from "./model";
import { useStudyLab } from "../study/useStudy";
import { flagsOf, inOrder, marksLine } from "./marks";
import { useShelf } from "./useShelf";

/** The list of what is marked in the project (Study), beside the start screen. */
export interface MarksList { open: boolean; toggle(): void }

export function ProjectShelf({ project, recent, onOpen, marked }: { project: ProjectHere; recent: readonly DocRecord[]; onOpen: (path: string) => void; marked?: MarksList }) {
  const shelf = useShelf(project.ids, recent, useStudyLab());
  const root = useRef<HTMLElement>(null);
  const [all, setAll] = useState(false);
  /** The book the arrows are on, and the one pointed at or focused, which the line tells of. */
  const [at, setAt] = useState("");
  const [told, setTold] = useState("");
  // "Show all" goes with the press: the keyboard goes on at the first book it brought.
  const wasAll = useRef(false);
  useLayoutEffect(() => {
    if (all && !wasAll.current) root.current?.querySelectorAll<HTMLElement>(".shelf-book, .ropen")[SHELF_FIRST]?.focus();
    wasAll.current = all;
  }, [all]);

  if (!shelf?.books.length) return null;
  const { books, list } = shelf, label = inProjectLabel(project);
  const shown = all ? books : books.slice(0, SHELF_FIRST);
  const next = nextBook(books);
  const stop = (shown.find((b) => b.path === at) ?? shown.find((b) => b === next) ?? shown[0])?.path;
  const line = shown.find((b) => b.path === told);
  const marksIn = (b: Book) => shelf.marks.get(b.path)?.excerpts ?? [];
  const sum = marksLine(inOrder([...shelf.marks.values()], books.map((b) => b.path)));

  const walk = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    const to = rovingNext(shown.map((b) => ({ value: b.path })), stop ?? "", e.key, getComputedStyle(e.currentTarget as Element).direction === "rtl");
    if (!to) return;
    e.preventDefault();
    [...root.current?.querySelectorAll<HTMLElement>(".shelf-book") ?? []].find((el) => el.dataset.path === to.value)?.focus();
  };
  const spine = (b: Book) => {
    const marks = marksIn(b), flags = flagsOf(marks, b.pages);
    return (
    <button key={b.path} type="button" class="shelf-book" data-path={b.path} data-state={b.state} data-next={b === next || undefined} data-marked={flags.length > 0 || undefined} tabIndex={b.path === stop ? 0 : -1}
      aria-label={bookName(b, marks.length)} onClick={() => onOpen(b.path)}
      onFocus={() => { setAt(b.path); setTold(b.path); }} onBlur={() => setTold("")}
      onPointerEnter={(e) => { if (e.pointerType !== "touch") setTold(b.path); }}
      onPointerLeave={() => setTold(root.current?.querySelector<HTMLElement>(".shelf-book:focus")?.dataset.path ?? "")}>
      <span class="shelf-spine" style={{ width: `${b.width}px`, height: `${b.height}px` }} aria-hidden="true">
        {b.state !== "new" && <i class="shelf-ribbon" style={{ height: `${Math.round(b.read * 100)}%` }} />}
        {flags.map((f) => <i key={f.at} class="shelf-flag" data-hue={f.hue} style={{ top: `${(f.at * 100).toFixed(1)}%`, width: `${4 + Math.min(f.n, 3)}px` }} />)}
        <span class="shelf-title">{b.title}</span>
      </span>
    </button>
    );
  };
  const unread = shown.filter((b) => b.state !== "read"), read = shown.filter((b) => b.state === "read");

  return (
    <section ref={root} class="shelf" aria-label={label} style={project.color ? { "--shelf-c": project.color } : undefined}>
      <div class="shelf-head">
        <h2><i class="mini-project-dot" style={{ background: project.color }} aria-hidden="true" /> {label}</h2>
        <LinkButton size="sm" onClick={() => { setTold(""); shelf.showList(!list); }}>{list ? "Show as a shelf" : "Show as a list"}</LinkButton>
      </div>
      {list ? <RecentList docs={shown.map(asRow)} onOpen={onOpen} /> : <>
        <div class="shelf-boards" role="toolbar" aria-label={`PDFs in ${project.name}`} onKeyDown={walk}>
          {unread.length > 0 && <div class="shelf-run">{unread.map(spine)}</div>}
          {/* biome-ignore lint/a11y/useSemanticElements: a run of buttons in a toolbar, not fields of a form */}
          {read.length > 0 && <div class="shelf-run shelf-done" role="group" aria-label="Read"><span class="shelf-word" aria-hidden="true">Read</span>{read.map(spine)}</div>}
        </div>
        <p class="shelf-line">{line ? <><b dir="auto">{line.title}</b><span class="num">{whereIn(line, marksIn(line).length)}</span></> : <span class="num">{shelfSum(books)}</span>}</p>
      </>}
      {!shelf.sure && <p class="shelf-note" role="status">Could not check where you are in every PDF. The ones without a page may have one.</p>}
      <div class="shelf-acts">
        {next && <Button class="shelf-go" title={next.title} onClick={() => onOpen(next.path)}><span>Continue {next.title}</span></Button>}
        {!all && books.length > SHELF_FIRST && <LinkButton size="sm" onClick={() => setAll(true)}>Show all {books.length}</LinkButton>}
      </div>
      {sum && marked && <LinkButton class="shelf-marks" tone="muted" expanded={marked.open} onClick={marked.toggle}>{sum}</LinkButton>}
    </section>
  );
}
