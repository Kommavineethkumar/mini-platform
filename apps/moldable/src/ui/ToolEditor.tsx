import { useState } from "preact/hooks";
import { Button, Field, MenuItem, MenuSep } from "@mini/kit";
import type { Session, Tool } from "../core/session";
import type { SurfaceProps } from "../services";
import { Editor } from "./Editor";
import { MenuButton } from "./MenuButton";
import { TalkedChanges } from "./MoldTalk";
import { ToolPreview } from "./ToolPreview";

/** `talk`: Moldable by talking (Labs) is on. */
interface Props { tool: Tool; session: Session; inspect: SurfaceProps["inspect"]; talk?: boolean; onDuplicate(): void; onDelete(): void }

export function ToolEditor({ tool, session, inspect, talk, onDuplicate, onDelete }: Props) {
  const [title, setTitle] = useState(tool.title);
  const [source, setSource] = useState(tool.source);
  const dirty = title !== tool.title || source !== tool.source;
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
