// Labs, Say no to cookie notices (docs/design/cookie-notices.md), in site information: what became of this page's notice, the way to
// see it again, and the switch for this site. Loads with the first site information opened while the lab is on.
import { useEffect, useState } from "preact/hooks";
import { Button, Icon, Toggle } from "@mini/kit";
import { SAID_NO, answeredWords, leftWords } from "../core/noticeText";
import type { Tab } from "../core/types";
import { hostOf } from "../core/url";
import { noticeResults } from "../noticesLab";
import { noticeStore, noticesHere, setNoticesHere, showNotice } from "../notices";
import "./NoticeSection.css";

export function NoticeSection({ tab }: { tab: Pick<Tab, "id" | "url" | "private"> }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const [back, setBack] = useState(false);
  useEffect(() => { setNote(undefined); setBack(false); }, [tab.id, tab.url]);
  const r = noticeResults.value[tab.id], on = noticesHere(tab), host = hostOf(tab.url);
  const left = r?.said === "left" ? leftWords(r.why) : null;
  const n = noticeStore.value.answered;
  const again = async () => {
    setBusy(true); setNote(undefined);
    const no = await showNotice(tab.id);
    setBusy(false);
    if (no) setNote(tab.private ? `${no} A new private tab starts over.` : `${no} “Forget this site” clears its answer, and signs you out there.`);
    else setBack(true);
  };
  const flip = async (v: boolean) => {
    setNote(undefined);
    if (!(await setNoticesHere(tab.id, v))) setNote("Couldn’t keep that for this site.");
  };
  return (
    <div class="notice-sec">
      {r?.said === "no" && <>
        <div class="notice-said"><Icon name="hand" size={14} />{SAID_NO}</div>
        {!back && <Button class="notice-back" size="sm" kind="ghost" busy={busy} disabled={busy} onClick={() => void again()}>Show the notice again</Button>}
      </>}
      {left && <div class="muted notice-note">{left}</div>}
      <div role="status" aria-live="polite" class="muted notice-note">{note ?? (back ? "The site’s own cookie choices are open on the page." : "")}</div>
      <div class="notice-site">
        <span>Say no to cookies here</span>
        <Toggle on={on} label={`Say no to cookie notices on ${host}`} onChange={(v) => void flip(v)} />
      </div>
      {!tab.private && n > 0 && r && <div class="muted notice-note">{answeredWords(n)}</div>}
    </div>
  );
}
