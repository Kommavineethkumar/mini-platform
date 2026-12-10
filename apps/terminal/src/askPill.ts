/**
 * The "Ask the agent" pill that floats next to a terminal selection. It is the same action as the toolbar button, the
 * context menu and the shortcut (`askAgent` in App.tsx), placed where the eye already is once a block is selected.
 * Nothing is sent by showing it: the click opens the Agent app with the output attached and the prompt prefilled.
 */

export interface PillGeometry {
  /** The screen's offset inside the pane, and one cell's size, in pixels. */
  left: number;
  top: number;
  cellW: number;
  cellH: number;
  rows: number;
  cols: number;
  /** The first buffer row that is on screen. */
  viewportY: number;
}

export interface SelectionSpan {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

export interface PillPlace {
  x: number;
  y: number;
  /** True when it sits above the selection because there was no row below. */
  above: boolean;
}

/**
 * Where the pill goes: right under the last selected row, at the selection's end column. At the bottom of the screen it
 * moves above the first selected row. A selection that has scrolled out of view has no place (the pill hides).
 */
export function pillPlace(sel: SelectionSpan | undefined, g: PillGeometry): PillPlace | null {
  if (!sel || g.cellW <= 0 || g.cellH <= 0) return null;
  const first = sel.start.y - g.viewportY;
  const last = sel.end.y - g.viewportY;
  if (last < 0 || first >= g.rows) return null;
  const column = Math.min(Math.max(sel.end.x, 0), g.cols);
  const x = g.left + column * g.cellW;
  if (last + 1 < g.rows) return { x, y: g.top + (last + 1) * g.cellH, above: false };
  return { x, y: g.top + Math.max(first - 1, 0) * g.cellH, above: true };
}

export class AskPill {
  private btn: HTMLButtonElement | null = null;

  constructor(private readonly host: HTMLElement, private readonly onAsk: () => void) {}

  get shown(): boolean { return !!this.btn && !this.btn.hidden; }

  /** Show it at a place, or hide it for `null`. */
  render(place: PillPlace | null): void {
    if (!place) { this.clear(); return; }
    const b = this.btn ?? this.build();
    b.hidden = false;
    b.classList.toggle("above", place.above);
    b.style.left = `${place.x}px`;
    b.style.top = `${place.y}px`;
  }

  clear(): void {
    this.btn?.remove();
    this.btn = null;
  }

  private build(): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "askpill";
    b.textContent = "Ask the agent";
    b.title = "Ask the agent about the selection";
    // A press must not collapse the selection it is about to send.
    b.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener("click", (e) => { e.stopPropagation(); this.onAsk(); });
    this.host.appendChild(b);
    this.btn = b;
    return b;
  }
}
