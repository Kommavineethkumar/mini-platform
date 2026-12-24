// Co-pilot terminal: the overlay that draws a `CopilotView` over one pane (the ghost after the cursor, a mark under the
// risky part of what was typed, and the plain line that says what the command does). Text is always set as text, never as
// markup: a history line or a file name in it can hold anything.
import type { CopilotView } from "./copilot";

/** Where the cursor cell is, in pixels from the pane's top-left corner. */
export interface CellGeometry {
  /** The screen's offset inside the pane. */
  left: number;
  top: number;
  cellW: number;
  cellH: number;
  cursorX: number;
  cursorY: number;
  rows: number;
  fontFamily: string;
  fontSize: number;
}

/** The ghost split into plain and risky runs (the risky one is the part of the line to check). */
export function ghostParts(v: CopilotView): { text: string; risky: boolean }[] {
  const g = v.ghost;
  if (!g) return [];
  const r = v.risk;
  const off = v.typed.length;
  if (!r || r.level !== "danger" || r.end <= off) return [{ text: g, risky: false }];
  const a = Math.max(0, r.start - off), b = Math.min(g.length, r.end - off);
  return [{ text: g.slice(0, a), risky: false }, { text: g.slice(a, b), risky: true }, { text: g.slice(b), risky: false }].filter((p) => p.text);
}

/** The columns of the risky part inside what was typed (it sits just before the cursor), or null. Plain ASCII only, so one character is one cell. */
export function typedMark(v: CopilotView, cursorX: number): { col: number; width: number } | null {
  const r = v.risk;
  const n = v.typed.length;
  if (!r || r.start >= n || !/^[\x20-\x7e]*$/.test(v.typed)) return null;
  const from = cursorX - n + r.start;
  const width = Math.min(r.end, n) - r.start;
  return from >= 0 && width > 0 ? { col: from, width } : null;
}

/** The hint's lead-in: what kind of line this is. */
export function hintLead(v: CopilotView): string {
  if (v.risk?.level === "danger") return "Check this before Enter:";
  if (v.risk?.level === "caution") return "Note:";
  return v.source === "history" ? "From your history:" : v.source === "catalogue" ? "Suggestion:" : "";
}

export class CopilotOverlay {
  private root: HTMLDivElement | null = null;
  private ghost!: HTMLSpanElement;
  private mark!: HTMLSpanElement;
  private hint!: HTMLDivElement;
  private lastHint = "";

  constructor(private readonly host: HTMLElement) {}

  get shown(): boolean { return this.root !== null; }

  render(v: CopilotView | null, g: CellGeometry | null): void {
    if (!v || !g) { this.clear(); return; }
    if (!this.root) this.build();
    const root = this.root!;
    root.style.setProperty("--copilot-font", g.fontFamily);
    root.style.setProperty("--copilot-size", `${g.fontSize}px`);
    root.style.setProperty("--copilot-cell", `${g.cellH}px`);
    root.classList.toggle("danger", v.risk?.level === "danger");
    root.classList.toggle("caution", v.risk?.level === "caution");

    const x = g.left + g.cursorX * g.cellW;
    const y = g.top + g.cursorY * g.cellH;
    this.ghost.replaceChildren(...ghostParts(v).map((p) => {
      const s = document.createElement("span");
      s.textContent = p.text;
      if (p.risky) s.className = "rk";
      return s;
    }));
    this.ghost.hidden = !v.ghost;
    this.ghost.style.left = `${x}px`;
    this.ghost.style.top = `${y}px`;

    const m = v.risk?.level === "danger" ? typedMark(v, g.cursorX) : null;
    this.mark.hidden = !m;
    if (m) {
      this.mark.style.left = `${g.left + m.col * g.cellW}px`;
      this.mark.style.top = `${y}px`;
      this.mark.style.width = `${m.width * g.cellW}px`;
    }

    const text = v.explain ?? "";
    this.hint.hidden = !text;
    // Below the cursor row when there is room, else above it.
    const row = g.cursorY + 1 < g.rows ? g.cursorY + 1 : Math.max(0, g.cursorY - 1);
    this.hint.style.top = `${g.top + row * g.cellH}px`;
    const lead = hintLead(v);
    const said = `${lead} ${text}`.trim();
    if (said !== this.lastHint) {
      this.lastHint = said;
      const b = document.createElement("b");
      b.textContent = lead;
      const say = document.createElement("span");
      say.className = "say";
      say.textContent = text;
      const keys = document.createElement("span");
      keys.className = "keys";
      keys.textContent = v.ghost ? "→ fills it in · Enter is yours" : "";
      this.hint.replaceChildren(...(lead ? [b, document.createTextNode("\u00a0")] : []), say, keys);
    }
  }

  clear(): void {
    this.root?.remove();
    this.root = null;
    this.lastHint = "";
  }

  private build(): void {
    const root = document.createElement("div");
    root.className = "copilot";
    const ghost = document.createElement("span");
    ghost.className = "copilot-ghost";
    ghost.setAttribute("aria-hidden", "true");
    const mark = document.createElement("span");
    mark.className = "copilot-mark";
    mark.setAttribute("aria-hidden", "true");
    const hint = document.createElement("div");
    hint.className = "copilot-why";
    hint.setAttribute("role", "status");
    hint.setAttribute("aria-live", "polite");
    root.append(mark, ghost, hint);
    this.host.appendChild(root);
    this.root = root; this.ghost = ghost; this.mark = mark; this.hint = hint;
  }
}
