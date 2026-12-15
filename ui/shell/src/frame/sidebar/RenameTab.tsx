// "Rename tab…": ask for a name for a Browser tab (state/renameTab.ts). The dialog opens from the tab row's menu, with the title
// prefilled and selected, so typing replaces it. It reads the tab's live row every time, and closes and sends nothing when that row
// is gone or may no longer be renamed (private, redacted, agent-owned). An untouched Save is a Cancel, so a page's own title is
// never frozen as a custom name. "Rename group…" uses the same dialog for the tab's group: a group always has a name, so there is no
// Reset, and an empty name is refused.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { announce } from "../../state/announce";
import {
  GROUP_NAME_MAX, GROUP_RENAME_ACTION, TAB_RENAME_ACTION, TAB_RENAME_RESET_ACTION, cleanTabName, hasCustomName, liveTab, renameTabAsk,
  type RenameTabAsk,
} from "../../state/renameTab";
import { sidebarCommand } from "./commands";

let busy = false;

/**
 * Ask the Browser to give the tab `key` (or, with `group`, that tab's group) the name `name`, or (null) to clear the tab's custom
 * name. Resolves true when it did; a refusal is toasted by `sidebarCommand` in the Browser's own words.
 */
async function renameTab({ key, groupId }: RenameTabAsk, name: string | null): Promise<boolean> {
  if (busy) return false;
  const group = groupId !== undefined;
  const live = liveTab(key, group);
  if (!live || (group && live.group?.id !== groupId)) return false;
  busy = true;
  const what = group ? "group" : "tab";
  let answer: unknown = null;
  try {
    answer = await sidebarCommand(live, "action", group
      ? { action: GROUP_RENAME_ACTION, name, expectedGroupId: groupId }
      : name === null ? { action: TAB_RENAME_RESET_ACTION } : { action: TAB_RENAME_ACTION, name });
  } finally { busy = false; }
  if (!answer) { announce(`The ${what} was not renamed.`); return false; }
  announce(name === null ? "Tab name reset." : `${group ? "Group" : "Tab"} renamed to “${name}”.`);
  return true;
}

function RenameTabDialog({ ask }: { ask: RenameTabAsk }) {
  const group = ask.groupId !== undefined;
  const live = liveTab(ask.key, group);
  const groupChanged = group && live?.group?.id !== ask.groupId;
  const max = group ? GROUP_NAME_MAX : undefined;
  const [typed, setTyped] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Closes only this dialog: a late answer for a dialog that was cancelled must not close a newer one.
  const close = () => { if (renameTabAsk.peek() === ask) renameTabAsk.value = null; };
  // A tab that went private, agent-owned or away takes the dialog with it.
  useEffect(() => { if (!live) close(); }, [live]);
  // Prefilled and selected, so typing replaces the title.
  useEffect(() => { box.current?.querySelector<HTMLInputElement>("input")?.select(); }, []);
  if (!live) return null;
  const name = typed ?? ask.current;
  const send = async (to: string | null) => {
    setErr(""); setSending(true);
    const ok = await renameTab(ask, to);
    setSending(false);
    if (ok) close();
  };
  const save = () => {
    if (groupChanged) return;
    const clean = cleanTabName(name, max);
    if (typed === null || clean === cleanTabName(ask.current, max)) { close(); return; }
    if (!clean) { setErr(group ? "Give the group a name." : hasCustomName(live) ? "Give the tab a name, or use Reset name." : "Give the tab a name."); return; }
    void send(clean);
  };
  return (
    <Dialog title={group ? "Rename group" : "Rename tab"} sub="Only you see this name." width={420} onClose={close}
      footer={<>
        {!group && hasCustomName(live) && <Button kind="ghost" disabled={sending} onClick={() => void send(null)}>Reset name</Button>}
        <Button kind="ghost" onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={sending || groupChanged} onClick={save}>Save</Button>
      </>}>
      <div ref={box}><Field label="Name" value={name} onInput={(v) => { setTyped(v); setErr(""); }} autoFocus onEnter={save} /></div>
      <ErrorNote error={groupChanged ? "This tab moved to another group. Open Rename group again for the group you want." : err} />
    </Dialog>
  );
}

/** Mounted with the window's overlays: the dialog while it is asked for. */
export function RenameTabMount() {
  const ask = renameTabAsk.value;
  return ask ? <RenameTabDialog key={`${ask.groupId === undefined ? "t" : "g:" + ask.groupId}:${ask.key}`} ask={ask} /> : null;
}
