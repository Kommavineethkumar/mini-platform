// Connected agents: external agents (MCP, CLI) with revoke, and how to connect one.
import { useState } from "preact/hooks";
import { Button, Empty, Pill, Table, ago } from "@mini/kit";
import { api, hostUrl, type ExternalAgent } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { Code, ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { mcpHelp } from "./mcp";
import { SectionHead, Setting, SettingGroup } from "./SettingsUi";

export function Agents(props: PageProps) {
  const agents = useLoad(() => api.agents(), []);
  const [revoking, setRevoking] = useState<ExternalAgent | undefined>();
  const act = useAction();
  const help = mcpHelp(hostUrl() || location.origin);
  return (
    <>
      <SectionHead title="Connected agents" sub="Outside agents that can use Mini, under the same rules as the built-in one" />
      <SettingGroup id="connected-agents" title="Connected">
        <Setting id="agent-requests" title="Requests" sub="Each new agent asks you once." control={<Button size="sm" onClick={() => props.navigate("requests")}>Open requests</Button>} />
        <div style={{ padding: "var(--sp-1) 0 var(--sp-35)" }}>
          {agents.error && !agents.data ? <ErrorState error={agents.error} cause={agents.cause} onRetry={agents.reload} title="Mini cannot load connected agents" safe="Your connected agents were not changed." />
            : agents.loading && !agents.data ? <Loading rows={2} />
            : (
              <Table<ExternalAgent> rows={agents.data ?? []}
                empty={<Empty icon="link" title="No outside agents connected" sub="Connect Claude Code or any MCP client below. Each new agent asks you once, in Requests." />}
                columns={[
                  { key: "n", title: "Agent", render: (a) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{a.name}</b> },
                  { key: "k", title: "Kind", render: (a) => a.kind },
                  { key: "s", title: "Status", render: (a) => <Pill kind={a.status === "active" || a.status === "connected" ? "ok" : a.status === "pending" ? "warn" : "neutral"} dot>{a.status[0]!.toUpperCase() + a.status.slice(1)}</Pill> },
                  { key: "l", title: "Last seen", render: (a) => (a.lastSeenAt ? ago(a.lastSeenAt) : "Never") },
                  { key: "x", title: "", align: "right", width: 90, render: (a) => <Button size="sm" kind="ghost" onClick={() => { act.setError(undefined); setRevoking(a); }}>Disconnect</Button> },
                ]} />
            )}
        </div>
      </SettingGroup>

      <SettingGroup id="connect-agent" title="Connect an agent" sub="Runs on this Mac. Nothing leaves it.">
        <Setting id="connect-claude-code" title="Claude Code" sub="Run this once in a terminal."
          help="The first call from a new agent creates a request here. Connect it once and it gets its own token, and it lists apps only until you allow each pane. Disconnect it any time." />
        <div style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.claudeCode}</Code></div>
        <Setting id="connect-mcp-stdio" title="Any MCP client (stdio)" sub={<>Command <span class="mono">{help.stdio}</span>, or this JSON config.</>} />
        <div style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.json}</Code></div>
        <Setting id="connect-mcp-http" title="Streamable HTTP" sub="For clients that connect over HTTP." help="Mini lists the endpoint while it is running." />
        <div style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.http}</Code></div>
      </SettingGroup>

      {revoking && (
        <ConfirmDialog title={`Disconnect ${revoking.name}?`} sub="Its token stops working at once, and its yeses for panes are struck." confirm="Disconnect" danger busy={act.busy} error={act.error} onClose={() => setRevoking(undefined)}
          onConfirm={async () => { const ok = await act.run(() => api.revokeAgent(revoking.id)); if (ok !== undefined) { setRevoking(undefined); props.toast(`${revoking.name} was disconnected`); void agents.reload(); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>It can connect again, but it has to ask you first.</div>
        </ConfirmDialog>
      )}
    </>
  );
}
