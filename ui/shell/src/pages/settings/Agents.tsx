// Connected agents: external agents (MCP, CLI) with a detail panel and revoke, and how to connect one, per client.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ActionInfo, ActivityEvent } from "@mini/types";
import { Button, KV, Pill, Sheet, Table, Tabs, ago } from "@mini/kit";
import { SettingsNone } from "./SettingsNone";
import { configPath } from "../../state/typedPath";
import { api, hostUrl, type ExternalAgent } from "../../api/client";
import { useAction, useLoad, useSettleSm } from "../common/hooks";
import { fullTime } from "../common/format";
import { Code, ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { CORE_TOOLS, MCP_CLIENTS, clientForRow, mcpHelp, type McpClient } from "./mcp";
import { WEEK_MS, WEEK_READ_LIMIT, agentTools, callsWord, isActive, paneScopes, tokenWords, weekCalls } from "./connectedAgentModel";
import { CellName, MoreOptions, SectionHead, Setting, SettingGroup, focusSettingSoon } from "./SettingsUi";
import { PlatformTools } from "./PlatformTools";

const statusPill = (a: ExternalAgent) => (
  <Pill kind={isActive(a) ? "ok" : a.status === "pending" ? "warn" : "neutral"} dot>{a.status.charAt(0).toUpperCase() + a.status.slice(1)}</Pill>
);

export function Agents(props: PageProps) {
  const agents = useLoad(() => api.agents(), []);
  // The tools an agent is offered here: the same catalog the shell reads elsewhere (one tool per action), nothing new.
  const catalog = useLoad(() => api.actions().catch(() => [] as ActionInfo[]), []);
  const [revoking, setRevoking] = useState<ExternalAgent | undefined>();
  const [openId, setOpenId] = useState<string | undefined>();
  const act = useAction();
  const help = mcpHelp(hostUrl() || location.origin);
  const row = typeof props.params?.row === "string" ? props.params.row : undefined;
  const [client, setClient] = useState<McpClient>(() => clientForRow(row) ?? "claude");
  // A settings search for "codex" or "streamable http" lands on its row, which lives in that client's tab.
  useEffect(() => { const c = clientForRow(row); if (c) setClient(c); }, [row]);
  // Another client is another tab: its steps settle where the last one's stood.
  const steps = useRef<HTMLDivElement>(null);
  useSettleSm(steps, client);
  const open = agents.data?.find((a) => a.id === openId);
  const tools = agentTools(catalog.data ?? []);
  const askRevoke = (a: ExternalAgent) => { act.setError(undefined); setRevoking(a); };

  return (
    <>
      <SectionHead title="Connected agents" sub="Outside agents that can use Mini, under the same rules as the built-in one." />
      <SettingGroup id="connected-agents" title="Connected">
        <Setting id="agent-requests" title="Requests" sub="Each new agent asks you once." control={<Button onClick={() => props.navigate("requests")}>Open requests</Button>} />
        <div class="set-list">
          {agents.error && !agents.data ? <ErrorState error={agents.error} cause={agents.cause} onRetry={agents.reload} title="Mini cannot load connected agents" safe="Your connected agents were not changed." />
            : agents.loading && !agents.data ? <Loading rows={2} />
            : (
              <Table<ExternalAgent> rows={agents.data ?? []} label="Connected agents" onRowClick={(a) => setOpenId(a.id)} selected={(a) => a.id === openId}
                empty={<SettingsNone icon="link" title="No outside agents connected" sub="Let Claude Code, Codex, Cursor or another assistant use Mini."
                  action={<Button onClick={() => focusSettingSoon("connect-agent", document, { focus: true })}>Set up an agent</Button>} />}
                columns={[
                  { key: "n", title: "Agent", render: (a) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{a.name}</b> },
                  { key: "k", title: "Kind", render: (a) => a.kind },
                  { key: "s", title: "Status", render: statusPill },
                  { key: "l", title: "Last seen", render: (a) => <><CellName>Last seen</CellName>{a.lastSeenAt ? ago(a.lastSeenAt) : "Never"}</> },
                  { key: "x", title: "", align: "right", width: 90, render: (a) => <Button size="sm" kind="ghost" onClick={(e) => { e.stopPropagation(); askRevoke(a); }}>Disconnect</Button> },
                ]} />
            )}
        </div>
      </SettingGroup>

      <PlatformTools navigate={props.navigate} row={row} />

      {/* Simple first: the copy-and-paste instructions are needed once per agent, so they wait under one disclosure. A search
          hit or a link to one of its rows opens it (focusSetting), and so does arriving with that row named. */}
      <MoreOptions groups name="connect-more" summary={`${agents.data?.length ? "Set up another agent" : "Set up an agent"} · Claude Code, Codex, Cursor and others`} open={!!clientForRow(row) || row === "connect-agent" || row === "connect-agent-tools"}>
      <SettingGroup id="connect-agent" title="Connect an agent" sub="Runs on this computer. Nothing leaves it.">
        <div class="set-client-tabs">
          <Tabs<McpClient> label="Client" value={client} onChange={setClient} items={MCP_CLIENTS} />
        </div>
        <div ref={steps}>
        {client === "claude" && <>
          <Setting id="connect-claude-code" title="Claude Code" sub="Run this once in a terminal."
            help="The first call from a new agent creates a request here. Connect it once and it gets its own token, and it lists apps only until you allow each pane. Disconnect it any time." />
          <div class="set-code" style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.claudeCode}</Code></div>
          <Setting id="connect-claude-code-http" title="By web address instead" sub="Put the agent's own token where the placeholder is." help="Mini never shows a token here. Connect the agent once with the command above, and its token is saved on this computer for its owner only." />
          <div class="set-code" style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.claudeCodeHttp}</Code></div>
        </>}
        {client === "codex" && <>
          <Setting id="connect-codex" title="Codex" sub={<>Add this to <span class="mono">{configPath("~/.codex/config.toml")}</span>.</>}
            help="Codex starts the server itself. The first time, Mini asks you in Requests." />
          <div class="set-code" style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.codex}</Code></div>
        </>}
        {client === "cursor" && <>
          <Setting id="connect-cursor" title="Cursor" sub={<>Add this to <span class="mono">{configPath("~/.cursor/mcp.json")}</span>, or <span class="mono">{configPath(".cursor/mcp.json")}</span> in a project.</>}
            help="Cursor starts the server itself. The first time, Mini asks you in Requests." />
          <div class="set-code" style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.cursor}</Code></div>
        </>}
        {client === "any" && <>
          <Setting id="connect-mcp-stdio" title="Any other assistant" sub={<>For one that speaks MCP: the command <span class="mono">{help.stdio}</span>, or this JSON config.</>} />
          <div class="set-code" style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.json}</Code></div>
          <Setting id="connect-mcp-http" title="By web address instead" sub="For one that connects over HTTP, with its own token as a Bearer header." help="The address works while Mini is running. Mini never shows a token here." />
          <div class="set-code" style={{ padding: "0 0 var(--sp-35)" }}><Code copy>{help.http}</Code></div>
        </>}
        </div>
        <Setting id="connect-agent-tools" title="What it can use once you connect it"
          sub={catalog.loading && !catalog.data ? "Reading the actions you can call here…" : `${tools.core.length} core tools, and ${tools.actions.length === 1 ? "1 tool" : `${tools.actions.length} tools`} for the actions you may call here.`}
          help="Until you connect it, it gets the core tools only. Your rules, what the agent may do on its own and your organisation's policy still decide each call." />
        <div style={{ padding: "0 0 var(--sp-35)" }} data-testid="connect-tools">
          <details>
            <summary>Show the tool list</summary>
            <ul class="set-terms">
              {CORE_TOOLS.map((t) => <li><span class="mono">{t.name}</span> <span class="muted">{t.what}</span></li>)}
              {tools.actions.map((t) => <li><span class="mono">{t.tool}</span> <span class="muted">{t.app} · {t.title}</span></li>)}
            </ul>
          </details>
        </div>
      </SettingGroup>
      </MoreOptions>

      {open && <AgentDetail agent={open} catalog={catalog.data ?? []} onClose={() => setOpenId(undefined)} onRevoke={() => askRevoke(open)}
        onActivity={() => props.navigate("activity", { who: `ext:${open.id}` })} />}

      {revoking && (
        <ConfirmDialog title={`Disconnect ${revoking.name}?`} sub="Its token stops working at once, and its yeses for panes are struck." confirm="Disconnect" danger busy={act.busy} error={act.error} onClose={() => setRevoking(undefined)}
          onConfirm={async () => { const ok = await act.run(() => api.revokeAgent(revoking.id)); if (ok !== undefined) { setRevoking(undefined); props.toast(`${revoking.name} was disconnected`); void agents.reload(); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>It can connect again, but it has to ask you first.</div>
        </ConfirmDialog>
      )}
    </>
  );
}

/** AGT-55's panel: what it may use, its calls this week from the local log and its token, never the token itself. */
function AgentDetail({ agent, catalog, onClose, onRevoke, onActivity }: { agent: ExternalAgent; catalog: ActionInfo[]; onClose: () => void; onRevoke: () => void; onActivity: () => void }) {
  // A failed read is not an empty list; keep the existing no-retry behavior of this detail read.
  const rules = useLoad(() => api.rules().catch(() => null), [agent.id]);
  const week = useLoad(() => api.activity({ actor: "external", since: Date.now() - WEEK_MS, limit: WEEK_READ_LIMIT }), [agent.id]);
  const active = isActive(agent);
  const scopes = paneScopes(rules.data ?? [], agent.id, catalog);
  const tools = agentTools(catalog);
  const rows: ActivityEvent[] = week.data ?? [];
  const calls = week.data ? weekCalls(rows, agent.id).length : undefined;
  const callsText = callsWord(calls, rows.length >= WEEK_READ_LIMIT) ?? (week.error ? "Mini could not read the activity log" : "Reading…");
  const canUse = !active ? "Nothing while it is disconnected"
    : `${tools.core.length} core tools and ${tools.actions.length === 1 ? "1 action" : `${tools.actions.length} actions`} here, each under your rules`;
  return (
    <Sheet title={agent.name} sub={`${agent.kind} · ${agent.status}`} width={440} onClose={onClose}
      footer={<>
        <Button onClick={onActivity}>Show its calls in Activity</Button>
        {agent.status !== "revoked" && <Button kind="danger" onClick={onRevoke}>Disconnect…</Button>}
      </>}>
      <div data-testid="agent-detail">
        <KV keyWidth={130} rows={[
          ["Status", statusPill(agent)],
          ["Connected", fullTime(agent.createdAt)],
          ["Last seen", agent.lastSeenAt ? ago(agent.lastSeenAt) : "Never"],
          ["Calls this week", <span data-testid="agent-calls">{callsText}</span>],
          ["Token", <span data-testid="agent-token">{tokenWords(agent)}</span>],
          ["Can use", canUse],
          ["Allowed without asking", scopes.length
            ? <ul data-testid="agent-scopes" style={{ margin: 0, paddingLeft: "var(--sp-35)" }}>{scopes.map((s) => <li>{s.app} <span class="muted">({s.pattern}{s.where && s.where !== "*" ? ` · ${s.where}` : ""}{s.endsAt ? ` · until ${fullTime(s.endsAt)}` : ""})</span></li>)}</ul>
            : rules.loading && !rules.data ? "Reading…"
            : rules.data === null ? "Mini couldn’t check which panes this agent can use without asking."
            : "No pane yet. Every call asks or follows your rules."],
        ]} />
        <div class="muted" style={{ fontSize: "var(--fs-meta)", marginTop: "var(--sp-2)" }}>
          From this computer's own records. Mini does not record whether the token is used over HTTP or by <span class="mono">mini mcp</span>.
        </div>
      </div>
    </Sheet>
  );
}
