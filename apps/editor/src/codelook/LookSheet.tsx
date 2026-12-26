// "How code looks": the themes to pick from, the size, the spacing and the font, over a few lines of code that show each choice at
// once. The Editor behind it wears it too.
import { Button, Dialog, Range, Segmented } from "@mini/kit";
import { type CodeLook, colours, FONTS, type FontId, isOwn, LINES, LOOK, type Part, SIZES, THEMES, type Theme, varsOf } from "./model";
import { type CodeLookDesk, isDark } from "./useCodeLook";
import "./codelook.css";

type Bit = string | [Part, string];
const SAMPLE: readonly Bit[][] = [
  [["note", "// What is left to pay"]],
  [["word", "export function "], ["name", "leftToPay"], ["sign", "("], "bill", ["sign", ": "], ["type", "Bill"], ["sign", ") {"]],
  [["word", "  const "], "paid ", ["sign", "= "], "bill", ["sign", "."], "parts", ["sign", "."], ["name", "reduce"], ["sign", "("], "sum", ["sign", ", "], ["value", "0"], ["sign", ");"]],
  [["word", "  if "], ["sign", "("], "paid ", ["sign", ">= "], "bill", ["sign", "."], "total", ["sign", ") "], ["word", "return "], ["text", '"Paid"'], ["sign", ";"]],
  [["word", "  return "], ["name", "money"], ["sign", "("], "bill", ["sign", "."], "total ", ["sign", "- "], "paid", ["sign", ");"]],
  [["sign", "}"]],
];
const Code = ({ lines = SAMPLE }: { lines?: readonly Bit[][] }) => <>{lines.map((bits, i) => <div key={i}>{bits.map((b, k) => (typeof b === "string" ? b : <span key={k} class={`code-${b[0]}`}>{b[1]}</span>))}</div>)}</>;

function Tile({ theme, on, dark, onPick }: { theme: Theme; on: boolean; dark: boolean; onPick: () => void }) {
  const p = dark ? theme.dark : theme.light;
  return <label class={`look-tile${on ? " on" : ""}`}>
    <input type="radio" name="code-theme" checked={on} onChange={onPick} aria-label={`${theme.name}: ${theme.says}`} />
    <span class="look-swatch code-sample" style={colours(p)} aria-hidden="true"><Code lines={[[["word", "const "], "a ", ["sign", "= "], ["value", "42"]], [["name", "say"], ["sign", "("], ["text", '"hi"'], ["sign", ")"]], [["note", "// done"]]]} /></span>
    <span class="look-name">{theme.name}</span><span class="look-says">{theme.says}</span>
  </label>;
}

export function LookSheet({ desk, onClose }: { desk: CodeLookDesk; onClose: () => void }) {
  const { look, change } = desk, dark = isDark(), set = (next: Partial<CodeLook>) => change(next);
  return <Dialog title="How code looks" width={620} onClose={onClose} footer={<>
    <Button disabled={!isOwn(look)} onClick={() => change(LOOK)}>Back to Mini's</Button><span class="grow" /><Button kind="primary" onClick={onClose}>Done</Button>
  </>}>
    <div class="look-sheet">
      <div class="look-preview code-sample" style={{ ...colours(null), ...varsOf(look, dark) }} role="img" aria-label="A few lines of code in this look"><Code /></div>
      <fieldset class="look-themes"><legend>Colours</legend>{THEMES.map((t) => <Tile key={t.id} theme={t} on={t.id === look.theme} dark={dark} onPick={() => set({ theme: t.id })} />)}</fieldset>
      <div class="look-rows">
        <div class="look-row"><span aria-hidden="true">Text size</span><Range ariaLabel="Text size" min={SIZES.min} max={SIZES.max} step={SIZES.step} value={look.size} format={(v) => `${v} px`} onInput={(size) => set({ size })} /></div>
        <div class="look-row"><span aria-hidden="true">Line spacing</span><Range ariaLabel="Line spacing" min={LINES.min} max={LINES.max} step={LINES.step} value={look.lines} format={(v) => v.toFixed(1)} onInput={(lines) => set({ lines })} /></div>
        <div class="look-row"><span>Font</span><Segmented<FontId> kind="choice" label="Font" value={look.font} onChange={(font) => set({ font })} items={FONTS.map((f) => ({ value: f.id, label: <span style={{ fontFamily: f.stack }}>{f.name}</span> }))} /></div>
      </div>
    </div>
  </Dialog>;
}
