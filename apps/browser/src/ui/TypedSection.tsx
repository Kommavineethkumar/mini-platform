// Keep what you type (Labs, `labsTyped`; docs/design/typed.md), in Site information: the switch for this site. Off deletes what was
// kept from it, and nothing typed there is read any more.
import { useEffect, useState } from "preact/hooks";
import { Toggle } from "@mini/kit";
import type { Tab } from "../core/types";
import { hostOf } from "../core/url";
import { siteKey } from "../siteLayout";
import { setTypedHere, typedHere, typedKept } from "../typed";
import "./Typed.css";

export function TypedSection({ tab }: { tab: Pick<Tab, "id" | "url"> }) {
  const [note, setNote] = useState("");
  useEffect(() => { setNote(""); }, [tab.id, tab.url]);
  const host = hostOf(tab.url), on = typedHere(tab.url), site = siteKey(tab.url), n = [...typedKept.value.values()].filter((k) => siteKey(k.url) === site).length;
  const flip = async (v: boolean) => {
    const had = n;
    setNote("");
    setNote(!(await setTypedHere(tab.url, v)) ? "Couldn't keep that for this site. Try again." : !v && had ? "What you typed here is deleted." : "");
  };
  return (
    <div class="ty-sec">
      <div class="ty-site"><span>Keep what you type here</span><Toggle on={on} label={`Keep what you type on ${host}`} onChange={(v) => void flip(v)} /></div>
      <div class="ty-note" role="status">{note || (on && n ? `Turning it off deletes ${n === 1 ? "the text" : `the ${n} texts`} kept from this site.` : "")}</div>
    </div>
  );
}
