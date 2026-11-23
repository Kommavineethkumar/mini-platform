// The floating chrome: the Liquid Glass toolbar and its Appearance popover, plus the outline / results sidebar.
// Glass = three stacked layers behind the controls, like the original viewer: `.lg-filter` frosts the live page behind the
// bar (backdrop-filter), `.lg-overlay` tints it, `.lg-specular` draws the lit rim. The controls sit above at z-index 3.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { FONT_MAX, FONT_MIN, FONT_STEP, LINE_STEPS, ZOOM_MAX, ZOOM_MIN, type Prefs, type ReadingMode } from "./core";
import { ariaKeys, type CommandId } from "./keys";
import type { OutlineItem, SearchHit } from "./reading/queries";

export function Glass({ children, hidden, class: cls = "", ...rest }: { children: ComponentChildren; hidden?: boolean; class?: string; [k: string]: unknown }) {
  return (
    <div class={`lg ${cls}${hidden ? " away" : ""}`} {...(rest as object)}>
      <span class="lg-filter" aria-hidden="true" /><span class="lg-overlay" aria-hidden="true" /><span class="lg-specular" aria-hidden="true" />
      <div class="lg-body">{children}</div>
    </div>
  );
}

// `command` names the shortcut's command in the key table; the hint shown in the tooltip is that command's first key.
export function Tool({ icon, label, onClick, pressed, disabled, command, text }: { icon?: string; label: string; onClick?: () => void; pressed?: boolean; disabled?: boolean; command?: CommandId; text?: string }) {
  const keys = command ? ariaKeys(command) : "";
  return (
    <button type="button" class={`tool${pressed ? " on" : ""}`} aria-label={label} aria-pressed={pressed === undefined ? undefined : pressed} aria-keyshortcuts={keys || undefined} title={keys ? `${label} (${keys.split(" ")[0]})` : label} onClick={onClick} disabled={disabled}>
      {icon && <Icon name={icon} size={16} />}{text && <span class="tool-text">{text}</span>}
    </button>
  );
}

export interface BarProps {
  hidden: boolean;
  page: number;
  pages: number;
  view: "page" | "reflow";
  prefs: Prefs;
  effective: "light" | "dark" | "sepia";
  sidebar: boolean;
  findOpen: boolean;
  appearanceOpen: boolean;
  moreOpen: boolean;
  canReflow: boolean;
  onPage: (n: number) => void;
  onSidebar: () => void;
  onFind: () => void;
  onAppearance: () => void;
  onMore: () => void;
  onView: () => void;
  onSizeStep: (dir: 1 | -1) => void;
  onHdr: () => void;
  onOpen: () => void;
  pageInput: { current: HTMLInputElement | null };
}

export function Bar(p: BarProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => { const n = Number(draft); setDraft(null); if (Number.isFinite(n) && n >= 1) p.onPage(Math.min(p.pages, Math.floor(n))); };
  const sizeLabel = p.view === "reflow" ? "text size" : "zoom";
  return (
    <Glass hidden={p.hidden} role="toolbar" aria-label="Reader controls" data-mini-region="toolbar" data-mini-region-label="Toolbar">
      <div class="grp">
        <Tool icon="sidebar" label="Contents and search results" pressed={p.sidebar} onClick={p.onSidebar} command="toggleSidebar" />
        <Tool icon="search" label="Find in PDF" pressed={p.findOpen} onClick={p.onFind} command="find" />
      </div>
      <div class="grp nav">
        <Tool icon="up" label="Previous page" onClick={() => p.onPage(p.page - 1)} disabled={p.page <= 1} command="prev" />
        <label class="pageno">
          <span class="sr">Page number</span>
          <input ref={p.pageInput} inputMode="numeric" value={draft ?? String(p.page)} aria-label={`Page, of ${p.pages}`}
            onFocus={(e) => (e.currentTarget as HTMLInputElement).select()} onInput={(e) => setDraft((e.currentTarget as HTMLInputElement).value.replace(/\D/g, ""))}
            onBlur={() => setDraft(null)} onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.currentTarget as HTMLInputElement).blur(); } else if (e.key === "Escape") { setDraft(null); (e.currentTarget as HTMLInputElement).blur(); } e.stopPropagation(); }} />
          <span class="of" aria-hidden="true">/ {p.pages}</span>
        </label>
        <Tool icon="down" label="Next page" onClick={() => p.onPage(p.page + 1)} disabled={p.page >= p.pages} command="next" />
      </div>
      <div class="grp">
        <Tool icon="minus" label={`Smaller ${sizeLabel}`} onClick={() => p.onSizeStep(-1)} command="sizeDown" disabled={p.view === "reflow" ? p.prefs.fontPx <= FONT_MIN : p.prefs.zoom <= ZOOM_MIN} text={p.view === "reflow" ? "A" : undefined} />
        <Tool icon="plus" label={`Larger ${sizeLabel}`} onClick={() => p.onSizeStep(1)} command="sizeUp" disabled={p.view === "reflow" ? p.prefs.fontPx >= FONT_MAX : p.prefs.zoom >= ZOOM_MAX} text={p.view === "reflow" ? "A" : undefined} />
        <Tool icon="reader" label="Reading view (reflow)" pressed={p.view === "reflow"} onClick={p.onView} disabled={!p.canReflow && p.view !== "reflow"} command="toggleView" />
        <Tool icon="eye" label="Appearance" pressed={p.appearanceOpen} onClick={p.onAppearance} command="cycleMode" />
        <Tool icon="zap" label="HDR contrast" pressed={p.prefs.hdr} onClick={p.onHdr} command="toggleHdr" />
        <Tool icon="more" label="More" pressed={p.moreOpen} onClick={p.onMore} />
      </div>
    </Glass>
  );
}

const MODES: { id: ReadingMode; label: string; swatch: string }[] = [
  { id: "auto", label: "Auto", swatch: "auto" }, { id: "light", label: "Light", swatch: "light" }, { id: "dark", label: "Dark", swatch: "dark" }, { id: "sepia", label: "Sepia", swatch: "sepia" },
];

export function Appearance({ prefs, view, onChange, onClose }: { prefs: Prefs; view: "page" | "reflow"; onChange: (patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) => void; onClose: () => void }) {
  // Move focus into the dialog (Glass is a function component, so it takes no ref: find the node by its class).
  useEffect(() => { document.querySelector<HTMLElement>(".appearance [aria-checked='true']")?.focus(); }, []);
  const lineIndex = LINE_STEPS.findIndex((s) => Math.abs(s - prefs.lineHeight) < 0.02);
  return (
    <Glass class="pop appearance" role="dialog" aria-label="Appearance" onKeyDown={(e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div class="pop-sec" role="radiogroup" aria-label="Reading mode">
        {MODES.map((m) => (
          <button type="button" key={m.id} role="radio" aria-checked={prefs.mode === m.id} class={`mode ${m.swatch}${prefs.mode === m.id ? " on" : ""}`} onClick={() => onChange({ mode: m.id })}>
            <span class="swatch" aria-hidden="true">Aa</span>{m.label}
          </button>
        ))}
      </div>
      <label class="pop-row"><span>HDR contrast</span><input type="checkbox" role="switch" checked={prefs.hdr} onChange={(e) => onChange({ hdr: (e.currentTarget as HTMLInputElement).checked })} /></label>
      <div class="pop-sec col">
        <div class="pop-row"><span>Text size</span>
          <span class="stepper"><button type="button" aria-label="Smaller text" disabled={prefs.fontPx <= FONT_MIN} onClick={() => onChange((p) => ({ fontPx: p.fontPx - FONT_STEP }))}>A−</button><output aria-live="polite">{prefs.fontPx}</output><button type="button" aria-label="Larger text" disabled={prefs.fontPx >= FONT_MAX} onClick={() => onChange((p) => ({ fontPx: p.fontPx + FONT_STEP }))}>A+</button></span></div>
        <div class="pop-row"><span>Line spacing</span>
          <span class="segs" role="radiogroup" aria-label="Line spacing">{LINE_STEPS.map((s, i) => <button type="button" role="radio" aria-checked={i === lineIndex} class={i === lineIndex ? "on" : ""} key={s} onClick={() => onChange({ lineHeight: s })}>{["Tight", "Cosy", "Airy"][i]}</button>)}</span></div>
        {view === "page" && <p class="hint">Text size and spacing apply to the reading view. In page view use + and − to zoom.</p>}
      </div>
      <div class="pop-sec col">
        <div class="pop-row"><span>View</span>
          <span class="segs" role="radiogroup" aria-label="View">{(["auto", "page", "reflow"] as const).map((v) => <button type="button" role="radio" aria-checked={prefs.view === v} class={prefs.view === v ? "on" : ""} key={v} onClick={() => onChange({ view: v })}>{{ auto: "Auto", page: "Pages", reflow: "Reflow" }[v]}</button>)}</span></div>
      </div>
    </Glass>
  );
}

export interface SidebarProps {
  tab: "outline" | "results";
  onTab: (t: "outline" | "results") => void;
  outline: OutlineItem[];
  chapter: OutlineItem | null;
  hits: SearchHit[];
  totalHits: number;
  query: string;
  textReady: boolean;
  progress: string;
  onPage: (n: number) => void;
  onHit: (h: SearchHit) => void;
  onClose: () => void;
}

export function Sidebar(p: SidebarProps) {
  return (
    <aside class="side" aria-label="Document navigation" data-mini-region="sidebar" data-mini-region-label="Contents sidebar" onKeyDown={(e) => { if (e.key === "Escape") p.onClose(); }}>
      <div class="side-head" data-mini-region="sidebar/header" data-mini-region-label="Sidebar header">
        <div role="tablist" aria-label="Sidebar">
          <button type="button" role="tab" aria-selected={p.tab === "outline"} class={p.tab === "outline" ? "on" : ""} onClick={() => p.onTab("outline")}>Contents</button>
          <button type="button" role="tab" aria-selected={p.tab === "results"} class={p.tab === "results" ? "on" : ""} onClick={() => p.onTab("results")}>Results{p.query && p.textReady ? ` (${p.totalHits})` : ""}</button>
        </div>
        <button type="button" class="tool plain" aria-label="Close sidebar" onClick={p.onClose}><Icon name="x" size={14} /></button>
      </div>
      <div class="side-body" role="tabpanel" data-mini-region="sidebar/body" data-mini-region-label="Sidebar content">
        {p.tab === "outline" ? (
          p.outline.length ? (
            <ul class="outline">
              {p.outline.map((o, i) => (
                <li key={i} style={{ paddingLeft: `${(o.level - 1) * 12}px` }}>
                  <button type="button" class={p.chapter === o ? "cur" : ""} aria-current={p.chapter === o ? "location" : undefined} onClick={() => p.onPage(o.page)}><span class="t">{o.title}</span><span class="n">{o.page}</span></button>
                </li>
              ))}
            </ul>
          ) : <p class="empty">{p.textReady ? "This PDF has no outline and no headings could be found." : p.progress}</p>
        ) : !p.query ? <p class="empty">Search the PDF with Find (Ctrl+F).</p>
          : !p.textReady ? <p class="empty">{p.progress}</p>
          : p.hits.length ? (
            <ul class="results">
              {p.hits.map((h, i) => <li key={`${h.blockId}-${h.index}-${i}`}><button type="button" onClick={() => p.onHit(h)}><span class="pg">p. {h.label}</span><span class="sn">{h.snippet}</span></button></li>)}
              {p.totalHits > p.hits.length && <li class="more">Showing the first {p.hits.length} of {p.totalHits}.</li>}
            </ul>
          ) : <p class="empty">No matches for “{p.query}”.</p>}
      </div>
    </aside>
  );
}
