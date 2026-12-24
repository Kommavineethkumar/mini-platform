// The floating launcher's own parts, for Palette.tsx: what was just copied in another program (copied.ts), and what the main window
// can take back beside what was changed from here (state/launcherLink.ts). In Mini's own window both are empty.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import type { ClipboardEntry } from "../../state/desktopBridge";
import { askMain, readChanges } from "../../state/launcherLink";
import type { LauncherChange } from "../../state/launcherUndo";
import type { PaletteGroup } from "./bar";
import { COPIED_GROUP_KEY, COPIED_GROUP_TITLE, copiedItems, copySelection, leadsWith, newCopy } from "./copied";
import { handOver, startFloating } from "./floating";
import { offeredTools } from "./textToolRows";
import { readUndoAsk } from "./undoTyped";

/** At most this many text tools beside what can be made of the copy. */
const TOOLS = 2;

export interface FloatingOptions {
  standalone: boolean;
  /** Off while Mini is locked, or when only one place or one kind of thing is looked in. */
  on: boolean; q: string; seq: number; workspace: string;
  copies: readonly ClipboardEntry[]; actions: readonly ActionInfo[];
  /** Mini's own Agent is here, so a question can be answered in this window. */
  answers: boolean;
}

export function useFloating({ standalone, on, q, seq, workspace, copies, actions, answers }: FloatingOptions) {
  useEffect(() => (standalone ? startFloating() : undefined), [standalone]);
  const works = standalone && on;

  const copy = useMemo(() => (works ? newCopy(copies, Date.now()) : null), [works, copies, seq, !q.trim()]);
  const items = useMemo(() => (copy ? [
    ...copiedItems(copy, q, actions, answers),
    ...(q.trim() ? [] : offeredTools({ typed: "", selection: null, copied: copy.text, now: Date.now() }, true).slice(0, TOOLS)),
  ] : []), [copy, q, actions, answers]);
  const place = useCallback((groups: PaletteGroup[]): PaletteGroup[] => {
    if (!items.length) return groups;
    const own: PaletteGroup = { kind: "verb", key: COPIED_GROUP_KEY, title: COPIED_GROUP_TITLE, items }, ids = new Set(items.map((i) => i.id));
    const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !ids.has(i.id)) })).filter((g) => g.items.length);
    const at = leadsWith(q) ? 0 : 1;
    return [...rest.slice(0, at), own, ...rest.slice(at)];
  }, [items, q]);

  // "undo": asked of the main window each time it is typed.
  const asks = works && !!readUndoAsk(q);
  const [far, setFar] = useState<readonly LauncherChange[]>([]);
  useEffect(() => {
    if (!asks) { setFar((f) => (f.length ? [] : f)); return; }
    let live = true;
    void askMain({ ask: "changes" }).then((a) => {
      if (live) setFar((readChanges(a) ?? []).map((c) => ({ id: `far-${c.id}`, line: c.line, at: c.at, workspace, back: async () => { handOver({ kind: "change", id: c.id }); } })));
    });
    return () => { live = false; };
  }, [asks, seq, workspace]);
  return {
    place, far, selection: useMemo(() => copySelection(copy), [copy]),
  };
}
