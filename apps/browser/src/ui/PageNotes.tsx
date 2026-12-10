import { Button, EmptyPanel, FailureCard } from "@mini/kit";
import { pageFailure, type PageFailureButton } from "../core/pageFailure";
import { policyBlockCard } from "../core/policyBlock";
import type { Blocked } from "../orgPolicy";
import { premendedOn } from "../premended";

/** A card over the page area: the page failed to open, or another Browser view holds it. */
export function PageNote({ icon, title, children, action, secondary }: { icon: string; title: string; children?: unknown; action?: { label: string; run(): void }; secondary?: { label: string; run(): void } }) {
  return (
    <div class="int page-note">
      <EmptyPanel fill icon={icon} title={title} body={children as any}
        actions={(action || secondary) && <>
          {secondary && <Button onClick={secondary.run}>{secondary.label}</Button>}
          {action && <Button kind={secondary ? "primary" : undefined} onClick={action.run}>{action.label}</Button>}
        </>} />
    </div>
  );
}

/** A page that did not open: why, and a way forward. When an engine other than Built-in could not open it, Built-in is offered for this tab.
 *  With Pre-mended on (the shell's word, premended.ts), the three-part card instead: what happened, what is safe, the one thing
 *  to do (core/pageFailure.ts). Its buttons are the same two ways forward, each only on a press. */
export function FailedNote({ failed, engineName, offerBuiltIn, onRetry, onBuiltIn, url, crashedAgain }: { failed: string; engineName?: string; offerBuiltIn: boolean; onRetry(): void; onBuiltIn(): void; url?: string; crashedAgain?: boolean }) {
  if (premendedOn.value) {
    const online = typeof navigator !== "undefined" && typeof navigator.onLine === "boolean" ? navigator.onLine : undefined;
    const f = pageFailure({ failed, url, engineName, offerBuiltIn, crashedAgain, online });
    const run = (b: PageFailureButton) => ({ label: b.label, icon: b.fix === "builtin" ? undefined : "refresh", onClick: b.fix === "builtin" ? onBuiltIn : onRetry });
    return (
      <div class="int page-note premended" data-failure={f.kind}>
        <FailureCard class="mini-error-card" title={f.title} happened={f.happened} safe={f.safe} todo={f.todo} tone={f.tone} level={2}
          action={f.action && run(f.action)} secondary={f.secondary && run(f.secondary)} details={f.details} />
      </div>
    );
  }
  return (
    <PageNote icon="warn" title={engineName ? `${engineName} could not open this page` : "This page didn't open"}
      action={{ label: "Try again", run: onRetry }} secondary={offerBuiltIn ? { label: "Open in Built-in", run: onBuiltIn } : undefined}>
      {failed}{offerBuiltIn ? " Settings › Browser engine can switch every tab back to Built-in." : ""}
    </PageNote>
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

/** The first start of an engine that is a program (Chromium) takes a while: say so, instead of showing an empty page. */
export function StartingNote({ engineName }: { engineName: string }) {
  return (
    <PageNote icon="cpu" title={`Starting ${engineName}`}>
      The first start can take up to a minute while the computer checks the engine. This page opens as soon as it is ready.
    </PageNote>
  );
}
