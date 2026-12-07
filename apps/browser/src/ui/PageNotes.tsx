import { Button, EmptyPanel } from "@mini/kit";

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

/** A page that did not open: why, and a way forward. When an engine other than Built-in could not open it, Built-in is offered for this tab. */
export function FailedNote({ failed, engineName, offerBuiltIn, onRetry, onBuiltIn }: { failed: string; engineName?: string; offerBuiltIn: boolean; onRetry(): void; onBuiltIn(): void }) {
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
