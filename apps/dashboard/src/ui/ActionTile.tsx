// A pinned action on the Dashboard (AK8): a tile with one button. Pressing it runs the action as whoever is looking at this Dashboard,
// so on a team layout each member runs it with their own permissions. A destructive action asks every time (ConfirmTile).
import { useEffect, useId } from "preact/hooks";
import { Button, Dialog, Icon } from "@mini/kit";
import type { Instance } from "../core/types";
import { useStore } from "./ctx";
import { tileMarks } from "./pastedTile";

export function ActionTileView({ inst }: { inst: Instance }) {
  const store = useStore();
  const ownerId = useId();
  const action = inst.ref.t === "action" ? inst.ref.action : undefined, apps = store.decls.value;
  useEffect(() => { if (action) void store.loadPinnedDefs(); }, [action, apps]);
  if (inst.ref.t !== "action") return null;
  const t = inst.ref;
  const ran = store.ran.value[inst.id];
  const appName = apps.find((d) => d.appId === t.app)?.appName ?? t.app.split(".").pop() ?? t.app;
  // What it does, in its app's own words: beside a label that says something else, and in place of one that is only the action's id.
  const known = store.pinnedDefs.value[t.action], title = known && (!known.appId || known.appId === t.app) ? known.title : "";
  const label = title && t.label === t.action ? title : t.label;
  // A pasted line's marks, drawn when the shell says so (pastedTile.ts): only rings, never a press of this button.
  const marks = tileMarks.value[inst.id];
  return (
    // `data-call-tile`: Copy as call (labs.copycall, copyCall.tsx) finds this tile's button and writes the line it runs.
    <div class="act-tile" data-call-tile={inst.id} data-pasted-hand={marks?.hand} data-pasted-perform={marks?.perform} data-pasted-press={marks?.press}>
      <Button icon="zap" describedBy={ownerId} disabled={ran?.text === "Running" || inst.id === "preview"} onClick={() => void store.pressTile(inst.id)}>{label}</Button>
      <div id={ownerId} class="muted act-sub">{title && title !== label ? `${appName}: ${title}` : appName}</div>
      <div class={`act-ran${ran && !ran.ok ? " bad-t" : ""}`} role="status" aria-live="polite">{ran ? <>{ran.ok ? <Icon name="check" size={12} /> : <Icon name="warn" size={12} />} {ran.text}</> : null}</div>
    </div>
  );
}

/** Asks before a destructive pinned action runs; it is asked at every press, with no "don't ask again". */
export function ConfirmTile() {
  const store = useStore();
  const c = store.confirming.value;
  if (!c) return null;
  const retire = () => {
    if (store.confirming.value !== c) return false;
    store.confirming.value = null;
    return true;
  };
  return (
    <Dialog title={`${c.label}?`} sub="This cannot be undone." width={440} onClose={retire}
      footer={<><Button onClick={retire}>Cancel</Button><Button kind="danger" onClick={() => { if (store.confirming.value === c) void store.runTile(c); }}>{c.label}</Button></>}>
      <p class="muted">{c.body}</p>
    </Dialog>
  );
}
