// Keep the settings ready when the popup opens, without loading the article view.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, Checkbox, Range, Segmented } from "@mini/kit";
import type { ReaderPrefs } from "./Reader";
import "./ReaderControls.css";

/** `onRewrite` (Labs, The web, rewritten for you): offered only when the switch is on and the tab isn't private. */
export function ReaderControls({ prefs, onChange, onAsk, typeset, onRewrite }: { prefs: ReaderPrefs; onChange(p: ReaderPrefs): void; onAsk?(): void; typeset?: boolean; onRewrite?(): void }) {
  const latest = useRef(prefs);
  useLayoutEffect(() => { latest.current = prefs; }, [prefs]);
  const change = (patch: Partial<ReaderPrefs>) => {
    latest.current = { ...latest.current, ...patch };
    onChange(latest.current);
  };
  const sw = (theme: ReaderPrefs["theme"], label: string) => (
    <button type="button" class={`swatch rd-paper ${theme}`} aria-label={label} aria-pressed={prefs.theme === theme} onClick={() => change({ theme })}>{label}</button>
  );
  const face = (font: ReaderPrefs["font"], label: string) => ({ value: font, label: <span class={`rd-face ${font}`}>{label}</span> });
  return (
    <div class="rd-set">
      <Segmented kind="choice" label="Font" value={prefs.font} onChange={(font) => change({ font })} items={[face("sans", "Sans"), face("serif", "Serif"), face("mono", "Mono")]} />
      <div class="rd-size">
        <span class="rd-a" aria-hidden="true">A</span>
        <Range ariaLabel="Text size" min={14} max={28} step={1} value={prefs.size} showValue={false} onInput={(size) => change({ size })} />
        <span class="rd-a big" aria-hidden="true">A</span>
        <span class="rd-now" aria-hidden="true">{prefs.size}</span>
      </div>
      <div class="rd-papers">{sw("light", "Light")}{sw("sepia", "Sepia")}{sw("dark", "Dark")}</div>
      {typeset && <Segmented kind="choice" label="Layout" value={prefs.paged ? "pages" : "scroll"} onChange={(v) => change({ paged: v === "pages" })} items={[{ value: "scroll", label: "Scroll" }, { value: "pages", label: "Pages" }]} />}
      {typeset && <Checkbox label="Justify text" sub="Hyphenated, where the page says its language" checked={prefs.justify !== false} onChange={(justify) => change({ justify })} />}
      {onRewrite && <Button size="sm" icon="wand" onClick={onRewrite}>Rewrite it for me</Button>}
      {onAsk && <Button size="sm" icon="agent" onClick={onAsk}>Ask the agent about this article</Button>}
    </div>
  );
}
