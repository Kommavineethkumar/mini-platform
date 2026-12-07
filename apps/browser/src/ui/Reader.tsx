import { Segmented, Checkbox, Button } from "@mini/kit";
import type { Article } from "../core/reader";

export interface ReaderPrefs { font: "sans" | "serif" | "mono"; size: number; theme: "light" | "sepia" | "dark" }
export const DEFAULT_READER: ReaderPrefs = { font: "serif", size: 19, theme: "light" };

export function ReaderView({ article, prefs }: { article: Article & { url: string }; prefs: ReaderPrefs }) {
  return (
    <div class={`reader ${prefs.theme} ${prefs.font}`} role="article" aria-label={article.title}>
      <div class="reader-in" style={{ fontSize: prefs.size }}>
        <h1 class="rt">{article.title}</h1>
        <div class="rm">{[article.byline, article.siteName, `${article.minutes} min read`].filter(Boolean).join(" · ")}</div>
        {article.blocks.map((b, i) => {
          switch (b.t) {
            case "h": return b.level <= 2 ? <h2 key={i}>{b.text}</h2> : <h3 key={i}>{b.text}</h3>;
            case "quote": return <blockquote key={i}>{b.text}</blockquote>;
            case "code": return <pre key={i}>{b.text}</pre>;
            case "li": return <ul key={i}><li>{b.text}</li></ul>;
            default: return <p key={i}>{b.text}</p>;
          }
        })}
      </div>
    </div>
  );
}

export function ReaderControls({ prefs, onChange, onAsk }: { prefs: ReaderPrefs; onChange(p: ReaderPrefs): void; onAsk(): void }) {
  const sw = (theme: ReaderPrefs["theme"], bg: string, label: string) => (
    <button type="button" class="swatch" aria-label={label} aria-pressed={prefs.theme === theme} style={{ background: bg }} onClick={() => onChange({ ...prefs, theme })} />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-2)", width: 268 }}>
      <div class="cap">Reader</div>
      <Segmented label="Font" value={prefs.font} onChange={(font) => onChange({ ...prefs, font })} items={[{ value: "sans", label: "Sans" }, { value: "serif", label: "Serif" }, { value: "mono", label: "Mono" }]} />
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <span style={{ fontSize: "var(--fs-meta)" }} aria-hidden="true">A</span>
        <input class="rng" type="range" min={14} max={28} step={1} value={prefs.size} aria-label="Text size" onInput={(e) => onChange({ ...prefs, size: Number((e.target as HTMLInputElement).value) })} />
        <span style={{ fontSize: 17 }} aria-hidden="true">A</span>
      </div>
      <div style={{ display: "flex", gap: "var(--sp-25)" }}>{sw("light", "#ffffff", "Light")}{sw("sepia", "#f4ecd8", "Sepia")}{sw("dark", "#17171a", "Dark")}</div>
      <Button size="sm" icon="agent" onClick={onAsk}>Ask the agent about this article</Button>
    </div>
  );
}

void Checkbox;
