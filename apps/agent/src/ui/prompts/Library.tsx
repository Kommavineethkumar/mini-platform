// The prompt library: every prompt the person kept, and the ones that come with Mini, as cards to use in one press. Folders on the
// left, a search on top, and the editor in place of the cards. docs/design/agent-prompts.md
import { agoInline, Button, Dialog, EmptyPanel, Icon, IconButton, LinkButton, MenuItem, MenuSep, Popover, SearchField, useListMotion, useRovingGrid } from "@mini/kit";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { byUse, findPrompts, foldersOf, PROMPT_LIMITS, type LibraryPrompt } from "../../core/promptLibrary";
import { toast, toastError } from "../common";
import type { Controller, UiState } from "../controller";
import { copyText } from "../copy";
import { downloadText } from "../export";
import { TeamDoor } from "../team/door";
import { PromptEditor, type EditorHandle } from "./Editor";
import { CardButton, PromptTile, PromptWords } from "./parts";
import "./prompts.css";

/** What the list on the left narrows the cards to. */
type Place = { kind: "all" | "fav" | "ready" } | { kind: "folder"; name: string };
const samePlace = (a: Place, b: Place) => a.kind === b.kind && (a.kind !== "folder" || a.name === (b as { name: string }).name);
const MENU_WIDTH = 220;
/** Cards of Mini's own shown under the person's until all are asked for. */
const READY_FIRST = 6;
const ACCEPT = ".json,.md,.markdown,.txt,application/json,text/markdown,text/plain";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PromptLibrary({ c, s }: { c: Controller; s: UiState }) {
  const lib = s.promptLibrary, edit = lib?.edit;
  const door = useContext(TeamDoor);
  const own = useMemo(() => byUse(c.prompts.own()), [s.templates, s.promptMarks]);
  const ready = useMemo(() => c.prompts.ready(), [s.promptMarks]);
  const [place, setPlace] = useState<Place>({ kind: "all" });
  const [query, setQuery] = useState("");
  const [allReady, setAllReady] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; id?: string } | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean; undo?: () => Promise<void> }>();
  const [busy, setBusy] = useState(false);
  const [drop, setDrop] = useState(false);
  const [dirty, setDirty] = useState(false);
  const editor = useRef<EditorHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLDivElement>(null);
  /** The card to go back to after its editor. */
  const back = useRef<string>();

  const folders = useMemo(() => foldersOf(own), [own]);
  const favourites = useMemo(() => [...own, ...ready].filter((p) => p.fav), [own, ready]);
  // A folder that emptied, or the last favourite taken away, leaves nothing to stand on.
  const stands = place.kind === "folder" ? folders.some((f) => f.name.toLowerCase() === place.name.toLowerCase()) : place.kind !== "fav" || favourites.length > 0;
  const at: Place = stands ? place : { kind: "all" }, folder = at.kind === "folder" ? at.name : "";
  const inPlace = (p: LibraryPrompt) => at.kind === "all" || (at.kind === "fav" ? p.fav : at.kind === "ready" ? !!p.ready : !p.ready && p.folder.toLowerCase() === folder.toLowerCase());
  const q = query.trim();
  const mine = findPrompts(own.filter(inPlace), q);
  const minis = at.kind === "folder" ? [] : findPrompts(ready.filter(inPlace), q);
  const fold = at.kind === "all" && !q && own.length > 0 && !allReady && minis.length > READY_FIRST;
  const shownReady = fold ? minis.slice(0, READY_FIRST) : minis;
  const cards = [...mine, ...shownReady];
  const grid = useRovingGrid<HTMLDivElement>(cards.length);
  useListMotion(grid.props.ref, cards.map((p) => p.id), { view: `${at.kind}:${folder}:${q}`, selector: "[data-flip-key]" });

  useEffect(() => {
    if (edit || !back.current) return;
    const id = back.current;
    back.current = undefined;
    requestAnimationFrame(() => main.current?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(id)}"] [data-grid-focus]`)?.focus());
  }, [!!edit]);
  // A press that took its own button away leaves the keyboard in the list, not on the page behind.
  const toList = () => requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    (main.current?.querySelector<HTMLElement>(".pl-note button") ?? main.current?.querySelector<HTMLElement>("input"))?.focus();
  });

  /** News of what was done goes once the person looks elsewhere. One that can still be undone stays. */
  const look = (to: Place) => { setPlace(to); setAllReady(false); setNote((n) => (n?.undo ? n : undefined)); };

  const act = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await work(); } catch (e) { setNote({ text: said(e), bad: true }); } finally { setBusy(false); toList(); }
  };
  const startEdit = (p: LibraryPrompt) => { back.current = p.id; setNote(undefined); c.prompts.edit(p.id); };
  const startNew = () => { back.current = undefined; setNote(undefined); c.prompts.startNew(folder ? { folder } : {}); };
  const remove = (p: LibraryPrompt) => act(async () => { const undo = await c.prompts.remove([p.id]); setNote({ text: `Deleted “${p.title}”.`, undo }); });
  const copy = (p: LibraryPrompt) => act(async () => { back.current = undefined; const id = await c.prompts.copy(p.id); setNote({ text: p.ready ? `“${p.title}” is in your prompts now.` : `Copied “${p.title}”.`, undo: async () => { await c.prompts.remove([id]); } }); });
  const bring = (files: readonly File[]) => {
    if (!files.length) return;
    void act(async () => {
      const r = await c.prompts.bring(files);
      const known = r.known ? ` ${r.known === 1 ? "1 is" : `${r.known} are`} here already.` : "";
      setPlace({ kind: "all" });
      setQuery("");
      setNote(r.added ? { text: `Added ${plural(r.added, "prompt")}.${known}`, undo: r.undo } : { text: `Nothing new to add.${known}` });
    });
  };
  const save = (id?: string) => {
    const p = id ? c.prompts.find(id) : undefined, name = p ? `${p.name}.json` : "mini-prompts.json";
    if (downloadText(name, c.prompts.file(id), "application/json")) setNote({ text: `Saved ${p ? `“${p.title}”` : plural(own.length, "prompt")} as ${name}.` });
    else setNote({ text: "The file could not be saved here.", bad: true });
  };
  const undo = () => { const back = note?.undo; if (back) void act(async () => { await back(); setNote({ text: "Put back." }); }); };

  const openMenu = (e: MouseEvent, id?: string) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: r.right - MENU_WIDTH, y: r.bottom + 4, ...(id ? { id } : {}) });
  };
  const pickMenu = (go: () => void) => () => { setMenu(null); go(); };
  const forMenu = menu?.id ? c.prompts.find(menu.id) : undefined;

  const card = (p: LibraryPrompt, i: number) => (
    <article key={p.id} class="pl-card" data-grid-cell data-flip-key={p.id} aria-label={p.title}>
      <header>
        <PromptTile p={p} />
        <button type="button" class="pl-use" data-grid-focus tabIndex={grid.tabIndex(i)} aria-describedby={`pl-w-${i}`}
          onClick={() => c.prompts.use(p)}
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            if ((e.key === "Delete" || e.key === "Backspace") && !p.ready) { e.preventDefault(); void remove(p); }
            else if (e.key === "e") { e.preventDefault(); startEdit(p); }
          }}>{p.title}</button>
        <span class="pl-acts">
          <CardButton icon="star" label={p.fav ? `Take ${p.title} out of favourites` : `Add ${p.title} to favourites`} title={p.fav ? "Take out of favourites" : "Add to favourites"} pressed={p.fav} tabIndex={grid.tabIndex(i)} onClick={() => void act(() => c.prompts.favourite(p.id, !p.fav))} />
          <CardButton icon="more" label={`More for ${p.title}`} title="More" menu expanded={menu?.id === p.id} tabIndex={grid.tabIndex(i)} onClick={(e) => openMenu(e, p.id)} />
        </span>
      </header>
      <p id={`pl-w-${i}`} class="pl-snip"><PromptWords words={p.words} blanks={p.blanks} /></p>
      <footer>
        {p.folder && at.kind !== "folder" && <span>{p.folder}</span>}
        {p.blanks.length > 0 && <span>{plural(p.blanks.length, "blank")}</span>}
        {p.usedAt > 0 && <span>Used {agoInline(p.usedAt)}</span>}
      </footer>
    </article>
  );
  const rail = (to: Place, icon: string, label: string, count: number) => (
    <button key={`${to.kind}:${label}`} type="button" class="pl-place" aria-current={samePlace(to, at) ? "true" : undefined} onClick={() => look(to)}>
      <Icon name={icon} size={15} /><span class="t">{label}</span><span class="num">{count}</span>
    </button>
  );

  const leave = () => { if (c.state.promptLibrary?.edit) { setDirty(false); c.prompts.cancelEdit(); } else c.prompts.close(); };
  if (edit) {
    return (
      <Dialog key="library" class="pl-dialog" width={920} title={edit.isNew ? "New prompt" : "Edit prompt"} label={edit.isNew ? "New prompt" : "Edit prompt"} typed={dirty ? "changed" : false} first=".pl-edit input" onClose={leave}
        footer={<>
          {!edit.isNew && edit.id && <Button kind="ghost" icon="trash" onClick={() => { const p = c.prompts.find(edit.id!); leave(); if (p) void c.prompts.remove([p.id]).then((undoIt) => { if (c.state.promptLibrary) setNote({ text: `Deleted “${p.title}”.`, undo: undoIt }); else c.offerUndo(`Deleted “${p.title}”`, undoIt); }, (e) => toastError(c, said(e))); }}>Delete</Button>}
          <span style={{ flex: 1 }} />
          <Button onClick={leave}>Cancel</Button>
          <Button kind="primary" onClick={() => editor.current?.save()}>{edit.isNew ? "Save prompt" : "Save changes"}</Button>
        </>}>
        <PromptEditor key={edit.id ?? "new"} c={c} edit={edit} folders={folders.map((f) => f.name)} handle={editor} onDirty={setDirty}
          onSaved={(id, title) => {
            const only = c.state.promptLibrary?.only;
            back.current = id;
            setDirty(false);
            c.prompts.cancelEdit();
            if (only) toast(c, `Saved “${title}”. Type / in an empty message box to use it`);
            else setNote({ text: `Saved “${title}”. Type / in an empty message box to use it.` });
          }} />
      </Dialog>
    );
  }
  const nothing = !cards.length;
  return (
    <>
      <Dialog key="library" class="pl-dialog" width={920} title="Prompts" sub="Keep what you ask often. Leave blanks, and fill them in each time." label="Prompts" typed={false} first=".pl-top input" onClose={leave}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: files dropped anywhere here come in; the menu has Import for the keyboard */}
        <div class="pl" data-own-drop="" data-drop={drop ? "" : undefined}
          onDragOver={(e) => { if (!e.dataTransfer?.types.includes("Files")) return; e.preventDefault(); setDrop(true); }}
          onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setDrop(false); }}
          onDrop={(e) => { setDrop(false); if (!e.dataTransfer?.files.length) return; e.preventDefault(); bring(Array.from(e.dataTransfer.files)); }}>
          <nav class="pl-rail" aria-label="Folders">
            {rail({ kind: "all" }, "layers", "All", own.length + ready.length)}
            {favourites.length > 0 && rail({ kind: "fav" }, "star", "Favourites", favourites.length)}
            {folders.map((f) => rail({ kind: "folder", name: f.name }, "folder", f.name, f.count))}
            {rail({ kind: "ready" }, "wand", "From Mini", ready.length)}
            {door && <button type="button" class="pl-place pl-team" onClick={() => { c.prompts.close(); door.prompts(); }}><Icon name="users" size={15} /><span class="t">Team prompts</span><Icon name="right" size={12} /></button>}
          </nav>
          <div ref={main} class="pl-main">
            <div class="pl-top">
              <div style={{ flex: 1, minWidth: 0 }}><SearchField label="Search prompts" placeholder="Search by name or words" value={query} onInput={(v) => { setQuery(v); look(place); }} onEnter={() => { const first = cards[0]; if (first && q) c.prompts.use(first); }} /></div>
              <Button kind="primary" icon="plus" onClick={startNew}>New prompt</Button>
              <IconButton icon="more" label="More" title="Import or export" haspopup="menu" expanded={!!menu && !menu.id} onClick={(e) => openMenu(e)} />
              <input ref={picker} type="file" accept={ACCEPT} multiple hidden aria-hidden="true" tabIndex={-1} data-prompts-picker onChange={(e) => { const files = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ""; bring(files); }} />
            </div>
            <div class="pl-says" role="status">{note && <div class="pl-note" data-bad={note.bad ? "" : undefined}>
              <Icon name={note.bad ? "warn" : "check"} size={14} /><span>{note.text}</span>
              {note.undo && <LinkButton size="sm" disabled={busy} onClick={undo}>Undo</LinkButton>}
              <IconButton icon="x" size={12} label="Dismiss" onClick={() => { setNote(undefined); toList(); }} />
            </div>}</div>
            {!own.length && at.kind === "all" && !q && (
              <div class="pl-first">
                <div><strong>None of your own yet</strong><p>Write one, or press ⋯ under a message you sent and choose Save as a prompt. Here are some to start from.</p></div>
                <Button size="sm" icon="download" onClick={() => picker.current?.click()}>Import a file…</Button>
              </div>
            )}
            {nothing ? <EmptyPanel size="compact" icon="search" announce title={q ? `No prompt matches “${q}”` : "Nothing here yet"} body={q ? "Try another word, or look in all prompts." : undefined}
              {...(q ? { action: { label: "Clear search", onClick: () => { setQuery(""); setPlace({ kind: "all" }); main.current?.querySelector("input")?.focus(); } } } : {})} />
              : <div {...grid.props} class="pl-cards">
                {mine.length > 0 && <section aria-label="Your prompts">
                  {(at.kind === "all" || at.kind === "fav") && shownReady.length > 0 && <h3>Yours</h3>}
                  <div class="pl-grid">{mine.map(card)}</div>
                </section>}
                {shownReady.length > 0 && <section aria-label="Prompts from Mini">
                  {at.kind !== "ready" && (mine.length > 0 || own.length > 0) && <h3>From Mini</h3>}
                  <div class="pl-grid">{shownReady.map((p, i) => card(p, mine.length + i))}</div>
                </section>}
              </div>}
            {fold && <div class="pl-more"><Button size="sm" kind="ghost" onClick={() => setAllReady(true)}>Show {minis.length - READY_FIRST} more from Mini</Button></div>}
          </div>
          {drop && <div class="pl-drop" aria-hidden="true"><Icon name="download" size={20} />Drop a file of prompts to add them</div>}
        </div>
      </Dialog>
      {menu && !menu.id && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="More" onClose={() => setMenu(null)}>
        <MenuItem icon="download" sub="JSON, or a text file with one prompt" disabled={busy || own.length >= PROMPT_LIMITS.count} onClick={pickMenu(() => picker.current?.click())}>Import prompts…</MenuItem>
        <MenuItem icon="upload" sub="All of your own, as one file" disabled={!own.length} onClick={pickMenu(() => save())}>Export prompts</MenuItem>
      </Popover>}
      {menu && forMenu && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for ${forMenu.title}`} onClose={() => setMenu(null)}>
        {forMenu.ready ? <MenuItem icon="edit" sub="Mini's stays as it is" onClick={pickMenu(() => startEdit(forMenu))}>Change a copy…</MenuItem>
          : <MenuItem icon="edit" onClick={pickMenu(() => startEdit(forMenu))}>Edit…</MenuItem>}
        <MenuItem icon="layers" onClick={pickMenu(() => void copy(forMenu))}>{forMenu.ready ? "Add to your prompts" : "Make a copy"}</MenuItem>
        <MenuItem icon="copy" onClick={pickMenu(() => void copyText(forMenu.words, () => true).then((ok) => (ok ? setNote({ text: "Copied its words." }) : setNote({ text: "The clipboard is not available here.", bad: true }))))}>Copy its words</MenuItem>
        {door?.scope.capabilities.canWrite && <MenuItem icon="share" onClick={pickMenu(() => { c.prompts.close(); door.prompts(forMenu.words); })}>{`Share with ${door.team}…`}</MenuItem>}
        <MenuItem icon="upload" onClick={pickMenu(() => save(forMenu.id))}>Save as a file</MenuItem>
        {!forMenu.ready && <><MenuSep /><MenuItem icon="trash" danger onClick={pickMenu(() => void remove(forMenu))}>Delete</MenuItem></>}
      </Popover>}
    </>
  );
}
