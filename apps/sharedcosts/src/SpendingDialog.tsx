// The group's switch for Spending, with what it does and what it leaves out.
import { BusyButton, Button, Dialog, ErrorNote, SettingRow, Toggle } from "@mini/kit";
import { useState } from "preact/hooks";
import { dayInWords } from "./days";
import { type Desk, type GroupFull, messageOf } from "./shared";
import { useSaving } from "./useSaving";

export function SpendingDialog({ desk, group: g, onSave, onClose }: { desk: Desk; group: GroupFull; onSave: (on: boolean) => Promise<void>; onClose: () => void }) {
  const { spending, today } = desk, was = !!g.intoSpending, blocked = !(spending.there && spending.ready);
  const [on, setOn] = useState(was), [error, setError] = useState<string | null>(null), { busy, begin, end } = useSaving();
  async function save(): Promise<void> {
    if (on === was) { onClose(); return; }
    if (!begin()) return;
    try { await onSave(on); } catch (e) { setError(messageOf(e)); end(); }
  }
  const why = spending.there ? spending.why : "Spending is not here now, so your shares wait.";
  return (
    <Dialog title="My shares in Spending" sub={g.name} width={420} onClose={onClose} footer={blocked && !was ? <Button kind="primary" onClick={onClose}>Done</Button> : <><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <div class="fields">
        <ErrorNote error={error} />
        {blocked && <p>{why}</p>}
        {(!blocked || was) && <SettingRow first title="Write my shares into Spending" sub={g.intoSpending && g.intoSpending !== today ? `For costs since ${dayInWords(g.intoSpending, today)}, whoever paid` : "For costs from today, whoever paid"} control={<Toggle on={on} onChange={setOn} label="Write my shares into Spending" />} />}
        {!blocked && <p class="muted">An earlier cost can be added from its own menu. Payments to settle are not written, since your shares are counted already.{g.shared && " The others in this group do not see any of this."}</p>}
      </div>
    </Dialog>
  );
}
