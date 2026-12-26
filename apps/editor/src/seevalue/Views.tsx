// What a person sees of "See a value when it runs" besides the notes in the text: the count in the status bar with its list, the menu of
// a right-click, and the last values of one line. Everything a program printed is drawn as text.
import { useEffect, useRef, useState } from "preact/hooks";
import { formatShortcut, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { copyText } from "@mini/kit/src/copyText";
import type { EditorView } from "@codemirror/view";
import type { InProject, SeeValueDesk } from "./desk";
import { SEE_KEY } from "./key";
import { by, linesWord, times } from "./words";
import "./seevalue.css";

/** Rows of a list before "Show more". */
const ROWS = 7;
const wide = (n: number) => Math.min(n, window.innerWidth - 16);

export function SeeValueViews({ desk, view }: { desk: SeeValueDesk; view: { current: EditorView | null } }) {
  const [s, setS] = useState(desk.state), [list, setList] = useState<{ x: number; y: number } | null>(null), bar = useRef<HTMLButtonElement>(null);
  useEffect(() => { setS(desk.state()); return desk.subscribe(() => setS(desk.state())); }, [desk]);
  const n = s.rows.length, any = n + s.others > 0, seen = s.rows.filter((r) => r.note.value !== null).length;
  useEffect(() => { if (!any) setList(null); }, [any]);
  const words = n ? (seen ? `${seen === 1 ? "1 value" : `${seen} values`} shown` : `${linesWord(n)} to show a value`) : "Values shown in other files";
  const card = s.card && s.rows.find((r) => r.id === s.card?.id);
  return <>
    {any && <button ref={bar} type="button" class="sb ed-values" aria-haspopup="menu" aria-expanded={!!list} title="The lines that show a value, and the way to take them out" onClick={() => { const r = bar.current?.getBoundingClientRect(); if (r) setList({ x: r.left, y: r.top - 6 }); }}><Icon name="eye" size={12} />{words}</button>}
    {list && any && <List desk={desk} at={list} onClose={() => setList(null)} />}
    {s.menu && <Popover x={s.menu.x} y={s.menu.y} width={wide(320)} label="This line" onClose={desk.close}>
      {s.menu.id ? <MenuItem icon="eyeoff" shortcut={formatShortcut(SEE_KEY)} onClick={act(desk, () => desk.takeOut(s.menu?.id ?? ""))}>Take this line out</MenuItem>
        : <MenuItem icon="eye" shortcut={formatShortcut(SEE_KEY)} onClick={act(desk, desk.toggle)}>Show this value when it runs</MenuItem>}
      {any && <MenuItem icon="trash" onClick={act(desk, () => void desk.takeOutAll())}>Take them all out of the project</MenuItem>}
      <MenuSep />
      {s.menu.picked && <MenuItem icon="copy" shortcut={formatShortcut("Mod+C")} onClick={act(desk, () => { const v = view.current; if (v) void copyText(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to)).then(() => v.focus()); })}>Copy</MenuItem>}
      <MenuItem icon="text" shortcut={formatShortcut("Mod+V")} onClick={act(desk, () => void paste(view.current))}>Paste</MenuItem>
    </Popover>}
    {s.card && card && <Popover x={s.card.x} y={s.card.y} width={wide(420)} label={`Values of ${card.name}`} onClose={desk.close}>
      <div class="ed-values-head mono" title={card.name}>{card.name}</div>
      <p class="ed-values-note">{card.note.place && card.note.run && card.note.value !== null ? `${capital(times(card.note.place.n))} in ${by(card.note.run)}${card.note.run.endedAt === null ? ", still running" : ""}.${card.note.place.n > (s.card.values?.length ?? 0) && (s.card.values?.length ?? 0) > 1 ? ` The last ${s.card.values?.length}, newest first:` : (s.card.values?.length ?? 0) > 1 ? " Newest first:" : ""}` : card.note.title}</p>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long list scrolls from the keyboard */}
      {card.note.value !== null && !!s.card.values?.length && <ol class="ed-values-list" tabIndex={0} aria-label="The last values, newest first">{s.card.values.map((v, i) => <li key={i} class="mono">{v || "(empty)"}</li>)}</ol>}
      <MenuSep />
      {card.note.value !== null && <MenuItem icon="copy" onClick={act(desk, () => void copyText(s.card?.values?.[0] ?? card.note.value ?? "").then((ok) => mini.ui.toast(ok ? "Copied the last value" : "The value could not be copied")))}>Copy the last value</MenuItem>}
      <MenuItem icon="eyeoff" onClick={act(desk, () => desk.takeOut(card.id))}>Take this line out</MenuItem>
    </Popover>}
  </>;
}
const act = (desk: SeeValueDesk, fn: () => void) => () => { desk.close(); fn(); };
const capital = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
/** The browser may keep the clipboard to itself: then the keys are the way. */
async function paste(v: EditorView | null): Promise<void> {
  if (!v) return;
  v.focus();
  try { const text = await navigator.clipboard.readText(); if (text) v.dispatch(v.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true }); }
  catch { mini.ui.toast(`Press ${formatShortcut("Mod+V")} to paste here`); }
}

function List({ desk, at, onClose }: { desk: SeeValueDesk; at: { x: number; y: number }; onClose(): void }) {
  const { rows } = desk.state(), [all, setAll] = useState(false), [project, setProject] = useState<InProject | "failed" | null>(null);
  useEffect(() => { let gone = false; void desk.inProject(() => gone).then((p) => { if (!gone) setProject(p ?? "failed"); }, () => { if (!gone) setProject("failed"); }); return () => { gone = true; }; }, [desk]);
  const shown = all || rows.length <= ROWS + 1 ? rows : rows.slice(0, ROWS), go = (fn: () => void) => () => { onClose(); fn(); };
  const elsewhere = project && project !== "failed" ? project.lines - rows.length : 0;
  return (
    <Popover x={at.x} y={at.y} up width={wide(400)} label="Lines that show a value" onClose={onClose}>
      {shown.map((r) => <MenuItem key={r.id} icon="eye" sub={`Line ${r.line.toLocaleString("en-US")}, ${r.note.value === null ? r.note.words : r.note.place?.n === 1 ? times(1) : r.note.words}`} onClick={go(() => desk.goTo(r))}>
        <span class="ed-values-row mono" title={r.note.title}>{r.name}{r.note.value === null ? "" : ` = ${r.note.value}`}</span></MenuItem>)}
      {shown.length < rows.length && <MenuItem icon="down" onClick={() => setAll(true)}>Show {rows.length - shown.length} more</MenuItem>}
      {rows.length > 0 && <MenuSep />}
      {rows.length > 0 && <MenuItem icon="eyeoff" sub={linesWord(rows.length)} onClick={go(desk.takeOutHere)}>Take them out of this file</MenuItem>}
      {(project === null || project === "failed" || elsewhere > 0) && <MenuItem icon="trash" sub={project === null ? "Looking through the project…" : project === "failed" ? undefined : `${linesWord(project.lines)} in ${project.files.length === 1 ? "1 file" : `${project.files.length} files`}`} onClick={go(() => void desk.takeOutAll())}>Take them all out of the project</MenuItem>}
    </Popover>
  );
}
