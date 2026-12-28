// What one app made with Mini may send to this person's inbox (state/inboxApps.ts keeps it). It is opened from a row of the inbox, from
// the app's own menu, from the command bar and from Settings, so there is one window with one set of words for the choice.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Radio } from "@mini/kit";
import { choosingApp, followed, levelAt, setLevel } from "../state/inboxApps";
import { APP_LEVELS, levelLine } from "../state/inboxAppsWords";
import type { Level } from "../state/inboxAppsLogic";
import { contexts, toast } from "../state/store";
import "./inboxApp.css";

const close = (): void => { choosingApp.value = null; };

export function InboxAppDialog() {
  const at = choosingApp.value;
  return at ? <Choose key={`${at.account} ${at.org} ${at.app}`} at={at} /> : null;
}

function Choose({ at }: { at: NonNullable<typeof choosingApp.value> }) {
  const now = levelAt(at), [pick, setPick] = useState<Level>(now), [busy, setBusy] = useState(false);
  /** False only for an app that was looked at and shares nothing: there is no "everything" to send. */
  const [shares, setShares] = useState(true);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    followed(at.app).then((f) => { if (live.current) setShares(!!f); }, () => {});
    return () => { live.current = false; };
  }, []);
  const org = contexts.value?.accounts.find((a) => a.id === at.account)?.orgs.find((o) => o.id === at.org)?.name;
  const save = async () => {
    if (busy) return;
    if (pick !== now) {
      setBusy(true);
      // The store says what went wrong, in a notice.
      if (!await setLevel(at, pick)) { if (live.current) setBusy(false); return; }
      toast(levelLine(at.name, pick), { icon: "bell" });
    }
    if (live.current) close();
  };
  return (
    <Dialog width={420} title={`What ${at.name} sends you`} sub={`To your inbox${org ? ` for ${org}` : ""}, on this computer. Only you see this choice.`} onClose={close} footer={<>
      <Button onClick={close} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
    </>}>
      <fieldset class="inbox-app-set" disabled={busy}>
        <legend class="lbl">Send me</legend>
        {APP_LEVELS.map((l) => {
          const none = l.id === "all" && !shares && pick !== "all";
          return <Radio key={l.id} name="inbox-app-level" checked={pick === l.id} disabled={busy || none} label={l.label} sub={none ? "This app shares nothing with your team yet." : l.sub} onChange={() => setPick(l.id)} />;
        })}
      </fieldset>
    </Dialog>
  );
}
