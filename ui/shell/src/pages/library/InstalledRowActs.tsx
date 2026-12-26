// The end of an Installed row: Open, for an app that has a screen and can run, then a menu with its settings and Uninstall…, which
// opens the app's own Uninstall question and asks what to do with its data; nothing is removed without its press.
import { useState } from "preact/hooks";
import { Button, IconButton, MenuItem, Popover } from "@mini/kit";
import type { ShellApp } from "../../api/client";
import { blockedHostNotice } from "../../state/hostCompatibility";
import { openApp } from "../../state/launcher";

export function InstalledRowActs({ app, onSettings, onRemove, onCollect }: { app: ShellApp; onSettings: (id: string) => void; onRemove: (id: string) => void; onCollect: (at: { x: number; y: number }) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  const name = app.manifest.name;
  const width = 210;
  const opens = app.enabled && !!app.manifest.views?.length && !blockedHostNotice(app);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: not a control; it keeps a press on its buttons from being a press on the row, which opens the app's settings
    <span class="lib-acts" role="presentation" onClick={(e) => e.stopPropagation()}>
      {opens && <Button size="sm" label={`Open ${name}`} onClick={() => openApp(app)}>Open</Button>}
      <IconButton icon="more" label={`More for ${name}`} haspopup="menu" expanded={!!at}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - width), y: r.bottom + 4 }); }} />
      {at && <Popover x={at.x} y={at.y} width={width} label={`Actions for ${name}`} onClose={() => setAt(undefined)}>
        <MenuItem icon="gear" onClick={() => { setAt(undefined); onSettings(app.id); }}>Settings</MenuItem>
        <MenuItem icon="layers" onClick={() => { const spot = at; setAt(undefined); onCollect(spot); }}>Add to a collection…</MenuItem>
        {!app.required && <MenuItem icon="trash" danger onClick={() => { setAt(undefined); onRemove(app.id); }}>Uninstall…</MenuItem>}
      </Popover>}
    </span>
  );
}
