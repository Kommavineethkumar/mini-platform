import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, MenuItem, MenuSep, TextArea, useListMotion } from "@mini/kit";
import { backlinks, copyTitle, fromMarkdown, newPage, newSnippet, toMarkdown, type Page, type Snippet, type SnippetKind } from "../core/notebook";
import type { Services, SurfaceProps } from "../services";
import { ConfirmDialog } from "./ConfirmDialog";
import { MenuButton } from "./MenuButton";
import { SnippetView } from "./SnippetView";
import { useSnippetRuns } from "./snippetRuns";
import { useExamples } from "./useExamples";

interface Props {
  page: Page;
  pages: Page[];
  services: Services;
  inspect: SurfaceProps["inspect"];
  /** Text typed in Import markdown, kept by the notebook so that opening another page does not drop it. */
  markdown: string;
  onMarkdown(text: string): void;
  onChange(page: Page): void;
  onOpenTitle(title: string): void;
  onOpenPage(id: string): void;
  /** A page made from this one or from markdown: added to the notebook and opened. */
  onAdd(page: Page): void;
  onDelete(): void;
}

const ADD: [SnippetKind, string][] = [["text", "Text"], ["script", "Script"], ["example", "Example"]];

export function NotebookPage({ page, pages, services, inspect, markdown, onMarkdown, onChange, onOpenTitle, onOpenPage, onAdd, onDelete }: Props) {
  const { session, copy } = services;
  const examples = useExamples(session);
  const { runs, run, runPage } = useSnippetRuns(session);
  const [dialog, setDialog] = useState<"delete" | "import">();
  const [note, setNote] = useState("");
  // The snippet deleted last and where it stood, until it is put back or something else is said.
  const [gone, setGone] = useState<{ snippet: Snippet; at: number }>();
  const say = (text: string) => { setNote(text); setGone(undefined); };
  const list = useRef<HTMLDivElement>(null);
  // The keyboard goes to a snippet that was added, copied or put back: the button that did it is elsewhere on the page.
  const added = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = added.current, at = page.snippets.findIndex((s) => s.id === id);
    added.current = null;
    if (id && at >= 0) list.current?.querySelectorAll<HTMLElement>(".sf-snip")[at]?.querySelector<HTMLElement>("textarea")?.focus();
  }, [page.snippets]);
  // A snippet that is added, moved up or down, or deleted goes there; the others make room.
  useListMotion(list, page.snippets.map((s) => s.id), { selector: ":scope > .sf-snip" });
  const linked = useMemo(() => backlinks(pages, page.title), [pages, page.title]);

  const setSnippets = (snippets: Page["snippets"]) => onChange({ ...page, snippets });
  const edit = (id: string, source: string) => setSnippets(page.snippets.map((s) => (s.id === id ? { ...s, source } : s)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...page.snippets];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setSnippets(next);
  };
  const insert = (at: number, made: Snippet) => { added.current = made.id; setSnippets([...page.snippets.slice(0, at), made, ...page.snippets.slice(at)]); };
  const duplicate = (i: number) => { const s = page.snippets[i]; if (s) insert(i + 1, newSnippet(s.kind, s.source)); };
  const undoDelete = () => { if (gone) insert(Math.min(gone.at, page.snippets.length), gone.snippet); say("Put the snippet back."); };
  const duplicatePage = () => onAdd({ ...newPage(copyTitle(pages, page.title)), snippets: page.snippets.map((s) => newSnippet(s.kind, s.source)) });
  const remove = (i: number) => {
    const snippet = page.snippets[i];
    // An empty snippet has nothing to put back.
    if (snippet?.source.trim()) { setNote("Deleted the snippet."); setGone({ snippet, at: i }); } else say("");
    setSnippets(page.snippets.filter((_, j) => j !== i));
    requestAnimationFrame(() => {
      const near = list.current?.querySelectorAll<HTMLElement>(".sf-snip")[Math.min(i, page.snippets.length - 2)];
      (near ?? list.current?.closest(".sf-page")?.querySelector<HTMLElement>('.sf-toolbar button[aria-haspopup="menu"]'))?.focus();
    });
  };
  const exportMarkdown = async () => say((await copy(toMarkdown(page))) ? "Copied the page as markdown." : "Could not copy to the clipboard.");
  // A copy the person makes, as a notebook note in Notes; the page here stays as it is.
  const keepInNotes = async () => {
    if (!services.keepInNotes) return;
    try { say((await services.keepInNotes(toMarkdown(page))) ? "Kept a copy in Notes as a notebook note. Run it from there." : "Not kept in Notes."); }
    catch { say("Could not hand the page to Notes."); }
  };

  return (
    <article class="sf-page" aria-label={page.title || "Untitled"}>
      <div class="sf-toolbar">
        <div class="sf-grow"><Field label="Page title" value={page.title} onInput={(title) => onChange({ ...page, title })} /></div>
        <Button icon="play" onClick={() => void runPage(page.snippets)}>Run page</Button>
        <MenuButton icon="plus" label="Add snippet">
          {(close) => ADD.map(([kind, label]) => (
            <MenuItem onClick={() => { close(); insert(page.snippets.length, newSnippet(kind)); }}>{label}</MenuItem>
          ))}
        </MenuButton>
        <MenuButton icon="more" label="More" iconOnly>
          {(close) => (
            <>
              <MenuItem icon="pin" onClick={() => { close(); onChange({ ...page, pinned: !page.pinned }); }}>{page.pinned ? "Unpin page" : "Pin to the top"}</MenuItem>
              <MenuItem icon="layers" onClick={() => { close(); duplicatePage(); }}>Duplicate page</MenuItem>
              <MenuItem icon="copy" onClick={() => { close(); void exportMarkdown(); }}>Copy as markdown</MenuItem>
              {services.keepInNotes && <MenuItem icon="note" onClick={() => { close(); void keepInNotes(); }}>Keep in Notes</MenuItem>}
              <MenuItem icon="upload" onClick={() => { close(); setDialog("import"); }}>Import markdown…</MenuItem>
              <MenuSep />
              <MenuItem icon="trash" danger onClick={() => { close(); setDialog("delete"); }}>Delete page</MenuItem>
            </>
          )}
        </MenuButton>
      </div>
      <div class="sf-note"><p role="status" class="sf-muted">{note}</p>{gone && <Button size="sm" kind="ghost" onClick={undoDelete}>Undo</Button>}</div>
      <div ref={list} class="sf-snips">
        {page.snippets.map((s, i) => (
          <SnippetView key={s.id} snippet={s} index={i} count={page.snippets.length} run={runs[s.id]} examples={examples.filter((e) => e.origin === s.id)}
            onChange={(source) => edit(s.id, source)} onRun={() => void run(s)} session={services.session} onInspect={inspect}
            onMove={(by) => move(i, by)} onDuplicate={() => duplicate(i)} onDelete={() => remove(i)} onOpenTitle={onOpenTitle} />
        ))}
      </div>
      {linked.length > 0 && (
        <nav class="sf-back" aria-label="Linked from">
          <h4>Linked from</h4>
          {linked.map((b) => <Button size="sm" kind="ghost" onClick={() => onOpenPage(b.id)}>{b.title || "Untitled"}</Button>)}
        </nav>
      )}
      {dialog === "delete" && <ConfirmDialog title="Delete this page?" message={`"${page.title || "Untitled"}" and its snippets will be removed.`} confirm="Delete page" onConfirm={onDelete} onCancel={() => setDialog(undefined)} />}
      {dialog === "import" && (
        <Dialog title="Import markdown" onClose={() => setDialog(undefined)}
          footer={<><Button onClick={() => setDialog(undefined)}>Cancel</Button><Button kind="primary" disabled={!markdown.trim()} onClick={() => { onAdd(fromMarkdown(markdown)); setDialog(undefined); onMarkdown(""); }}>Import as new page</Button></>}>
          <TextArea label="Markdown" rows={10} mono value={markdown} onInput={onMarkdown} />
        </Dialog>
      )}
    </article>
  );
}
