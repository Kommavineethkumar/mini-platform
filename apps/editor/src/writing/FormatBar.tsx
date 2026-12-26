// The formatting bar over a Markdown file's text. It holds what goes for whole lines: the style of the line, lists, a link to a
// file and what can be put in. Inside a table it holds the table's rows and columns instead. Bold, italic and links for the
// words selected stay in the bar that comes up for a selection (TextMarkButtons.tsx).
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { formatShortcut, Icon, MenuItem, MenuSep, Popover, Toolbar, ToolbarButton, ToolbarGroup, ToolbarSeparator } from "@mini/kit";
import { useScrollEdges } from "@mini/kit/src/scrollEdge";
import { mini } from "@mini/sdk";
import type { Kind } from "./blocks";
import type { TableStep } from "./table";
import { AlignCenter, AlignLeft, AlignRight, Bullets, FileLink, Numbers, TableGlyph, Tasks } from "./glyphs";
import { TableSize } from "./TableSize";
import type { Looks, Tools } from "./useWriting";
import "./writing.css";

const STYLES: { kind: Kind | "code"; name: string; keys: string }[] = [
  { kind: "text", name: "Text", keys: "Shift+Alt+0" }, { kind: "h1", name: "Heading 1", keys: "Shift+Alt+1" }, { kind: "h2", name: "Heading 2", keys: "Shift+Alt+2" },
  { kind: "h3", name: "Heading 3", keys: "Shift+Alt+3" }, { kind: "h4", name: "Heading 4", keys: "Shift+Alt+4" }, { kind: "quote", name: "Quote", keys: "Shift+Alt+Q" }, { kind: "code", name: "Code block", keys: "Shift+Alt+K" },
];
const nameOf = (style: string): string => STYLES.find((s) => s.kind === style)?.name ?? (style.startsWith("h") ? `Heading ${style.slice(1)}` : style === "settings" ? "File settings" : "Text");
const LISTS: { list: "bullet" | "number" | "task"; name: string; keys: string; Glyph: () => JSX.Element }[] = [
  { list: "bullet", name: "List", keys: "Shift+Alt+8", Glyph: Bullets }, { list: "number", name: "Numbered list", keys: "Shift+Alt+7", Glyph: Numbers }, { list: "task", name: "Tasks", keys: "Shift+Alt+9", Glyph: Tasks },
];
const SIDES: { step: TableStep; side: string; name: string; Glyph: () => JSX.Element }[] = [
  { step: "alignLeft", side: "left", name: "Align the column left", Glyph: AlignLeft }, { step: "alignCenter", side: "center", name: "Align the column to the centre", Glyph: AlignCenter }, { step: "alignRight", side: "right", name: "Align the column right", Glyph: AlignRight },
];
const some = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

type Menu = { what: "style" | "table" | "row" | "column" | "insert" | "size"; x: number; y: number };

export function FormatBar({ tools, view, looks, barRef, onHide }: { tools: Tools; view: RefObject<EditorView>; looks: Looks; barRef: RefObject<HTMLDivElement>; onHide: () => void }) {
  const [look, setLook] = useState(looks.now), [menu, setMenu] = useState<Menu | null>(null), picker = useRef<HTMLInputElement>(null);
  useEffect(() => { const read = () => setLook(looks.now()); read(); return looks.subscribe(read); }, [looks]);
  const table = look?.table ?? null;
  useScrollEdges(barRef, `${!!table}${look?.contents === "old"}`, "x");

  /** Do it in the text, and the keyboard goes on there. */
  const run = (command: (v: EditorView) => unknown) => () => { setMenu(null); const v = view.current; if (!v) return; command(v); v.focus(); };
  const step = (s: TableStep) => run((v) => tools.tableStep(s)(v));
  const open = (what: Menu["what"]) => (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu?.what === what ? null : { what, x: Math.max(8, r.left), y: r.bottom + 4 }); };
  const contents = run((v) => {
    const did = tools.buildContents(v);
    if (did === "none") mini.ui.toast("There are no headings to list yet. Start a line with ## and a name.");
    else if (did === "same") mini.ui.toast("The table of contents is up to date");
    else if (did === "again") mini.ui.toast("Table of contents updated");
  });
  const drop = (what: Menu["what"], words: ComponentChildren, label: string, cls = "") => (
    <ToolbarButton size="sm" class={`md-drop ${cls}`} label={label} haspopup={what === "size" ? "dialog" : "menu"} expanded={menu?.what === what || what === "insert" && menu?.what === "size"} onClick={open(what)}>{words}<Icon name="down" size={10} /></ToolbarButton>
  );
  const row = (icon: string, words: string, s: TableStep, keys?: string) => <MenuItem icon={icon} shortcut={keys ? formatShortcut(keys) : undefined} onClick={step(s)}>{words}</MenuItem>;
  const style = look?.style ?? "text";

  return (
    <div class="md-bar" data-mini-region="formatting" data-mini-region-label="Formatting bar">
      <Toolbar label="Formatting" class="mini-scroll-fade" toolbarRef={barRef} onKeyDown={(e) => { if (e.key === "Escape" && !menu) { e.preventDefault(); view.current?.focus(); } }}>
        {table ? <>
          {drop("table", <><TableGlyph /><span class="md-word">Table</span></>, `Table, ${some(table.cols, "column", "columns")} and ${some(table.rows - 1, "row", "rows")}`, "md-table-drop")}
          <ToolbarSeparator />
          {drop("row", "Row", "Row")}
          {drop("column", "Column", "Column")}
          <ToolbarSeparator />
          <ToolbarGroup label="Column alignment">
            {SIDES.map(({ step: s, side, name, Glyph }) => <ToolbarButton key={s} size="sm" label={name} glyph={<Glyph />} pressed={table.align === side} onClick={step(table.align === side ? "alignNone" : s)} />)}
          </ToolbarGroup>
        </> : <>
          {drop("style", <span class="md-style">{nameOf(style)}</span>, `Style of the line: ${nameOf(style)}`, "md-style-drop")}
          <ToolbarSeparator />
          <ToolbarGroup label="Lists">
            {LISTS.map(({ list, name, keys, Glyph }) => <ToolbarButton key={list} size="sm" label={name} title={`${name} (${formatShortcut(keys)})`} glyph={<Glyph />} pressed={look?.list === list} onClick={run((v) => tools.makeKind(list)(v))} />)}
          </ToolbarGroup>
          <ToolbarSeparator />
          <ToolbarButton size="sm" label="Link to a file" title={`Link to a file (${formatShortcut("Shift+Alt+L")}), or type [[`} glyph={<FileLink />} onClick={run(tools.linkFile)} />
        </>}
        <ToolbarSeparator />
        {drop("insert", <><Icon name="plus" size={13} />Insert</>, "Insert")}
        {look?.contents === "old" && <ToolbarButton size="sm" class="md-old" label="Update contents" title="The headings changed since the table of contents was made" onClick={contents}><Icon name="refresh" size={12} /><span class="md-word">Update contents</span></ToolbarButton>}
      </Toolbar>
      <input ref={picker} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml" multiple hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
        const files = [...(e.currentTarget.files ?? [])], v = view.current;
        e.currentTarget.value = "";
        if (v && files.length) { v.focus(); void tools.addPictures(v, files, v.state.selection.main.head); }
      }} />
      {menu && menu.what !== "size" && (
        <Popover x={menu.x} y={menu.y} width={menu.what === "style" ? 230 : 250} label={menu.what === "style" ? "Style of the line" : menu.what === "insert" ? "Insert" : menu.what === "table" ? "Table" : menu.what === "row" ? "Row" : "Column"} onClose={() => setMenu(null)}>
          {menu.what === "style" && STYLES.map((s) => <MenuItem key={s.kind} check={style === s.kind} shortcut={formatShortcut(s.keys)} onClick={run((v) => (s.kind === "code" ? tools.toggleCode(v) : tools.makeKind(s.kind)(v)))}><span class={`md-as md-as-${s.kind}`}>{s.name}</span></MenuItem>)}
          {menu.what === "table" && table && <>
            {row("wand", "Tidy the columns", "tidy")}
            <MenuSep />
            <MenuItem icon="trash" danger onClick={step("remove")}>Remove the table</MenuItem>
          </>}
          {menu.what === "row" && table && <>
            {table.row > 0 && row("plus", "Add a row above", "rowAbove")}
            {row("plus", "Add a row below", "rowBelow")}
            {table.row > 1 && row("up", "Move up", "rowUp", "Alt+Up")}
            {table.row > 0 && table.row < table.rows - 1 && row("down", "Move down", "rowDown", "Alt+Down")}
            {table.row > 0 && <><MenuSep /><MenuItem icon="trash" danger onClick={step("rowRemove")}>Remove the row</MenuItem></>}
          </>}
          {menu.what === "column" && table && <>
            {row("plus", "Add a column before", "colBefore")}
            {row("plus", "Add a column after", "colAfter")}
            {table.col > 0 && row("left", "Move left", "colLeft")}
            {table.col < table.cols - 1 && row("right", "Move right", "colRight")}
            {table.cols > 1 && <><MenuSep /><MenuItem icon="trash" danger onClick={step("colRemove")}>Remove the column</MenuItem></>}
          </>}
          {menu.what === "insert" && <>
            <MenuItem icon="grid" onClick={() => setMenu({ ...menu, what: "size" })}>Table…</MenuItem>
            <MenuItem icon="image" sub="or paste one" onClick={() => { setMenu(null); picker.current?.click(); }}>Picture…</MenuItem>
            {table && <MenuItem icon="link" shortcut={formatShortcut("Shift+Alt+L")} onClick={run(tools.linkFile)}>Link to a file</MenuItem>}
            <MenuItem icon="list" onClick={contents}>{look && look.contents !== "none" ? "Update the table of contents" : "Table of contents"}</MenuItem>
            <MenuItem icon="minus" onClick={run((v) => tools.insertBlock(["---", "", ""], { line: 2, ch: 0 })(v))}>Dividing line</MenuItem>
            <MenuSep />
            <MenuItem icon="eyeoff" onClick={() => { setMenu(null); onHide(); view.current?.focus(); }}>Hide this bar</MenuItem>
          </>}
        </Popover>
      )}
      {menu?.what === "size" && (
        <Popover x={menu.x} y={menu.y} width={TableSize.width} role="dialog" label="Size of the table" onClose={() => setMenu(null)}>
          <TableSize onPick={(cols, rows) => run((v) => tools.insertTable(cols, rows)(v))()} />
        </Popover>
      )}
    </div>
  );
}
