// "Pages you visit", the last part of Watched pages: what changed on a page since the person was last there (Look again, ../lookAgain.ts).
// The rest of the page is about pages Mini checks by itself; this is about pages the person opens themselves, so it asks for no form and
// has no list, only its switch. It keeps the text of pages, so it is off until somebody turns it on, and the row says what is kept, where,
// for how long and what turning it off does. docs/design/page-watch.md, "Pages you visit".
import { useRef, useState } from "preact/hooks";
import { SettingRow, Toggle } from "@mini/kit";
import { lookAgainOn, setLookAgain } from "../lookAgain";
import { mini } from "../mini";

export const VISITED_TITLE = "Show what changed since your last visit";
export const VISITED_OFF = "When you come back to a page, Mini marks what is new. For that it keeps the text of pages you visit, on this device, for 30 days. Private tabs, mail, bank, health and sign-in pages are never kept.";
export const VISITED_ON = "Mini keeps the text of pages you visit, on this device, for 30 days. Turning this off deletes it. History has what is kept and the sites to leave out.";

export function VisitedChanges() {
  const on = lookAgainOn.value, busy = useRef(false);
  // The switch follows the press at once; the setting comes back from the host a moment later.
  const [next, setNext] = useState<boolean | null>(null);
  const change = async (to: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setNext(to);
    try { await setLookAgain(to); }
    catch { mini.ui.toastError("That couldn’t be saved. Try again."); }
    finally { busy.current = false; setNext(null); }
  };
  const shown = next ?? on;
  return (
    <section class="wp-visited" aria-label="Pages you visit">
      <h2 class="sec-title">Pages you visit</h2>
      <SettingRow first title={VISITED_TITLE} sub={shown ? VISITED_ON : VISITED_OFF} control={<Toggle on={shown} label={VISITED_TITLE} onChange={(v) => void change(v)} />} />
    </section>
  );
}
