import { useEffect, useState } from "preact/hooks";
import { Banner, Button, EmptyPanel, FailureCard, LinkButton } from "@mini/kit";
import { CRASHED, hostOf, pageFailure, type PageFailureButton, type PageFailureKind } from "../core/pageFailure";
import { policyBlockCard } from "../core/policyBlock";
import type { Blocked } from "../orgPolicy";
import { premendedOn } from "../premended";
import type { Warned } from "../linkWarn";
import { usePageSlow } from "../pageNotOpen";

/** A card over the page area: the page failed to open, or another Browser view holds it. */
export function PageNote({ icon, title, kind, children, action, secondary, also }: { icon: string; /** Which failure it tells of. */ kind?: string; title: string; children?: unknown; action?: { label: string; run(): void }; secondary?: { label: string; run(): void }; also?: { label: string; run(): void } }) {
  return (
    <div class="int page-note" data-failure={kind}>
      <EmptyPanel fill icon={icon} title={title} body={children as any}
        actions={(action || secondary || also) && <>
          {secondary && <Button onClick={secondary.run}>{secondary.label}</Button>}
          {also && <Button onClick={also.run}>{also.label}</Button>}
          {action && <Button kind={secondary ? "primary" : undefined} onClick={action.run}>{action.label}</Button>}
        </>} />
    </div>
  );
}

/**
 * ENG-06: a site rule would open this tab in another engine and the person asked to be asked first. Three answers: open there
 * once (this tab), always open this site there without asking again (saved as the site rule; not offered in a private tab, where
 * nothing is kept), or stay here.
 */
export function EngineAskNote({ host, engineName, privateTab, onOnce, onAlways, onStay }: { host: string; engineName: string; privateTab: boolean; onOnce(): void; onAlways(): void; onStay(): void }) {
  return (
    <PageNote icon="cpu" title={`${host} is set to open in ${engineName}`}
      action={{ label: `Open in ${engineName} once`, run: onOnce }}
      also={privateTab ? undefined : { label: `Always open this site in ${engineName}`, run: onAlways }}
      secondary={{ label: "Stay here", run: onStay }}>
      You asked for this site to always open there. Cookies come along; some sites may ask you to sign in again.
    </PageNote>
  );
}

/** What an ordinary failure is: the site or the way to it, told by kind. Anything else keeps the words it came with. */
const ORDINARY: ReadonlySet<PageFailureKind> = new Set<PageFailureKind>(["youStopped", "dns", "offline", "interrupted", "refused", "timeout", "reset", "cert", "tls", "proxy", "redirects", "blocked", "invalid"]);

const onlineState = () => typeof navigator !== "undefined" && typeof navigator.onLine === "boolean" ? navigator.onLine : undefined;

/** A page that did not open: why, and a way forward. When an engine other than Built-in could not open it, Built-in is offered for this tab.
 *  With Pre-mended on (the shell's word, premended.ts), the three-part card instead: what happened, what is safe, the one thing
 *  to do (core/pageFailure.ts). Its buttons are the same two ways forward, each only on a press. */
export function FailedNote({ failed, engineName, offerBuiltIn, onRetry, onBuiltIn, onEditAddress, url, crashedAgain }: { /** Puts the keyboard on the address, selected. */ onEditAddress?(): void; failed: string; engineName?: string; offerBuiltIn: boolean; onRetry(): void; onBuiltIn(): void; url?: string; crashedAgain?: boolean }) {
  const recoveryCard = premendedOn.value;
  const [online, setOnline] = useState(onlineState);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => setOnline(onlineState());
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    refresh();
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, []);
  const f = pageFailure({ failed, url, engineName, offerBuiltIn, crashedAgain, online });
  const editAddress = onEditAddress && ORDINARY.has(f.kind) ? { label: "Edit address", run: onEditAddress } : undefined;
  if (recoveryCard) {
    const run = (b: PageFailureButton) => ({ label: b.label, icon: b.fix === "builtin" ? undefined : "refresh", onClick: b.fix === "builtin" ? onBuiltIn : onRetry });
    return (
      <div class="int page-note premended" data-failure={f.kind}>
        <FailureCard class="mini-error-card" title={f.title} happened={f.happened} safe={f.safe} todo={f.todo} tone={f.tone} level={2}
          action={f.action && run(f.action)} secondary={f.secondary && run(f.secondary)} actions={editAddress && <LinkButton tone="muted" onClick={editAddress.run}>{editAddress.label}</LinkButton>} details={f.details} />
      </div>
    );
  }
  if (failed === CRASHED) {
    // A crash is never "could not open": say what happened in the crash card's own words, with its Reload.
    const crash = pageFailure({ failed, url, engineName, crashedAgain });
    return (
      <PageNote icon="warn" title={crash.title} action={{ label: crash.action?.label ?? "Reload", run: onRetry }}>
        {crash.happened}
      </PageNote>
    );
  }
  if (ORDINARY.has(f.kind)) {
    const builtIn = f.secondary?.fix === "builtin" ? { label: f.secondary.label, run: onBuiltIn } : undefined;
    return (
      <PageNote icon={f.kind === "cert" ? "shield" : f.kind === "offline" ? "cloudoff" : "warn"} title={f.title} kind={f.kind}
        action={f.action ? { label: f.action.label, run: onRetry } : editAddress} secondary={f.action ? editAddress : undefined} also={builtIn}>
        <span class="pn-say">{f.happened}</span> <span class="pn-say">{f.todo}</span>
        {f.details && <details class="pn-why"><summary>Technical details</summary><code>{f.details}</code></details>}
      </PageNote>
    );
  }
  return (
    <PageNote icon="warn" title={engineName ? `${engineName} could not open this page` : "This page didn't open"}
      action={{ label: "Try again", run: onRetry }} secondary={offerBuiltIn ? { label: "Open in Built-in", run: onBuiltIn } : undefined}>
      {failed}{offerBuiltIn ? " Settings › Advanced › Browser engine can switch every tab back to Built-in." : ""}
    </PageNote>
  );
}

/** The site has not answered for a while: a line above the page says so, with the two things to do about it. The page still opens if the answer comes. */
export function SlowNote({ tabId, url, onRetry, onStop }: { tabId: string; url: string; onRetry(): void; onStop(): void }) {
  if (!usePageSlow(tabId)) return null;
  return (
    <Banner class="br-note" layout="bleed" role="status" icon="clock"
      action={<><Button size="sm" onClick={onRetry}>Try again</Button><Button size="sm" kind="ghost" onClick={onStop}>Stop</Button></>}>
      {hostOf(url) ?? "This page"} is taking a long time to open.
    </Banner>
  );
}

/** A tab the organisation's policy stopped (orgPolicy.ts): who decided, and the https address when that is allowed.
 *  With Pre-mended on (STA-08), the three-part card instead: whose policy and its area, what is safe only where it holds,
 *  and the one thing to do (core/policyBlock.ts). Its only button is the one the card already had, Open the https address,
 *  only on a press; a blocked site or a site the agent may not work on gets none. */
export function BlockedNote({ blocked, agent, onOpen }: { blocked: Blocked; agent: boolean; onOpen(url: string): void }) {
  if (premendedOn.value) {
    const c = policyBlockCard(blocked, { agent });
    const a = c.action;
    return (
      <div class="int page-note premended" data-blocked={c.why}>
        <FailureCard class="mini-error-card" title={c.title} happened={c.happened} safe={c.safe} todo={c.todo} tone="blocked" icon="shield" level={2}
          action={a && { label: a.label, onClick: () => onOpen(a.url) }} details={c.details} />
      </div>
    );
  }
  const upgrade = blocked.upgrade;
  return (
    <PageNote icon="shield" title={blocked.title}
      action={upgrade ? { label: "Open the https address", run: () => onOpen(upgrade) } : undefined}>
      {blocked.text} {agent ? "The agent was told." : "If you need this site, ask your administrator."}
    </PageNote>
  );
}

/** An address the Browser holds on before opening (linkWarn.ts): what it saw in plain words, never the engine's. Go back is the way
 *  out; Open anyway is the person's choice for this tab only. An agent gets no Open anyway: only the person opens such an address. */
const LINK_WHY: Record<Warned["why"], string> = {
  mixed_script: "The address mixes letters from different alphabets, a common way to pass one site off as another.",
  brand_in_host: "The address uses the name of another site but belongs to someone else.",
  ip_login: "The address is a bare number, not a name, and it asks you to sign in.",
  known_bad: "This address is on a short list of sites known to be harmful.",
};
export function LinkWarnNote({ warned, agent, onBack, onOpenAnyway }: { warned: Warned; agent: boolean; onBack(): void; onOpenAnyway(): void }) {
  return (
    <PageNote icon="shield" title="This address may be a fake"
      action={{ label: "Go back", run: onBack }} secondary={agent ? undefined : { label: "Open anyway", run: onOpenAnyway }}>
      {LINK_WHY[warned.why]} Nothing was sent to {warned.shown}.{agent ? " Only you can open it anyway." : ""}
    </PageNote>
  );
}

/** The first start of an engine that is a program (Chromium) takes a while: say so, instead of showing an empty page. */
export function StartingNote({ engineName }: { engineName: string }) {
  return (
    <PageNote icon="cpu" title={`Starting ${engineName}`}>
      The first start can take up to a minute while the computer checks the engine. This page opens as soon as it is ready.
    </PageNote>
  );
}
