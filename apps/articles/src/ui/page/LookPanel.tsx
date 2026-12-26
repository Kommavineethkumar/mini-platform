// "Look": how the article is set, in one small panel. Every press shows at once in the text beside it.
import { Button, Icon, IconButton, Popover, RadioGroup, Segmented } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";
import { isUsual, LARGEST, PAPERS, type Setting, SMALLEST, USUAL } from "./setting";

export const WIDTH = 316;
const PAPER: Record<Setting["paper"], string> = { mini: "Like Mini", light: "Light", sepia: "Sepia", dark: "Dark" };
/** As in styles.css, for the words beside the buttons. */
const PERCENT: Record<number, number> = { [-1]: 90, 0: 100, 1: 112, 2: 125, 3: 142 };

export function LookPanel({ x, y, now, narrow, onChange, onClose }: { x: number; y: number; now: Setting; /** The window is no wider than the text, so its width cannot be chosen. */ narrow: boolean; onChange: (to: Partial<Setting>) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const t = requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(t);
  }, []);
  return (
    <Popover x={x} y={y} width={WIDTH} role="dialog" label="Look" onClose={onClose}>
      <div class="look" ref={box}>
        <div class="look-row"><span class="look-name" aria-hidden="true">Typeface</span>
          <Segmented kind="choice" label="Typeface" value={now.face} onChange={(face) => onChange({ face })} items={[
            { value: "book", label: <span class="face-book">Book</span> }, { value: "plain", label: <span class="face-plain">Plain</span> }, { value: "clear", label: <span class="face-clear">Easy to read</span> }]} />
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would be a form's */}
        <div class="look-row" role="group" aria-label="Text size"><span class="look-name" aria-hidden="true">Size</span>
          <span class="look-size">
            <IconButton icon="minus" label="Smaller text" disabled={now.size <= SMALLEST} onClick={() => onChange({ size: now.size - 1 })} />
            <output class="look-n">{`${PERCENT[now.size] ?? 100}%`}</output>
            <IconButton icon="plus" label="Larger text" disabled={now.size >= LARGEST} onClick={() => onChange({ size: now.size + 1 })} />
          </span>
        </div>
        <div class="look-row"><span class="look-name" aria-hidden="true">Lines</span>
          <Segmented kind="choice" label="Room between lines" value={now.lines} onChange={(lines) => onChange({ lines })} items={[{ value: "close", label: "Close" }, { value: "usual", label: "Usual" }, { value: "open", label: "Open" }]} />
        </div>
        {!narrow && <div class="look-row"><span class="look-name" aria-hidden="true">Width</span>
          <Segmented kind="choice" label="Width of the text" value={now.width} onChange={(width) => onChange({ width })} items={[{ value: "narrow", label: "Narrow" }, { value: "usual", label: "Usual" }, { value: "wide", label: "Wide" }]} />
        </div>}
        <RadioGroup label="Colour of the page" class="look-papers">
          {PAPERS.map((p) => (
            // biome-ignore lint/a11y/useSemanticElements: a sample of paper in the kit's RadioGroup, which gives these buttons their keys
            <button key={p} type="button" role="radio" class="look-paper" data-of={p} aria-checked={p === now.paper} aria-label={PAPER[p]} onClick={() => onChange({ paper: p })}>
              <span class="look-sheet" aria-hidden="true">{p === now.paper ? <Icon name="check" size={14} /> : "Aa"}</span><span aria-hidden="true">{PAPER[p]}</span>
            </button>
          ))}
        </RadioGroup>
        <Button kind="ghost" size="sm" class="look-back" disabled={isUsual(now)} onClick={() => { onChange(USUAL); box.current?.querySelector<HTMLElement>('[role="radio"]')?.focus(); }}>Back to the usual look</Button>
      </div>
    </Popover>
  );
}
