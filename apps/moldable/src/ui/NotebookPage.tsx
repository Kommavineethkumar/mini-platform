import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, MenuItem, MenuSep, TextArea, useListMotion } from "@mini/kit";
import { backlinks, fromMarkdown, toMarkdown, type Page, type SnippetKind } from "../core/notebook";
import type { Services, SurfaceProps } from "../services";
import type { TeamBook } from "../teamBook";
import { ConfirmDialog } from "./ConfirmDialog";
import { MadeViews } from "./MadeViews";
import { MenuButton } from "./MenuButton";
import type { PageEdits } from "./pageEdits";
import { PeopleHere } from "./PeopleHere";
import { SnippetView } from "./SnippetView";
import { useSnippetRuns } from "./snippetRuns";
import { useExamples } from "./useExamples";

interface Props {
  page: Page;
  /** The pages its [[links]] and "Linked from" are among. */
  pages: Page[];
  services: Services;
  inspect: SurfaceProps["inspect"];
  /** Null where the page may only be read. */
  edits: PageEdits | null;
  onOpenTitle(title: string): void;
  onOpenPage(id: string): void;
  /** A page of the person's own. */
  own?: {
    /** Text typed in Import markdown, kept by the notebook so that opening another page does not drop it. */
    markdown: string;
    onMarkdown(text: string): void;
    onImport(page: Page): void;
    onDelete(): void;
    /** Only in a team, for a person who may add to it. */
    onShare?(): void;
  };
  /** A page the team shares. */
  shared?: {
    book: TeamBook;
    team: string;
    /** Copy it among the person's own pages. */
    onKeep(): void;
  };
}

const ADD: [SnippetKind, string][] = [["text", "Text"], ["script", "Script"], ["example", "Example"]];

export function NotebookPage({ page, pages, services, inspect, edits, onOpenTitle, onOpenPage, own, shared }: Props) {
  const { copy } = services;
  const book = shared?.book;
  // What teammates wrote runs in a workbench of its own, so it never meets the person's Play, examples or views.
  const session = useMemo(() => (shared && services.team ? services.team.session() : services.session), [services, page.id]);
  const examples = useExamples(session);
  const { runs, run, runPage } = useSnippetRuns(session);
  const [dialog, setDialog] = useState<"delete" | "import">();
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const list = useRef<HTMLDivElement>(null);
  // The snippet the keyboard goes to once it is drawn: one just added (its menu button is up in the toolbar), or the one the
  // person's own words went to when a teammate changed the same words.
  const landing = useRef<{ id: string; caret?: number } | null>(null);
  const part = (id: string) => [...(list.current?.querySelectorAll<HTMLElement>(".sf-snip") ?? [])].find((x) => x.dataset.part === id);
  useLayoutEffect(() => {
    const to = landing.current, field = to && part(to.id)?.querySelector<HTMLTextAreaElement>("textarea");
    if (!to || !field) return;
    landing.current = null;
    field.focus();
    if (to.caret !== undefined) field.setSelectionRange(to.caret, to.caret);
  });
  useLayoutEffect(() => {
    if (!book) return;
    book.at(page.id);
    const off = book.onMoved((from, to) => {
      const at = document.activeElement;
      if (at instanceof HTMLTextAreaElement && part(from)?.contains(at)) landing.current = { id: to, caret: at.selectionStart };
    });
    return () => { off(); book.at(null); };
  }, [book, page.id]);
  // A snippet that is added, moved up or down, or deleted goes there; the others make room.
  useListMotion(list, page.snippets.map((s) => s.id), { selector: ":scope > .sf-snip" });
  const linked = useMemo(() => backlinks(pages, page.title), [pages, page.title]);

  const remove = (i: number) => {
    edits?.remove(page.snippets[i].id);
    requestAnimationFrame(() => {
      const near = list.current?.querySelectorAll<HTMLElement>(".sf-snip")[Math.min(i, page.snippets.length - 2)];
      (near ?? list.current?.closest(".sf-page")?.querySelector<HTMLElement>('.sf-toolbar button[aria-haspopup="menu"]'))?.focus();
    });
  };
  const exportMarkdown = async () => setNote((await copy(toMarkdown(page))) ? "Copied the page as markdown." : "Could not copy to the clipboard.");
  // A copy the person makes, as a notebook note in Notes; the page here stays as it is.
  const keepInNotes = async () => {
    if (!services.keepInNotes) return;
    try { setNote((await services.keepInNotes(toMarkdown(page))) ? "Kept a copy in Notes as a notebook note. Run it from there." : "Not kept in Notes."); }
    catch { setNote("Could not hand the page to Notes."); }
  };
  const removeForEveryone = () => {
    setDialog(undefined);
    setProblem("");
    book?.removePage(page.id).catch((e: Error) => setProblem(e.message));
  };
  const refused = problem || book?.problem(page.id);
  const title = page.title || "Untitled";

  return (
    <article class="sf-page" aria-label={title}>
      <div class="sf-toolbar">
        <div class="sf-grow">{edits ? <Field label="Page title" value={page.title} onInput={edits.title} /> : <h2 class="sf-page-title">{title}</h2>}</div>
        {book && <PeopleHere people={book.people(page.id)} />}
        <Button icon="play" onClick={() => void runPage(page.snippets)}>Run page</Button>
        {edits && (
          <MenuButton icon="plus" label="Add snippet">
            {(close) => ADD.map(([kind, label]) => (
              <MenuItem onClick={() => { close(); landing.current = { id: edits.add(kind) }; }}>{label}</MenuItem>
            ))}
          </MenuButton>
        )}
        <MenuButton icon="more" label="More" iconOnly>
          {(close) => (
            <>
              {own?.onShare && <MenuItem icon="users" onClick={() => { close(); own.onShare?.(); }}>Share a copy…</MenuItem>}
              {shared && <MenuItem icon="usercopy" onClick={() => { close(); shared.onKeep(); }}>Keep my own copy</MenuItem>}
              <MenuItem icon="copy" onClick={() => { close(); void exportMarkdown(); }}>Copy as markdown</MenuItem>
              {services.keepInNotes && <MenuItem icon="note" onClick={() => { close(); void keepInNotes(); }}>Keep in Notes</MenuItem>}
              {own && <MenuItem icon="upload" onClick={() => { close(); setDialog("import"); }}>Import markdown…</MenuItem>}
              {edits && <MenuSep />}
              {edits && <MenuItem icon="trash" danger onClick={() => { close(); setDialog("delete"); }}>{shared ? "Remove for everyone…" : "Delete page"}</MenuItem>}
            </>
          )}
        </MenuButton>
      </div>
      {shared && (
        <p class="sf-muted sf-page-about">
          {edits ? `Everyone in ${shared.team} sees what you change here.` : `${shared.team} shares this page. You can read and run it, but not change it.`} Scripts run only when you press Run, and results stay on this device.
        </p>
      )}
      <p role="status" class="sf-muted sf-page-note">{note}</p>
      {book && <p role="status" class="sf-muted sf-page-note">{book.waiting(page.id) ? "No connection. Your changes wait on this device and go to the others when you are back online." : book.notes.get(page.id)}</p>}
      {refused && <div class="sf-page-about"><ErrorNote error={refused} /></div>}
      {shared && <MadeViews from={session} mine={services.session} />}
      <div ref={list} class="sf-snips">
        {page.snippets.map((s, i) => (
          <SnippetView key={s.id} snippet={s} index={i} count={page.snippets.length} run={runs[s.id]} examples={examples.filter((e) => e.origin === s.id)}
            onChange={edits ? (source) => edits.write(s.id, source) : undefined} onRun={() => void run(s)} onInspect={(v) => inspect(v)}
            onMove={edits ? (by) => edits.move(s.id, by) : undefined} onDelete={edits ? () => remove(i) : undefined} onOpenTitle={onOpenTitle}
            shared={book && {
              start: landing.current?.id === s.id, writer: book.writer(page.id, s.id), note: book.notes.get(s.id), problem: book.problem(page.id, s.id),
              onWriting: (on) => book.at(page.id, on ? s.id : undefined),
            }} />
        ))}
        {shared && !page.snippets.length && <p class="sf-muted">{edits ? "This page is empty. Add a snippet to start." : "This page is empty."}</p>}
      </div>
      {linked.length > 0 && (
        <nav class="sf-back" aria-label="Linked from">
          <h4>Linked from</h4>
          {linked.map((b) => <Button size="sm" kind="ghost" onClick={() => onOpenPage(b.id)}>{b.title || "Untitled"}</Button>)}
        </nav>
      )}
      {dialog === "delete" && own && <ConfirmDialog title="Delete this page?" message={`"${title}" and its snippets will be removed.`} confirm="Delete page" onConfirm={own.onDelete} onCancel={() => setDialog(undefined)} />}
      {dialog === "delete" && shared && (
        <ConfirmDialog title="Remove this page for everyone?" message={`“${title}” will be gone for everyone in ${shared.team}. Anyone who has it open can keep a copy.`}
          confirm="Remove for everyone" onConfirm={removeForEveryone} onCancel={() => setDialog(undefined)} />
      )}
      {dialog === "import" && own && (
        <Dialog title="Import markdown" onClose={() => setDialog(undefined)}
          footer={<><Button onClick={() => setDialog(undefined)}>Cancel</Button><Button kind="primary" disabled={!own.markdown.trim()} onClick={() => { own.onImport(fromMarkdown(own.markdown)); setDialog(undefined); own.onMarkdown(""); }}>Import as new page</Button></>}>
          <TextArea label="Markdown" rows={10} mono value={own.markdown} onInput={own.onMarkdown} />
        </Dialog>
      )}
    </article>
  );
}
