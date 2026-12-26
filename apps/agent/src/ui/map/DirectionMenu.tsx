// The menu on a direction of a chat, the same in the bar over the thread and on the map: name it, compare it, take it out.
import { Button, Field, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import type { Controller } from "../controller";
import { directionName } from "../run/branches";

export interface MenuAt { x: number; y: number; direction: string }

export function DirectionMenu({ c, conv, at, busy, onClose, onCompare, children }: {
  c: Controller; conv: Conversation; at: MenuAt; /** Why nothing here can change now. */ busy: string | undefined; onClose: () => void;
  /** Compare this direction with the open one; left out for the open one itself. */ onCompare?: (() => void) | undefined;
  /** Rows of the place it was opened from, before the direction's own. */ children?: ComponentChildren;
}) {
  const [naming, setNaming] = useState(false);
  const name = directionName(conv, at.direction);
  const several = (conv.branches?.length ?? 0) > 1;
  if (naming) return <NameDirection c={c} conv={conv} at={at} onClose={onClose} />;
  return (
    <Popover x={at.x} y={at.y} width={264} label={several ? `Direction: ${name}` : "Message"} onClose={onClose}>
      {children}
      {several && !!children && <MenuSep />}
      {several && onCompare && <MenuItem icon="columns" onClick={() => { onClose(); onCompare(); }}>Compare with this one</MenuItem>}
      {several && <MenuItem icon="edit" disabled={!!busy} onClick={() => setNaming(true)}>Rename direction…</MenuItem>}
      {several && <MenuItem icon="trash" danger disabled={!!busy} sub={busy ?? "Its messages go. Files stay as they are"} onClick={() => { onClose(); void c.removeChatBranch(at.direction); }}>Remove direction</MenuItem>}
    </Popover>
  );
}

function NameDirection({ c, conv, at, onClose }: { c: Controller; conv: Conversation; at: MenuAt; onClose: () => void }) {
  const was = directionName(conv, at.direction);
  const [text, setText] = useState(was);
  const own = !!conv.branches?.find((b) => b.id === at.direction)?.named;
  const save = (name: string) => { onClose(); if (name.trim() !== was) void c.renameChatBranch(at.direction, name); };
  return (
    <Popover x={at.x} y={at.y} width={300} label="Rename direction" role="dialog" onClose={onClose}>
      <form class="ag-dir-name" onSubmit={(e) => { e.preventDefault(); save(text); }}>
        <Field ariaLabel="Direction name" value={text} onInput={setText} />
        <div class="acts">
          {own && <Button size="sm" kind="ghost" onClick={() => save("")}>Use its first words</Button>}
          <span style={{ flex: 1 }} />
          <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
          <Button size="sm" kind="primary" type="submit" disabled={!text.trim()}>Rename</Button>
        </div>
      </form>
    </Popover>
  );
}
