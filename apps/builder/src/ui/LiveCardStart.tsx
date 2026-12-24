// Labs: Live cards for websites. What a card starts from in Builder: the website and what the person wants to see (core/liveCard.ts).
import { useState } from "preact/hooks";
import { Field } from "@mini/kit";
import { MAX_WANT, liveCardTarget, siteAddress, siteIn } from "../core/liveCard";

export function LiveCardStart({ open, onDone }: { open: (target: ReturnType<typeof liveCardTarget>) => void; onDone: () => void }) {
  const [want, setWant] = useState("");
  const [site, setSite] = useState("");
  const [error, setError] = useState<string | undefined>();
  // A website named in the sentence is enough.
  const address = site.trim() || siteIn(want);
  const go = () => {
    const url = siteAddress(address);
    if (!url) { setError(address ? "That is not a web address." : "Say which website."); return; }
    open(liveCardTarget(url, want));
    onDone();
  };
  return (
    <div class="stack">
      <Field label="What do you want to see?" value={want} placeholder="The score and the minute" autoFocus onInput={(v) => { setWant(v.slice(0, MAX_WANT)); setError(undefined); }} onEnter={go} />
      <Field label="Website" value={site} placeholder={siteIn(want) || "scores.example"} error={error} onInput={(v) => { setSite(v); setError(undefined); }} onEnter={go} />
      <p class="muted small">The page opens in the Browser, in the tab you have there if there is one. The agent picks the parts from your words, or you click them, and you see the card before you save it. It shows when you rest the pointer on the site's tab.</p>
      <div class="row-gap"><span class="grow" /><button type="button" class="btn primary" onClick={go}>Open the page</button></div>
    </div>
  );
}
