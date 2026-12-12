// Look again (Labs), forget one page (browse.html#look-again): in the site panel (the address's own button), what Mini kept of the
// page in front, in this tab's profile, with "Forget this page" (asked once more, since it can't be undone) and "Never keep this
// site". Shown only with the switch on, in a tab that is neither private nor the Agent's, and only while this device keeps a copy of
// the page: one local read when the panel opens, never a request to the site. The words are core/lookAgainForgetPage.ts; the
// forget itself is src/lookAgain.ts `forgetKeptPage`.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mayKeep, normalisePageUrl, siteOf } from "../core/lookAgain";
import { FORGET_PAGE_PROBLEM, FORGOT_PAGE_TEXT, NEVER_SITE_PROBLEM, forgetPageQuestion, keptPageFacts, keptPageLine, type KeptPageFacts } from "../core/lookAgainForgetPage";
import { forgetKeptPage, keptPages, lookAgainOn, neverHosts, neverKeepSite, snapshots } from "../lookAgain";
import { tabs } from "../state";

type PanelTab = { id: string; url: string; private: boolean; agent: boolean; profile?: string };

/** The page the question was asked about: a press only forgets that page, in that profile. */
interface Asked { url: string; profile: string }

export function LookAgainPage({ tab, now = Date.now, onDone }: { tab: PanelTab; now?: () => number; onDone?: () => void }) {
  const on = lookAgainOn.value;
  const url = normalisePageUrl(tab.url);
  const profile = tab.profile ?? "";
  const allowed = on && !tab.private && !tab.agent && !!url && mayKeep(tab, true, neverHosts.value);
  // A reading kept while the panel is open (the 2.5 s after a load) brings the section in.
  const keptNow = keptPages.value[tab.id];
  const [facts, setFacts] = useState<KeptPageFacts | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"" | "done" | "problem" | "never-problem">("");
  const [round, setRound] = useState(0);
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    setAsked(null);
    if (!allowed || !url) { setFacts(null); return; }
    let live = true;
    snapshots().read(url, tab.profile).then(
      (s) => { if (live) setFacts(keptPageFacts(s)); },
      () => { if (live) setFacts(null); },
    );
    return () => { live = false; };
  }, [allowed, url, profile, keptNow?.url, round]);
  // Another page, profile or the switch: what was said about the last one goes.
  useEffect(() => { setNote(""); }, [url, profile, on]);

  if (!on || tab.private || tab.agent) return null;
  if (!facts && !note) return null;

  const stillAsked = (a: Asked): boolean => {
    const t = tabs.peek().tabs.find((x) => x.id === tab.id);
    return !!t && lookAgainOn.peek() && normalisePageUrl(t.url) === a.url && (t.profile ?? "") === a.profile;
  };
  const forget = async () => {
    const a = asked;
    if (!a || working.current) return;
    if (!stillAsked(a)) { setAsked(null); setRound((r) => r + 1); return; }
    working.current = true;
    setBusy(true);
    try {
      await forgetKeptPage(tab.id);
      if (mounted.current) { setNote("done"); setFacts(null); }
    } catch {
      if (mounted.current) setNote("problem");
    } finally {
      working.current = false;
      if (mounted.current) { setBusy(false); setAsked(null); setRound((r) => r + 1); }
    }
  };
  const never = async () => {
    if (working.current || !siteOf(tab.url)) return;
    working.current = true;
    setBusy(true);
    try { await neverKeepSite(tab.id, tab.url); onDone?.(); }
    catch { if (mounted.current) setNote("never-problem"); }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  };
  const site = siteOf(tab.url);

  return (
    <section class="la-page" aria-label="Look again">
      <div class="sec-title la-page-title">Look again</div>
      {facts && <span class="la-page-t">{keptPageLine(facts, now())}</span>}
      {facts && (asked
        ? <fieldset class="la-page-ask" aria-label="Forget this page">
            <span class="la-page-q">{forgetPageQuestion(facts)}</span>
            <span class="la-page-acts">
              <Button size="sm" kind="danger" disabled={busy} onClick={() => void forget()}>Forget</Button>
              <Button size="sm" disabled={busy} onClick={() => setAsked(null)}>Cancel</Button>
            </span>
          </fieldset>
        : <span class="la-page-acts">
            <Button size="sm" kind="ghost" icon="trash" disabled={busy}
              title="Mini forgets the text it kept of this page. It keeps a fresh copy the next time you open it."
              onClick={() => { if (url) { setNote(""); setAsked({ url, profile }); } }}>Forget this page</Button>
            {site && <Button size="sm" kind="ghost" icon="eyeoff" disabled={busy}
              title={`Mini stops keeping the text of pages from ${site} and forgets what it kept`}
              onClick={() => void never()}>Never keep this site</Button>}
          </span>)}
      {note === "done" && <span class="la-page-note" role="status">{FORGOT_PAGE_TEXT}</span>}
      {note === "problem" && <span class="la-page-note" role="alert">{FORGET_PAGE_PROBLEM}</span>}
      {note === "never-problem" && <span class="la-page-note" role="alert">{NEVER_SITE_PROBLEM}</span>}
    </section>
  );
}
