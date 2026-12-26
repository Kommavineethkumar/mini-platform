// The foods one's own week leaves out: only what the person wrote down. Kept on this computer, by name and without a reason.
import { BusyButton, Button, Dialog, ErrorNote } from "@mini/kit";
import { useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import { flat } from "./dish";
import { FoodsField } from "./NotEatenDialog";
import { readFoods } from "./notEaten";

export function LeaveOutDialog({ was, desk, onClose }: { was: readonly string[]; desk: Desk; onClose: () => void }) {
  const [text, setText] = useState(was.join(", ")), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save(): Promise<void> {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const now = readFoods([text]), has = (all: readonly string[], w: string): boolean => all.some((x) => flat(x) === flat(w));
      const add = now.filter((w) => !has(was, w)), remove = was.filter((w) => !has(now, w));
      if (add.length || remove.length) { const r = await call("cookbook.avoid.change.v1", { add, remove }); await desk.refresh(); desk.tell(r.message, r.undo); }
      onClose();
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="Foods to leave out" width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <FoodsField label="Leave out" text={text} hint="With commas between. It is not shared with a team." onText={(t) => { setText(t); setError(""); }} />
        <p class="muted small">Dishes with these are not picked for your week. Mini goes by the words in a dish and can miss some, so check the labels when it matters.</p>
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
