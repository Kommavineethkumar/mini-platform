// The Editor's side of `editor.front` (@mini/sdk/editor-front): the Agent's "From your work" offers the file in front, with the line
// the person is on or the lines they chose, and Terminal's "New tab in the Editor's folder" uses its folder. Told only while one of
// them asks (its menu is open), and never any of the file's words: the Agent reads the file with `editor.read.v1` when the person presses.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { EDITOR_FRONT_LINK, EDITOR_FRONT_VERSION, type EditorFront, fitEditorFront } from "@mini/sdk/editor-front";
import { maySecret } from "./gitchanges/secrets";
import { pinnable } from "./place";

const MAY_ASK: ReadonlySet<string> = new Set(["dev.mini.agent", "dev.mini.terminal"]);
/** The cursor moves with every key; the Agent needs to know where it rests. */
const REST_MS = 120;

interface FrontTab { path: string; name: string; kind: string; dirty: boolean; draft?: boolean; external?: boolean; unavailable?: boolean }
interface Lines { from: number; to: number }
interface Cursor { current: { line: number }; subscribe(fn: () => void): () => void }

/** What the Agent is told: nothing for a draft, a file from elsewhere, one that is not text, or one that may hold passwords or keys. */
export function frontNow(t: FrontTab | undefined, line: number, sel: Lines | null): EditorFront | null {
  if (t?.kind !== "text" || t.draft || t.external || t.unavailable || !pinnable(t.path) || maySecret(t.path)) return null;
  return { path: t.path, name: t.name, line, ...(sel ? { selection: { from: sel.from, to: sel.to } } : {}), ...(t.dirty ? { unsaved: true as const } : {}) };
}

export function useFrontLink(t: FrontTab | undefined, cursor: Cursor, sel: Lines | null): void {
  const now = useRef({ t, sel });
  now.current = { t, sel };
  const tell = useRef<(() => void) | null>(null);
  useEffect(() => {
    let open = 0, rest: ReturnType<typeof setTimeout> | undefined, off: (() => void) | null = null;
    const publish = () => { const { t: tab, sel: lines } = now.current; if (open) link?.publish(fitEditorFront(frontNow(tab, cursor.current.line, lines))); };
    const soon = () => { clearTimeout(rest); rest = setTimeout(publish, REST_MS); };
    const link = mini.link?.provide?.(EDITOR_FRONT_LINK, {
      version: EDITOR_FRONT_VERSION,
      onOpen: (from) => {
        if (!MAY_ASK.has(from.appId)) return false;
        if (++open === 1) off = cursor.subscribe(soon);
        publish();
        return true;
      },
      onClose: () => {
        if (!open || --open) return;
        clearTimeout(rest); off?.(); off = null;
        link?.publish(fitEditorFront(null)); // the next to ask is not handed an old file
      },
    });
    tell.current = () => { if (open) soon(); };
    return () => { tell.current = null; clearTimeout(rest); off?.(); link?.close(); };
  }, [cursor]);
  useEffect(() => { tell.current?.(); }, [t?.path, t?.dirty, t?.kind, sel?.from, sel?.to]);
}
