// Connected agents: external agents (MCP, CLI) with revoke, and how to connect one.
import { useState } from "preact/hooks";
import { Button, Empty, Pill, Section, Table, ago, textPx } from "@mini/kit";
import { api, hostUrl, type ExternalAgent } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { Code, ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { mcpHelp } from "./mcp";
import { SectionHead } from "./SettingsUi";

export function Agents(props: PageProps) {
  const agents = useLoad(() => api.agents(), []);
  const [revoking, setRevoking] = useState<ExternalAgent | undefined>();
  const act = useAction();
  const help = mcpHelp(hostUrl() || location.origin);
  return (
    <>
      <SectionHead title="Connected agents" sub="Outside agents that can use Mini, under the same rules as the built-in one" />
      <Section title="Connected" right={<Button size="sm" onClick={() => props.navigate("requests")}>Open requests</Button>}>
        {agents.error && !agents.data ? <ErrorState error={agents.error} onRetry={agents.reload} title="Mini cannot load connected agents" />
          : agents.loading && !agents.data ? <Loading rows={2} />
          : (
            <Table<ExternalAgent> rows={agents.data ?? []}
              empty={<Empty icon="link" title="No outside agents connected" sub="Connect Claude Code or any MCP client below. Each new agent asks you once, in Requests." />}
              columns={[
                { key: "n", title: "Agent", render: (a) => <b style={{ fontWeight: 600 }}>{a.name}</b> },
                { key: "k", title: "Kind", render: (a) => a.kind },
                { key: "s", title: "Status", render: (a) => <Pill kind={a.status === "active" || a.status === "connected" ? "ok" : a.status === "pending" ? "warn" : "neutral"} dot>{a.status[0]!.toUpperCase() + a.status.slice(1)}</Pill> },
                { key: "l", title: "Last seen", render: (a) => (a.lastSeenAt ? ago(a.lastSeenAt) : "Never") },
                { key: "x", title: "", align: "right", width: 90, render: (a) => <Button size="sm" kind="ghost" onClick={() => { act.setError(undefined); setRevoking(a); }}>Revoke</Button> },
              ]} />
          )}
      </Section>

      <Section title="Connect an agent" sub="Runs on this Mac. Nothing leaves it.">
        <div class="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: "var(--fs-body)" }}>Claude Code</div>
            <div class="muted" style={{ fontSize: textPx(12.5), margin: "2px 0 8px" }}>Run this once in a terminal.</div>
            <Code copy>{help.claudeCode}</Code>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: "var(--fs-body)" }}>Any MCP client (stdio)</div>
            <div class="muted" style={{ fontSize: textPx(12.5), margin: "2px 0 8px" }}>Command <span class="mono">{help.stdio}</span>. In a client that uses a JSON config:</div>
            <Code copy>{help.json}</Code>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: "var(--fs-body)" }}>Streamable HTTP</div>
            <div class="muted" style={{ fontSize: textPx(12.5), margin: "2px 0 8px" }}>For clients that connect over HTTP. Mini lists the endpoint while it is running.</div>
            <Code copy>{help.http}</Code>
          </div>
          <div class="muted" style={{ fontSize: textPx(12.5) }}>The first call from a new agent creates a request here. Allow it once and it gets its own token. Revoke it any time.</div>
        </div>
      </Section>

      {revoking && (
        <ConfirmDialog title={`Revoke ${revoking.name}?`} sub="Its token stops working at once." confirm="Revoke" danger busy={act.busy} error={act.error} onClose={() => setRevoking(undefined)}
          onConfirm={async () => { const ok = await act.run(() => api.revokeAgent(revoking.id)); if (ok !== undefined) { setRevoking(undefined); props.toast(`${revoking.name} was revoked`); void agents.reload(); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>It can connect again, but it has to ask you first.</div>
        </ConfirmDialog>
      )}
    </>
  );
}
