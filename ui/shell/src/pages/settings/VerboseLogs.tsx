// "Verbose logs for 24 hours": debug-level lines from Mini's own code, for a bug report (docs/dev/LOGS.md). Off again by itself.
import { useEffect, useState } from "preact/hooks";
import { ErrorNote, SettingRow, Toggle } from "@mini/kit";
import { hostUrl, shellToken } from "../../api/client";
import { useAction } from "../common/hooks";
import { parseVerbose, verboseNote, type VerboseState } from "./verboseLogsModel";

async function call(method: "GET" | "POST", body?: unknown): Promise<VerboseState> {
  const r = await fetch(`${hostUrl()}/api/v1/diagnostics/logs/verbose`, {
    method, headers: { Authorization: `Bearer ${shellToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data as { error?: { message?: string } } | null)?.error?.message ?? "Mini could not change its log level.");
  return parseVerbose(data);
}

export function VerboseLogs() {
  const act = useAction();
  const [st, setSt] = useState<VerboseState>({ verbose: false, until: null });
  useEffect(() => { void call("GET").then(setSt, () => {}); }, []);
  return (
    <>
      <SettingRow title="Verbose logs for 24 hours" sub={verboseNote(st, Date.now())}
        control={<Toggle label="Verbose logs for 24 hours" on={st.verbose} disabled={act.busy} onChange={async (on) => { const r = await act.run(() => call("POST", { on })); if (r) setSt(r); }} />} />
      <ErrorNote error={act.error} />
    </>
  );
}
