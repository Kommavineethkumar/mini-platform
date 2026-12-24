import { useEffect, useState } from "preact/hooks";
import { Button, Field, MenuItem, MenuSep } from "@mini/kit";
import type { Session, Tool } from "../core/session";
import type { SurfaceProps } from "../services";
import { Editor } from "./Editor";
import { MenuButton } from "./MenuButton";
import { TalkedChanges } from "./MoldTalk";
import { ToolPreview } from "./ToolPreview";

/** Edits not saved yet, per tool: a page opened from Mini's sidebar takes this screen away, and must not take them along. `from`
 * is the saved text they were made on; a tool changed since then shows as it is. */
interface Draft { title: string; source: string; from: string }
const drafts = new WeakMap<Session, Map<string, Draft>>();
function draftsOf(session: Session): Map<string, Draft> {
  const kept = drafts.get(session) ?? new Map<string, Draft>();
  drafts.set(session, kept);
  return kept;
}
/** The tool was deleted: a later one may get its id. */
export const dropDraft = (session: Session, id: string): void => { draftsOf(session).delete(id); };

/** `talk`: Moldable by talking (Labs) is on. */
interface Props { tool: Tool; session: Session; inspect: SurfaceProps["inspect"]; talk?: boolean; onDuplicate(): void; onDelete(): void }

export function ToolEditor({ tool, session, inspect, talk, onDuplicate, onDelete }: Props) {
  const kept = draftsOf(session);
  const [draft] = useState(() => { const d = kept.get(tool.id); return d?.from === tool.source ? d : undefined; });
  const [title, setTitle] = useState(draft?.title ?? tool.title);
  const [source, setSource] = useState(draft?.source ?? tool.source);
  const dirty = title !== tool.title || source !== tool.source;
  useEffect(() => { if (dirty) kept.set(tool.id, { title, source, from: tool.source }); else kept.delete(tool.id); }, [kept, tool, dirty, title, source]);
  // Saving a view that was switched off by an error tries it again.
  const save = () => void session.saveTool({ ...tool, title, source, enabled: tool.enabled || !!tool.error });
  return (
    <div class="sf-tool-edit">
      <div class="sf-toolbar">
        <div class="sf-grow"><Field label="Name" value={title} onInput={setTitle} /></div>
        <Button kind="primary" icon="check" onClick={save} disabled={!dirty}>Save</Button>
        <MenuButton iconOnly icon="more" label="More">
          {(close) => (
            <>
              <MenuItem icon="copy" onClick={() => { close(); onDuplicate(); }}>Duplicate</MenuItem>
              <MenuSep />
              <MenuItem icon="trash" danger onClick={() => { close(); onDelete(); }}>Delete view</MenuItem>
            </>
          )}
        </MenuButton>
      </div>
      <Editor value={source} onChange={setSource} onRun={save} />
      <ToolPreview tool={tool} session={session} inspect={inspect} talk={talk} />
      <TalkedChanges tool={tool} session={session} />
    </div>
  );
}
