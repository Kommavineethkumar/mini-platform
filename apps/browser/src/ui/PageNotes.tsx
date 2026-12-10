import { Button, EmptyPanel, FailureCard } from "@mini/kit";
import { pageFailure, type PageFailureButton } from "../core/pageFailure";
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

/** The first start of an engine that is a program (Chromium) takes a while: say so, instead of showing an empty page. */
export function StartingNote({ engineName }: { engineName: string }) {
  return (
    <PageNote icon="cpu" title={`Starting ${engineName}`}>
      The first start can take up to a minute while the computer checks the engine. This page opens as soon as it is ready.
    </PageNote>
  );
}
