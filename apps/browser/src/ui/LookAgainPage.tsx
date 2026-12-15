// Look again (Labs), forget one page (browse.html#look-again): in the site panel (the address's own button), what Mini kept of the
// page in front, in this tab's profile, with "Forget this page" (asked once more, since it can't be undone) and "Never keep this
// site". Shown only with the switch on, in a tab that is neither private nor the Agent's, and only while this device keeps a copy of
// the page or the local read fails: one local read when the panel opens, never a request to the site. The words are core/lookAgainForgetPage.ts; the
// forget itself is src/lookAgain.ts `forgetKeptPage`.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mayKeep, normalisePageUrl, siteOf } from "../core/lookAgain";
import { FORGET_PAGE_PROBLEM, FORGOT_PAGE_TEXT, NEVER_SITE_PROBLEM, forgetPageQuestion, keptPageFacts, keptPageLine, type KeptPageFacts } from "../core/lookAgainForgetPage";
import { forgetKeptPage, keptPages, lookAgainOn, neverHosts, neverKeepSite, snapshots } from "../lookAgain";
import { tabs } from "../state";

type PanelTab = { id: string; url: string; private: boolean; agent: boolean; profile?: string };

/** The page the question was asked about: a press only forgets that page, in that profile. */
interface Asked { url: string; profile: string }

type PageProps = { tab: PanelTab; now?: () => number; onDone?: () => void };

export function LookAgainPage(props: PageProps) {
  const { tab } = props;
  const url = normalisePageUrl(tab.url);
  if (!lookAgainOn.value || tab.private || tab.agent || !url) return null;
  // The panel can stay open during navigation, but its facts, confirmation and result belong to one page.
  return <KeptPage key={JSON.stringify([tab.id, url, tab.profile ?? ""])} {...props} url={url} />;
}

function KeptPage({ tab, url, now = Date.now, onDone }: PageProps & { url: string }) {
  const profile = tab.profile ?? "";
  const allowed = mayKeep(tab, true, neverHosts.value);
  // A reading kept while the panel is open (the 2.5 s after a load) brings the section in.
  const keptNow = keptPages.value[tab.id];
  const [facts, setFacts] = useState<KeptPageFacts | null>(null);
  const [asked, paintAsked] = useState<Asked | null>(null);
  const activeAsk = useRef<Asked | null>(null);
  const setAsked = (next: Asked | null) => {
    activeAsk.current = next;
    paintAsked(next);
  };
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"" | "done" | "problem" | "never-problem">("");
  const [round, setRound] = useState(0);
  const [readState, setReadState] = useState<"failed" | "retrying" | "empty" | null>(null);
  const retryingRead = useRef(false);
  const readFocus = useRef<HTMLButtonElement>();
  const recoveredFocus = useRef<HTMLButtonElement>();
  const keptSummary = useRef<HTMLSpanElement>(null);
  const working = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => () => { mounted.current = false; activeAsk.current = null; }, []);
  useEffect(() => {
    setAsked(null);
    if (!allowed || !url) { setFacts(null); setReadState(null); retryingRead.current = false; return; }
    let live = true;
    const deliberateRetry = retryingRead.current;
    const finishRead = (next: KeptPageFacts | null, state: "failed" | null) => {
      if (!live) return;
      retryingRead.current = false;
      const retry = readFocus.current;
      readFocus.current = undefined;
      const empty = deliberateRetry && !state && !next && tabs.peek().activeId === tab.id && stillAsked({ url, profile });
      recoveredFocus.current = (next || empty) && retry && document.activeElement === retry ? retry : undefined;
      setFacts(next);
      setReadState(empty ? "empty" : state);
    };
    snapshots().read(url, tab.profile).then(
      (s) => finishRead(keptPageFacts(s), null),
      () => finishRead(null, "failed"),
    );
    return () => { live = false; };
  }, [allowed, url, profile, keptNow?.url, round]);
  const stillAsked = (a: Asked): boolean => {
    const t = tabs.peek().tabs.find((x) => x.id === tab.id);
    return !!t && !t.private && !t.agent && lookAgainOn.peek() && normalisePageUrl(t.url) === a.url && (t.profile ?? "") === a.profile;
  };
  const section = useRef<HTMLElement>(null);
  const questionId = useId();
  const focusMove = useRef<{ from: HTMLButtonElement; to: "cancel" | "opener"; review: Asked }>();
  const moveAfterReview = (from: EventTarget | null, to: "cancel" | "opener", review: Asked) => {
    if (from instanceof HTMLButtonElement && from === document.activeElement) focusMove.current = { from, to, review };
  };
  useLayoutEffect(() => {
    const move = focusMove.current;
    focusMove.current = undefined;
    if (!move || (move.to === "cancel" ? asked !== move.review : asked !== null) ||
        tabs.peek().activeId !== tab.id || !stillAsked(move.review)) return;
    const active = document.activeElement;
    if (active !== document.body && active !== move.from) return;
    section.current?.querySelector<HTMLButtonElement>(`.la-page-${move.to}:not(:disabled)`)?.focus();
  }, [asked]);
  useLayoutEffect(() => {
    const retry = recoveredFocus.current;
    recoveredFocus.current = undefined;
    if (!retry || (!facts && readState !== "empty") || tabs.peek().activeId !== tab.id || !stillAsked({ url, profile })) return;
    const active = document.activeElement;
    if (active === retry || active === document.body) keptSummary.current?.focus({ preventScroll: true });
  }, [facts, readState]);
  if (!facts && !note && !readState) return null;

  const retry = (from: EventTarget | null) => {
    if (readState !== "failed" || retryingRead.current || !mounted.current || !allowed || !stillAsked({ url, profile })) return;
    retryingRead.current = true;
    readFocus.current = from instanceof HTMLButtonElement && document.activeElement === from ? from : undefined;
    setReadState("retrying");
    setRound(r => r + 1);
  };
  const forget = async (a: Asked) => {
    if (!mounted.current || activeAsk.current !== a || working.current) return;
    if (tabs.peek().activeId !== tab.id || !stillAsked(a)) { setAsked(null); setRound((r) => r + 1); return; }
    activeAsk.current = null;
    working.current = true;
    setBusy(true);
    try {
      const forgotten = await forgetKeptPage(tab.id);
      if (mounted.current) { setNote(forgotten ? "done" : ""); setFacts(null); }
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
    try { await neverKeepSite(tab.id, tab.url); if (mounted.current) onDone?.(); }
    catch { if (mounted.current) setNote("never-problem"); }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  };
  const site = siteOf(tab.url);

  return (
    <section ref={section} class="la-page" aria-label="Look again">
      <div class="sec-title la-page-title">Look again</div>
      {(readState === "failed" || readState === "retrying") && <>
        {readState === "failed"
          ? <span class="la-page-note" role="alert">Couldn’t check what Mini kept of this page.</span>
          : <span class="la-page-note" role="status">Checking kept text on this device…</span>}
        <Button size="sm" kind="ghost" busy={readState === "retrying"} onClick={e => retry(e.currentTarget)}>Retry kept text check</Button>
      </>}
      {readState === "empty" && allowed && <span ref={keptSummary} tabIndex={-1} class="la-page-note" role="status">No kept text was found for this page on this device.</span>}
      {facts && <span ref={keptSummary} tabIndex={-1} class="la-page-t">{keptPageLine(facts, now())}</span>}
      {facts && (asked
        ? <fieldset class="la-page-ask" aria-label="Forget this page">
            <span id={questionId} class="la-page-q">{forgetPageQuestion(facts)}</span>
            <span class="la-page-acts">
              <Button size="sm" kind="danger" disabled={busy} onClick={() => void forget(asked)}>Forget</Button>
              <Button size="sm" class="la-page-cancel" describedBy={questionId} disabled={busy} onClick={(e) => {
                if (activeAsk.current !== asked) return;
                moveAfterReview(e.currentTarget, "opener", asked);
                setAsked(null);
              }}>Cancel</Button>
            </span>
          </fieldset>
        : <span class="la-page-acts">
            <Button size="sm" kind="ghost" class="la-page-opener" icon="trash" disabled={busy}
              title="Mini forgets the text it kept of this page. It keeps a fresh copy the next time you open it."
              onClick={(e) => {
                if (!mounted.current || working.current || activeAsk.current || !url) return;
                const review = { url, profile };
                moveAfterReview(e.currentTarget, "cancel", review);
                setNote("");
                setAsked(review);
              }}>Forget this page</Button>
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
