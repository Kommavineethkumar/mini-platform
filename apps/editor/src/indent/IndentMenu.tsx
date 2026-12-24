// The menu behind "Spaces: 4": what new lines are indented with, and, when the lines already there are written another way,
// one row that turns the whole file, as one Undo step.
import { useMemo, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { MenuItem, MenuSep, Popover } from "@mini/kit/src/components";
import type { Lang } from "../paths";
import { convertIndent } from "./convert";
import { detectIndent, type Indent, indentWords, sameIndent, TAB_WIDTH } from "./detect";
import { convertFile } from "./indentField";
import type { IndentNow } from "./keep";

export interface IndentMenuProps { x: number; y: number; now: IndentNow; lang: Lang; view: () => EditorView | null; onChoose: (indent: Indent) => void; onClose: () => void }

const CHOICES: readonly Indent[] = [{ tabs: false, size: 2 }, { tabs: false, size: 4 }, { tabs: false, size: 8 }, { tabs: true, size: TAB_WIDTH }];
const same = (a: Indent, b: Indent): boolean => (a.tabs && b.tabs) || sameIndent(a, b);
const count = (n: number): string => (n === 1 ? "1 line" : `${n.toLocaleString("en-US")} lines`);

export function IndentMenu({ x, y, now, lang, view, onChoose, onClose }: IndentMenuProps) {
  const [indent, setIndent] = useState(now.indent);
  // How the lines there are written, which the choice for new lines does not change.
  const written = useMemo(() => { const v = view(); return v ? detectIndent(v.state.doc.toString(), lang) : null; }, []);
  const lines = useMemo(() => { const v = view(); return v && written && !same(written, indent) ? convertIndent(v.state.doc.toString(), written, indent).length : 0; }, [indent]);
  const choices = CHOICES.some((c) => same(c, indent)) ? CHOICES : [indent, ...CHOICES];
  const choose = (c: Indent) => {
    const next = c.tabs && now.indent.tabs ? now.indent : c;
    setIndent(next);
    onChoose(next);
    // Kept open while there is a next step to see: the lines already written.
    if (!written || same(written, next)) onClose();
  };
  const turn = () => {
    const v = view();
    if (v && written) { const n = convertFile(v, written, indent); mini.ui.toast(`Changed ${count(n)} to ${indentWords(indent)}`); }
    onClose();
  };
  return (
    <Popover x={x} y={y - 6} up width={272} label="Indent new lines with" onClose={onClose}>
      {/* Above the choices: the menu stands on the bar, so the rows under a pointer stay where they are when this one comes. */}
      {lines > 0 && <><MenuItem icon="wand" sub={count(lines)} onClick={turn}>{`Change the file to ${indentWords(indent)}`}</MenuItem><MenuSep /></>}
      <p class="menu-says" aria-hidden="true">Indent new lines with</p>
      {choices.map((c) => <MenuItem key={`${c.tabs}${c.size}`} check={same(c, indent)} onClick={() => choose(c)}>{c.tabs ? "Tabs" : c.size === 1 ? "1 space" : `${c.size} spaces`}</MenuItem>)}
    </Popover>
  );
}
