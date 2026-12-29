// Over an open app that someone made in Builder: a newer version is there to take, or came while they were typing and waits for them
// (docs/design/builder-updates.md, "Getting the new version"). The icon beside the app's name offers the same update, but a person at
// work in the app doesn't look there, and two versions of one shared app are best not used side by side for long.
import { useEffect } from "preact/hooks";
import { signal } from "@preact/signals";
import { Button, Icon } from "@mini/kit";
import type { ShellApp } from "../api/client";
import { sharedFromBuilder } from "../state/builderHook";
import { heldUpdates, openNow, setOpenNow } from "../state/updateHold";
import { offerFor, startUpdate, updatingApps, wireUpdates } from "../state/updates";
import { newLines, showsUpdate } from "../state/updatesModel";
import { FrameSays } from "./FrameSays";

/** App id → the version somebody put off, until Mini starts again or a newer one comes. */
const later = signal<Readonly<Record<string, string>>>({});

export function FrameUpdate({ id, app }: { id: string; app: ShellApp }) {
  const made = sharedFromBuilder(app);
  useEffect(() => { if (made) wireUpdates(); }, [made]);
  const name = app.manifest.name;
  if (heldUpdates.value.has(id) && !openNow.value.has(id)) {
    return (
      <FrameSays class="mini-toast frame-fault frame-update frame-held" role="status">
        <span class="ti"><Icon name="update" size={15} /></span>
        <span class="tt"><span class="tl">A newer version of {name} is ready</span><span class="ts">It opens when you finish what you are writing.</span></span>
        <span class="ta"><Button size="sm" title="What you are writing is not kept" onClick={() => setOpenNow(id)}>Open it now</Button></span>
      </FrameSays>
    );
  }
  const offer = made ? offerFor(app.id) : undefined;
  if (!showsUpdate(offer) || later.value[app.id] === offer.to) return null;
  const busy = updatingApps.value.has(app.id), asks = offer.added.length > 0, news = newLines(offer.whatsNew);
  return (
    <FrameSays class="mini-toast frame-fault frame-update" role="status">
      <span class="ti"><Icon name="update" size={15} /></span>
      <span class="tt">
        <span class="tl">A newer version of {name} is here</span>
        {app.nameBefore && <span class="ts">It was called {app.nameBefore} until now.</span>}
        {news.map((line) => <span key={line} class="ts">{line}</span>)}
        <span class="ts">{asks ? "It asks for more access, so you see what first." : "What everyone put in stays."}</span>
      </span>
      <span class="ta"><Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => { void startUpdate(app.id, offer); }}>{asks ? "Review" : "Update"}</Button></span>
      <button type="button" class="ib tx" aria-label="Later" title="Later" onClick={() => { later.value = { ...later.peek(), [app.id]: offer.to }; }}><Icon name="x" size={13} /></button>
    </FrameSays>
  );
}
