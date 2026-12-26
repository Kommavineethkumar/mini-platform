// "Export list": the events the list shows, as a spreadsheet or as JSON.
import { useState } from "preact/hooks";
import { Button, MenuItem, Popover } from "@mini/kit";

export function ExportMenu({ disabled, onExport }: { disabled: boolean; onExport: (kind: "sheet" | "json") => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const pick = (kind: "sheet" | "json") => { setAt(null); onExport(kind); };
  return (
    <>
      <Button icon="download" disabled={disabled} title="Save the events shown as a file" haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - 260), y: r.bottom + 4 }); }}>Export list</Button>
      {at && <Popover x={at.x} y={at.y} width={260} label="Export list" onClose={() => setAt(null)}>
        <MenuItem icon="grid" sub="As the list shows it, for Excel or Numbers" onClick={() => pick("sheet")}>Spreadsheet (CSV)</MenuItem>
        <MenuItem icon="code" sub="With every detail of each event" onClick={() => pick("json")}>JSON file</MenuItem>
      </Popover>}
    </>
  );
}
