// Find pages by what they said (Labs, `labsPageWords`; docs/design/find-by-words.md), in Site information: whether Mini keeps this
// page's words, why not when it doesn't, and the two ways to say no: this page, or this site. Never on a private or an Agent's tab.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { LeftOut } from "../core/pageWordsKeep";
import type { Tab } from "../core/types";
import { forgetThisPage, keepWordsAgain, neverKeepWords, wordsOfPage, wordsRound, type PageWordsState } from "../pageWords";
import { mayRead, pageWordsOn } from "../pageWordsLab";
import { focusFell } from "./focusFell";
import "./PageWords.css";

const WHY: Record<LeftOut, (site: string) => string> = {
  mine: (s) => `Mini keeps no words from ${s}, because you said so.`,
  "signed-in": (s) => `Mini keeps no words from ${s}, because you signed in there.`,
  "private-kind": () => "Mini keeps no words from this page: it may be a sign-in, mail, bank, health or account page.",
  near: () => "Mini keeps no words from pages on this computer or your own network.",
  results: () => "Mini keeps no words from search results.",
  secret: () => "Mini keeps no words from this page: its address holds a key or a password.",
  "no-copy": () => "Mini keeps no words from this page: the site asks for no copies.",
  box: () => "Mini keeps no words from this page: it asks for a password, a code or a card.",
  personal: () => "Mini keeps no words from this page: it may be about you.",
  short: () => "Mini keeps no words from this page: it has too little text.",
};

const word = (t: number) => {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString()
    ? `today at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : `on ${d.toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
};
const said = (s: PageWordsState): string => s.state === "kept" ? `Mini keeps this page’s words on this device, so History can find it by them. Read ${word(s.seen)}.`
  : s.state === "forgotten" ? "Mini forgot this page’s words. It keeps them again the next time you open and read it."
    : s.state === "soon" ? "Mini keeps this page’s words once you have read it for a moment."
      : WHY[s.why](s.site);

type PanelTab = Pick<Tab, "id" | "url" | "profile" | "private" | "agent">;

export function PageWordsSection({ tab }: { tab: PanelTab }) {
  if (!pageWordsOn.value || !mayRead(tab)) return null;
  return <Inside key={JSON.stringify([tab.id, tab.url, tab.profile])} tab={tab} />;
}

function Inside({ tab }: { tab: PanelTab }) {
  const [is, setIs] = useState<PageWordsState | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const round = wordsRound.value, box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    wordsOfPage(tab).then((s) => { if (live) setIs(s); }, () => { if (live) setProblem("Mini couldn’t check what it keeps of this page."); });
    return () => { live = false; };
  }, [round]);
  // A button that did its work goes away: the keyboard stays in this part.
  useEffect(() => { if (is && focusFell()) box.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }); }, [is]);
  if (!is && !problem) return null;
  const run = (fn: () => Promise<unknown>) => () => {
    if (busy) return;
    setBusy(true); setProblem("");
    fn().catch(() => setProblem("Mini couldn’t do that. Try again.")).finally(() => setBusy(false));
  };
  const back = is?.state === "left" && (is.why === "mine" || is.why === "signed-in");
  return (
    <div class="pw-site" ref={box}>
      <div class="sec-title">Words on this page</div>
      {is && <span class="pw-t" role="status">{said(is)}</span>}
      {problem && <span class="pw-t" role="alert">{problem}</span>}
      {is && (is.state !== "left" || back) && <span class="pw-site-acts">
        {is.state === "kept" && <Button size="sm" kind="ghost" disabled={busy} onClick={run(() => forgetThisPage(tab))}>Forget this page</Button>}
        {back ? <Button size="sm" kind="ghost" disabled={busy} onClick={run(() => keepWordsAgain(tab))}>Keep words from this site</Button>
          : <Button size="sm" kind="ghost" disabled={busy} title="Mini keeps no text from this site and forgets what it kept" onClick={run(() => neverKeepWords(tab))}>Never keep words from this site</Button>}
      </span>}
    </div>
  );
}
