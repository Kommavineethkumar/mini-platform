// Settings › Diagnostics: the in-page Host and Shell summary with an inline "Copy diagnostics" (flow SET-29; the words are
// pages/settings/diagnosticsReport.ts). Live while the page is open and the window is visible: the host's status is read
// again every few seconds from this computer's own host, and the shell's numbers follow its signals. What is copied holds
// versions, counts and settings flags only: no paths, addresses, names or secrets. Nothing is sent anywhere.
import { useEffect, useState } from "preact/hooks";
import { Button, KV, getTextSize } from "@mini/kit";
import { api, type HostStatus } from "../../api/client";
import { apps as appsSignal, layout, motionPref, status as statusSignal, themePref } from "../../state/store";
import { columns } from "../../state/layout";
import { liveFrames } from "../../state/liveFrames";
import { contrastPref, densityPref } from "../../state/appearance";
import { mini } from "../../state/mini";
import { visibleInterval } from "../../state/visibleInterval";
import type { PageProps } from "../common/shell";
import { SettingGroup } from "./SettingsUi";
import { diagnosticsReport, diagnosticsSummary, engineFamily, type DiagnosticsInput } from "./diagnosticsReport";

/** How often the host's status is read again while the page is open. */
export const LIVE_MS = 5000;

export function heapBytes(): number | undefined {
  const m = (typeof performance !== "undefined" ? (performance as Performance & { memory?: { usedJSHeapSize?: unknown } }).memory : undefined);
  return typeof m?.usedJSHeapSize === "number" && m.usedJSHeapSize > 0 ? m.usedJSHeapSize : undefined;
}

export function diagnosticsInput(st: HostStatus | null): DiagnosticsInput {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const platform = mini()?.platform ?? (typeof navigator === "undefined" ? "" : navigator.platform);
  return {
    status: st,
    apps: appsSignal.value.map((a) => ({ id: a.id, version: a.version, enabled: a.enabled, source: a.source })),
    shell: { panes: columns(layout.value).length, frames: liveFrames.value.size, heapBytes: heapBytes(), engine: engineFamily(ua), platform: platform || "unknown" },
    settings: {
      theme: String(themePref.value), motion: String(motionPref.value), contrast: String(contrastPref.value), density: String(densityPref.value), "text size": String(getTextSize()),
      "window kind": mini()?.desktop ? "desktop" : "browser",
    },
  };
}

export function HostShellSummary({ toast }: { toast: PageProps["toast"] }) {
  const [st, setSt] = useState<HostStatus | null>(statusSignal.peek());
  const [down, setDown] = useState(false);
  useEffect(() => {
    let alive = true;
    const read = () => { api.status().then((s) => { if (alive) { setSt(s); setDown(false); } }, () => { if (alive) setDown(true); }); };
    read();
    const stop = visibleInterval(read, LIVE_MS);
    return () => { alive = false; stop(); };
  }, []);
  const input = diagnosticsInput(down ? null : st);
  const sum = diagnosticsSummary(input);
  // Before the first answer the host is being read, not silent.
  const hostRows = !st && !down ? [{ label: "Host", value: "Reading…" }] : sum.host;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(diagnosticsReport(input, Date.now()));
      toast("Diagnostics copied. It holds versions, counts and settings only, no names, paths or page text.");
    } catch {
      toast("Mini could not copy the diagnostics. Your system did not allow it.", undefined, "error");
    }
  };
  return (
    <SettingGroup id="diagnostics-summary" title="Host and shell" sub="Live while this page is open. Copy diagnostics for a bug report: versions, counts and settings only.">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: "var(--sp-35)", padding: "var(--sp-2) 0 var(--sp-2)" }} data-testid="diagnostics-summary">
        <section aria-label="Host">
          <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>Host</div>
          <KV keyWidth={110} rows={hostRows.map((l) => [l.label, l.value])} />
        </section>
        <section aria-label="Shell">
          <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>Shell</div>
          <KV keyWidth={110} rows={sum.shell.map((l) => [l.label, l.value])} />
        </section>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 0 var(--sp-35)" }}>
        <Button icon="copy" onClick={() => void copy()}>Copy diagnostics</Button>
      </div>
    </SettingGroup>
  );
}
