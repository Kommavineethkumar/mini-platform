// The end of an Installed row: Open, for an app that has a screen and can run, then a menu with its settings and Remove…. Remove…
// opens the app's own Uninstall question, which asks what to do with its data; nothing is removed without its press.
import { useState } from "preact/hooks";
import { Button, IconButton, MenuItem, Popover } from "@mini/kit";
import type { ShellApp } from "../../api/client";
import { blockedHostNotice } from "../../state/hostCompatibility";
import { openApp } from "../../state/launcher";

export function InstalledRowActs({ app, onSettings, onRemove }: { app: ShellApp; onSettings: (id: string) => void; onRemove: (id: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  const name = app.manifest.name;
  const width = 180;
  const opens = app.enabled && !!app.manifest.views?.length && !blockedHostNotice(app);
  return (
    // A press here is not a press on the row, which opens the app's settings. Nor is Enter or Space.
    <span class="lib-acts" role="presentation" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }}>
      {opens && <Button size="sm" label={`Open ${name}`} onClick={() => openApp(app)}>Open</Button>}
      <IconButton icon="more" label={`More for ${name}`} haspopup="menu" expanded={!!at}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - width), y: r.bottom + 4 }); }} />
      {at && <Popover x={at.x} y={at.y} width={width} label={`Actions for ${name}`} onClose={() => setAt(undefined)}>
        <MenuItem icon="gear" onClick={() => { setAt(undefined); onSettings(app.id); }}>Settings</MenuItem>
        {!app.required && <MenuItem icon="trash" danger onClick={() => { setAt(undefined); onRemove(app.id); }}>Remove…</MenuItem>}
      </Popover>}
    </span>
  );
}
