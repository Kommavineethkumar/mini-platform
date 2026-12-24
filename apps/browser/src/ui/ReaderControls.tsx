// Keep the settings ready when the popup opens, without loading the article view.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button, Checkbox, Range, Segmented } from "@mini/kit";
import type { ReaderPrefs } from "./Reader";

// style-ok: the reading themes' own page colours, which the person picks from; the same whatever Mini's own look is
const PAPER: Record<ReaderPrefs["theme"], string> = { light: "#ffffff", sepia: "#f4ecd8", dark: "#17171a" };

/** `onRewrite` (Labs, The web, rewritten for you): offered only when the switch is on and the tab isn't private. */
export function ReaderControls({ prefs, onChange, onAsk, typeset, onRewrite }: { prefs: ReaderPrefs; onChange(p: ReaderPrefs): void; onAsk(): void; typeset?: boolean; onRewrite?(): void }) {
  const latest = useRef(prefs);
  useLayoutEffect(() => { latest.current = prefs; }, [prefs]);
  const change = (patch: Partial<ReaderPrefs>) => {
    latest.current = { ...latest.current, ...patch };
    onChange(latest.current);
  };
  const sw = (theme: ReaderPrefs["theme"], label: string) => (
    <button type="button" class="swatch" aria-label={label} aria-pressed={prefs.theme === theme} style={{ background: PAPER[theme] }} onClick={() => change({ theme })} />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-2)", width: 268 }}>
      <Segmented label="Font" value={prefs.font} onChange={(font) => change({ font })} items={[{ value: "sans", label: "Sans" }, { value: "serif", label: "Serif" }, { value: "mono", label: "Mono" }]} />
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <span style={{ fontSize: "var(--fs-meta)" }} aria-hidden="true">A</span>
        <Range ariaLabel="Text size" min={14} max={28} step={1} value={prefs.size} showValue={false} onInput={(size) => change({ size })} />
        <span style={{ fontSize: "var(--fs-lg)" }} aria-hidden="true">A</span>
      </div>
      <div style={{ display: "flex", gap: "var(--sp-25)" }}>{sw("light", "Light")}{sw("sepia", "Sepia")}{sw("dark", "Dark")}</div>
      {typeset && <Segmented label="Layout" value={prefs.paged ? "pages" : "scroll"} onChange={(v) => change({ paged: v === "pages" })} items={[{ value: "scroll", label: "Scroll" }, { value: "pages", label: "Pages" }]} />}
      {typeset && <Checkbox label="Justify text" sub="Hyphenated, where the page says its language" checked={prefs.justify !== false} onChange={(justify) => change({ justify })} />}
      {onRewrite && <Button size="sm" icon="wand" onClick={onRewrite}>Rewrite it for me</Button>}
      <Button size="sm" icon="agent" onClick={onAsk}>Ask the agent about this article</Button>
    </div>
  );
}
