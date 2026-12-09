// Look again (Labs): "Forget what Mini saw" on the History page. Shown only with the switch on; deletes every page-text snapshot
// after a confirmation that it can't be undone.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { lookAgainOn, snapshots } from "../lookAgain";

export function LookAgainForget() {
  const on = lookAgainOn.value;
  const [count, setCount] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"" | "done" | "problem">("");
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    snapshots().count().then((n) => { if (live) setCount(n); }, () => { if (live) setCount(null); });
    return () => { live = false; };
  }, [on, round]);
  if (!on) return null;

  const pages = count === null ? "the pages you visit" : `${count.toLocaleString()} ${count === 1 ? "page" : "pages"}`;
  const forget = async () => {
    setBusy(true);
    try { await snapshots().forgetAll(); setNote("done"); }
    catch { setNote("problem"); }
    finally { setBusy(false); setConfirm(false); setRound((r) => r + 1); }
  };
  return (
    <section aria-label="Look again" style={{ display: "flex", gap: "var(--sp-25)", alignItems: "center", flexWrap: "wrap" }}>
      <span class="muted" style={{ flex: 1, minWidth: 220 }}>Look again keeps the text of {pages} on this device for up to 30 days, never from private tabs.</span>
      {confirm
        ? <span style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }}>
            <span class="muted">Forget the text of {pages}? This can’t be undone.</span>
            <Button size="sm" kind="danger" disabled={busy} onClick={() => void forget()}>Forget</Button>
            <Button size="sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</Button>
          </span>
        : <Button size="sm" icon="trash" disabled={busy || count === 0} onClick={() => { setNote(""); setConfirm(true); }}>Forget what Mini saw</Button>}
      {note === "done" && <p role="status" style={{ flexBasis: "100%", margin: 0 }}>Mini forgot the text of the pages it saw.</p>}
      {note === "problem" && <p role="alert" style={{ flexBasis: "100%", margin: 0 }}>Browser couldn’t confirm that everything was forgotten. Try again.</p>}
    </section>
  );
}
