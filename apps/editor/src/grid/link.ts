// "Tables as a grid" (Labs): what App.tsx and the grid say to each other. Small, so it can sit in the entry while the grid
// itself (Grid.tsx) loads with the first table.
import { useEffect, useMemo, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { isGridPath } from "./eol";

/** The grid on screen, as App reaches it. */
export interface GridPane {
  /** Put a value still being typed into the document now: before a save, a tab change, or the app being put away. */
  commit(): void;
  focus(): void;
  /** The document or the caret moved in CodeMirror, whoever moved it. */
  changed(): void;
}

export class GridLink {
  private pane: GridPane | null = null;
  private wantsFocus = false;
  private line = "";
  private readonly listeners = new Set<() => void>();
  /** How each table was last looked at (sort, filter, widths, scroll), while its tab is open. Never stored. */
  readonly looks = new Map<string, unknown>();

  attach(pane: GridPane): () => void {
    this.pane = pane;
    if (this.wantsFocus) { this.wantsFocus = false; pane.focus(); }
    return () => { if (this.pane === pane) this.pane = null; };
  }
  commit(): void { this.pane?.commit(); }
  changed(): void { this.pane?.changed(); }
  /** `later`: also when the grid is still loading. */
  focus(later = false): void { if (this.pane) this.pane.focus(); else this.wantsFocus = later; }
  get status(): string { return this.line; }
  /** The line in the status bar: the size of the table, or the sum of what is selected. */
  say(line: string): void { if (line === this.line) return; this.line = line; for (const fn of this.listeners) fn(); }
  onStatus(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
}

interface GridTab { path: string; name: string; kind: string }

/** Which files show as a grid: every .csv and .tsv while the switch is on, except one the person asked to see as text or one that cannot be read as a table. */
export function useGridMode() {
  const lab = useLabSwitch("labsGrid");
  const link = useMemo(() => new GridLink(), []);
  const [asText, setAsText] = useState<ReadonlySet<string>>(() => new Set());
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => { if (!lab) { setAsText((s) => (s.size ? new Set() : s)); setRefused((m) => (m.size ? new Map() : m)); link.looks.clear(); } }, [lab, link]);
  const offers = (tab: GridTab | undefined): boolean => lab && !!tab && tab.kind === "text" && isGridPath(tab.name);
  const unrefuse = (path: string) => setRefused((m) => { if (!m.has(path)) return m; const next = new Map(m); next.delete(path); return next; });
  return {
    link,
    offers,
    shows: (tab: GridTab | undefined): boolean => offers(tab) && !!tab && !asText.has(tab.path) && !refused.has(tab.path),
    /** Why this file is shown as text although it is a table by its name. */
    reason: (tab: GridTab | undefined): string | undefined => (tab && offers(tab) ? refused.get(tab.path) : undefined),
    /** The person chose Table or Edit for this file. Table asks again of a file that was refused. */
    pick: (path: string, table: boolean) => {
      setAsText((s) => { if (s.has(path) === !table) return s; const next = new Set(s); if (table) next.delete(path); else next.add(path); return next; });
      if (table) unrefuse(path);
    },
    refuse: (path: string, reason: string) => setRefused((m) => (m.get(path) === reason ? m : new Map(m).set(path, reason))),
    /** The tab closed: the next time the file opens it starts as a table again. */
    forget: (path: string) => { link.looks.delete(path); unrefuse(path); setAsText((s) => { if (!s.has(path)) return s; const next = new Set(s); next.delete(path); return next; }); },
    /** The file has another name: how it was shown goes with it. */
    renamed: (from: string, to: string) => {
      const look = link.looks.get(from);
      if (look !== undefined) { link.looks.delete(from); link.looks.set(to, look); }
      setAsText((s) => (s.has(from) ? new Set([...s].map((p) => (p === from ? to : p))) : s));
      unrefuse(from);
    },
    clear: () => { link.looks.clear(); setAsText(new Set()); setRefused(new Map()); },
  };
}
