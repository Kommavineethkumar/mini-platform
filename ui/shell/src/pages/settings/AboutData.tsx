// Settings › About › Where your data lives (FLOWS.md UPD-07, settings.html#flow=UPD-07). Shows the profile folder the host
// reports in `GET /api/v1/status` and the log folder from `GET /api/v1/diagnostics/logs`, with Copy path, Show in folder
// where the host already has a reveal route (only the log folder: `POST /api/v1/diagnostics/logs/reveal`), what
// uninstalling keeps and how to remove the data by hand. The host has no delete-data endpoint, so there is no Delete button.
// The words are in dataLocationModel.ts. Nothing here leaves the device.
import { useEffect, useState } from "preact/hooks";
import { Button, platformKind } from "@mini/kit";
import { hostUrl, shellToken } from "../../api/client";
import { status as statusSignal } from "../../state";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";
import {
  DELETE_LOSES, NO_DELETE_BUTTON, NO_PATH, UNINSTALL_KEEPS, deviceName, folderOs, profileSource, removeSteps, type ShellOs,
} from "./dataLocationModel";

export interface DataLocationDeps {
  /** The log folder the host reports, or "" when it reports none. */
  logDir: () => Promise<string>;
  /** Opens the log folder in Finder, Explorer or the file manager (the host's existing route). */
  revealLogs: () => Promise<void>;
  copy: (text: string) => Promise<void>;
  shellOs: () => ShellOs;
}

async function call(method: "GET" | "POST", path: string): Promise<unknown> {
  const r = await fetch(`${hostUrl()}${path}`, { method, headers: { Authorization: `Bearer ${shellToken()}` } });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data as { error?: { message?: string } } | null)?.error?.message ?? "Mini could not open the folder.");
  return data;
}

function shellOs(): ShellOs {
  const injected = typeof window === "undefined" ? undefined : (window as unknown as { __MINI__?: { platform?: string } }).__MINI__?.platform;
  if (injected === "macos") return "mac";
  if (injected === "windows" || injected === "linux") return injected;
  const k = platformKind();
  return k === "mac" || k === "windows" || k === "linux" ? k : "other";
}

export const realDeps: DataLocationDeps = {
  logDir: async () => {
    const r = (await call("GET", "/api/v1/diagnostics/logs?tail=1")) as { dir?: unknown } | null;
    return typeof r?.dir === "string" ? r.dir : "";
  },
  revealLogs: async () => { await call("POST", "/api/v1/diagnostics/logs/reveal"); },
  copy: (text) => navigator.clipboard.writeText(text),
  shellOs,
};

const pathStyle = { fontSize: "var(--fs-sm)", wordBreak: "break-all" } as const;

export function DataLocation({ deps = realDeps }: { deps?: DataLocationDeps }) {
  const st = statusSignal.value;
  const profile = typeof st?.profile === "string" ? st.profile.trim() : "";
  const remote = !!st?.relaySession;
  const [logs, setLogs] = useState("");
  const [said, setSaid] = useState("");
  // The log folder is asked for only when there is a profile folder to show beside it: with no path, the section says so and stops.
  useEffect(() => {
    if (!profile) return;
    let live = true;
    deps.logDir().then((d) => { if (live) setLogs(d.trim()); }, () => { if (live) setLogs(""); });
    return () => { live = false; };
  }, [deps, profile]);
  const copy = async (text: string, what: string) => {
    try { await deps.copy(text); setSaid(`Copied the ${what} path.`); } catch { setSaid(`Mini could not copy the ${what} path.`); }
  };
  const reveal = async () => {
    try { await deps.revealLogs(); setSaid(""); } catch (e) { setSaid(e instanceof Error ? e.message : "Mini could not open the folder."); }
  };

  if (!profile) {
    return (
      <SettingGroup id="data-location" title="Where your data lives">
        <div role="note" class="muted" style={{ padding: "var(--sp-2) 0 var(--sp-35)", fontSize: "var(--fs-sm)" }}>{NO_PATH}</div>
      </SettingGroup>
    );
  }
  const os = folderOs(profile, deps.shellOs(), remote);
  return (
    <>
      <SettingGroup id="data-location" title="Where your data lives" sub={`Mini keeps everything in one folder on ${deviceName(os, remote)}.`}>
        <Setting id="data-profile" title="Data folder"
          sub={<span class="mono" style={pathStyle} data-path="profile">{profile}</span>} help={profileSource(profile, os)}
          control={<Button icon="copy" onClick={() => void copy(profile, "data folder")}>Copy path</Button>} />
        {said ? <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-2)" }}>{said}</div> : null}
        {logs && (
          <Setting id="data-logs" title="Log files"
            sub={<><span class="mono" style={pathStyle} data-path="logs">{logs}</span><br />Mini's log files, kept in a folder of their own.</>}
            control={<span style={{ display: "flex", gap: "var(--sp-2)" }}>
              <Button icon="copy" onClick={() => void copy(logs, "log folder")}>Copy path</Button>
              {!remote && <Button icon="folder" onClick={() => void reveal()}>Show in folder</Button>}
            </span>} />
        )}
      </SettingGroup>
      <MoreOptions name="about-remove" groups summary="Uninstall Mini or delete your data">
      <SettingGroup id="data-uninstall" title="Uninstalling Mini">
        <div style={{ padding: "var(--sp-2) 0 var(--sp-35)", fontSize: "var(--fs-body)" }}>{UNINSTALL_KEEPS}</div>
      </SettingGroup>
      <SettingGroup id="data-delete" title="Deleting your data" sub={NO_DELETE_BUTTON}>
        <div style={{ padding: "var(--sp-2) 0 var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <ol data-steps="" style={{ margin: 0, paddingLeft: "var(--sp-5)", display: "grid", gap: "var(--sp-1)", fontSize: "var(--fs-body)" }}>
            {removeSteps(os, logs || undefined).map((s) => <li>{s}</li>)}
          </ol>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{DELETE_LOSES}</div>
        </div>
      </SettingGroup>
      </MoreOptions>
    </>
  );
}
