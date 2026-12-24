import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, MenuItem, MenuSep, TextArea, useListMotion } from "@mini/kit";
import { backlinks, fromMarkdown, newSnippet, toMarkdown, type Page, type SnippetKind } from "../core/notebook";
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
  onImport(page: Page): void;
  onDelete(): void;
}

const ADD: [SnippetKind, string][] = [["text", "Text"], ["script", "Script"], ["example", "Example"]];

export function NotebookPage({ page, pages, services, inspect, markdown, onMarkdown, onChange, onOpenTitle, onOpenPage, onImport, onDelete }: Props) {
  const { session, copy } = services;
  const examples = useExamples(session);
  const { runs, run, runPage } = useSnippetRuns(session);
  const [dialog, setDialog] = useState<"delete" | "import">();
  const [note, setNote] = useState("");
  const list = useRef<HTMLDivElement>(null);
  // A snippet is added at the foot of the page, and the keyboard goes to it: its menu button is up in the toolbar.
  const added = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = added.current, last = page.snippets[page.snippets.length - 1];
    added.current = null;
    if (id && last?.id === id) [...(list.current?.querySelectorAll<HTMLElement>(".sf-snip") ?? [])].pop()?.querySelector<HTMLElement>("textarea")?.focus();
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
  const remove = (i: number) => {
    setSnippets(page.snippets.filter((_, j) => j !== i));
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

  return (
    <article class="sf-page" aria-label={page.title || "Untitled"}>
      <div class="sf-toolbar">
        <div class="sf-grow"><Field label="Page title" value={page.title} onInput={(title) => onChange({ ...page, title })} /></div>
        <Button icon="play" onClick={() => void runPage(page.snippets)}>Run page</Button>
        <MenuButton icon="plus" label="Add snippet">
          {(close) => ADD.map(([kind, label]) => (
            <MenuItem onClick={() => { close(); const made = newSnippet(kind); added.current = made.id; setSnippets([...page.snippets, made]); }}>{label}</MenuItem>
          ))}
        </MenuButton>
        <MenuButton icon="more" label="More" iconOnly>
          {(close) => (
            <>
              <MenuItem icon="copy" onClick={() => { close(); void exportMarkdown(); }}>Copy as markdown</MenuItem>
              {services.keepInNotes && <MenuItem icon="note" onClick={() => { close(); void keepInNotes(); }}>Keep in Notes</MenuItem>}
              <MenuItem icon="upload" onClick={() => { close(); setDialog("import"); }}>Import markdown…</MenuItem>
              <MenuSep />
              <MenuItem icon="trash" danger onClick={() => { close(); setDialog("delete"); }}>Delete page</MenuItem>
            </>
          )}
        </MenuButton>
      </div>
      <p role="status" class="sf-muted">{note}</p>
      <div ref={list} class="sf-snips">
        {page.snippets.map((s, i) => (
          <SnippetView key={s.id} snippet={s} index={i} count={page.snippets.length} run={runs[s.id]} examples={examples.filter((e) => e.origin === s.id)}
            onChange={(source) => edit(s.id, source)} onRun={() => void run(s)} onInspect={(v) => inspect(v)}
            onMove={(by) => move(i, by)} onDelete={() => remove(i)} onOpenTitle={onOpenTitle} />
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
          footer={<><Button onClick={() => setDialog(undefined)}>Cancel</Button><Button kind="primary" disabled={!markdown.trim()} onClick={() => { onImport(fromMarkdown(markdown)); setDialog(undefined); onMarkdown(""); }}>Import as new page</Button></>}>
          <TextArea label="Markdown" rows={10} mono value={markdown} onInput={onMarkdown} />
        </Dialog>
      )}
    </article>
  );
}
