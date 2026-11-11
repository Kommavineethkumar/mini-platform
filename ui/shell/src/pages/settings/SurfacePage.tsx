// An app's page inside Settings (a `settings-page` surface, CONTRACT § 3.14, AK7): the app's own view, drawn in the Settings
// layout instead of its own window. The frame holds a token claimed for this surface, so it can use what the surface lists
// and nothing more, though the app itself may have more.
import { useEffect, useState } from "preact/hooks";
import type { ComponentType } from "preact";
import { appById } from "../../state/store";
import type { Placed } from "../../state/surfaces";
import "./surfacePage.css";

export function surfaceItemId(p: { appId: string; surface: { id: string } }): string {
  return `settings:${p.appId}:${p.surface.id}`;
}

type Frame = typeof import("../../frame/AppFrame")["AppFrame"];

/** The frame component, loaded on first use: the Settings pages must not pull the frame layer (and its bridge) in at import time. */
function useFrame(): ComponentType<Parameters<Frame>[0]> | null {
  const [Frame, set] = useState<{ c: Frame } | null>(null);
  useEffect(() => { let on = true; void import("../../frame/AppFrame").then((m) => { if (on) set({ c: m.AppFrame }); }); return () => { on = false; }; }, []);
  return Frame?.c ?? null;
}

export function SurfacePage({ page, height }: { page: Placed; height?: number }) {
  const AppFrame = useFrame();
  const app = appById.value.get(page.appId);
  const view = page.surface.view;
  if (!app || !app.enabled || !view) return <div class="muted" style={{ fontSize: "var(--fs-body)" }}>{page.appName} is not available.</div>;
  const item = { id: surfaceItemId(page), appId: page.appId, viewId: view, slot: "pane" as const };
  return (
    <div class="surface-page" data-testid="surface-page" data-surface={`${page.appId}/${page.surface.id}`} style={height ? { height } : undefined}>
      {AppFrame && <AppFrame item={item} app={app} slotOverride="settings-page" surface={page.surface.id} />}
    </div>
  );
}
