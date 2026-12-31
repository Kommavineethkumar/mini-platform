// Settings > Diagnostics: "Reveal log folder" and "Copy last 200 lines" (docs/dev/LOGS.md).
//
// A self-contained row of two actions. Mount it inside the Diagnostics section that the System Monitor work adds
// (ui/shell/src/pages/settings/Diagnostics.tsx, when it exists):
//   import { LogActions } from "./LogActions";   ...   <LogActions />
// It needs no props and calls the shell-only routes in crates/mini-host/src/logs_api.rs.
import { useState } from "preact/hooks";
import { Button, ErrorNote, platformKind, tidyPath } from "@mini/kit";
import { hostUrl, shellToken } from "../../api/client";
import { tildePath } from "./pathWords";
import "./settingsPages.css";
import { useAction } from "../common/hooks";
import { copiedMessage, copyText, NOT_COPIED, parseLogs } from "./logActionsModel";

async function call(method: "GET" | "POST", path: string): Promise<unknown> {
  const r = await fetch(`${hostUrl()}${path}`, { method, headers: { Authorization: `Bearer ${shellToken()}` } });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data as { error?: { message?: string } } | null)?.error?.message ?? "Mini could not read its log files.");
  return data;
}

export function LogActions() {
  const act = useAction();
  const [note, setNote] = useState("");
  const [dir, setDir] = useState("");
  return (
    <>
      <div class="set-row" data-setting="log-files">
        <div class="tx">
          <div class="ti">Log files</div>
          <div class="su">Mini keeps the last 7 days of logs on this computer. Passwords, keys and private text are removed before they are written.{dir ? ` Folder: ${tildePath(tidyPath(dir))}` : ""}</div>
        </div>
        <div class="set-acts">
        <Button icon="folder" disabled={act.busy} onClick={async () => {
          setNote("");
          const r = await act.run(async () => parseLogs(await call("POST", "/api/v1/diagnostics/logs/reveal")));
          if (r) setDir(r.dir);
        }}>{platformKind() === "windows" ? "Open log folder" : "Reveal log folder"}</Button>
        <Button icon="copy" disabled={act.busy} onClick={async () => {
          setNote("");
          const r = await act.run(async () => parseLogs(await call("GET", "/api/v1/diagnostics/logs?tail=200")));
          if (!r) return;
          setDir(r.dir);
          try {
            if (r.lines.length > 0) await navigator.clipboard.writeText(copyText(r));
            setNote(copiedMessage(r));
          } catch { setNote(NOT_COPIED); }
        }}>Copy last 200 lines</Button>
        </div>
      </div>
      <div role="status">{note && <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-2)" }}>{note}</div>}</div>
      <ErrorNote error={act.error} />
    </>
  );
}
