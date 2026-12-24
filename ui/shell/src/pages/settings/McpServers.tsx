// Settings > MCP servers (PAR7/H25): the servers Mini connects to as a client. Consent is once per server.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Pill, Select, Table, tidyPath } from "@mini/kit";
import { pathExample } from "../../state/typedPath";
import { api } from "../../api/client";
import { contexts, mcpTick, vaultLocked, vaultTick } from "../../state";
import { askConfirm } from "../../state/store";
import { labAgentIds, labPremended } from "../../state/labSignals";
import { AgentIds } from "./AgentIds";
import { fenceText, workspaceChoices } from "./agentIdsModel";
import { mcpStartError, planFix } from "../common/fixPlanners";
import { keepFix, scopeOf } from "../common/fixKeep";
import { useAction, useLoad, useRowMotion, useWatch } from "../common/hooks";
import { ErrorState, Loading, useStagedFix } from "../common/ui";
import type { PageProps } from "../common/shell";
import { CellName, RowMenu, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { SettingsNone } from "./SettingsNone";
import { tildePath } from "./pathWords";
import { EFFECT_TEXT, MCP_PRESETS, STATUS_META, bodyOf, consentText, draftOfServer, emptyMcpDraft, envWithToken, presetDraft, presetProblems, primaryAction, validateMcp, type McpDraft, type McpPreset, type McpPresetId, type McpServer } from "./mcpServersModel";

export function McpServers(props: PageProps) {
  const list = useLoad(() => api.mcpServers(), []);
  // A server started, stopped, failed or was edited elsewhere: the host says so, and the list follows.
  useWatch(() => mcpTick.value, () => { void list.reload(); });
  const act = useAction();
  const [editing, setEditing] = useState<{ editing: boolean; draft: McpDraft } | undefined>();
  const [consent, setConsent] = useState<McpServer | undefined>();
  const servers = list.data?.servers ?? [];
  // A server added settles into the table, and one removed lets the others close up.
  const table = useRef<HTMLDivElement>(null);
  useRowMotion(table, list.data?.servers.map((s) => s.name), { selector: "tbody tr" });
  // Pre-mended: a server that is on but cannot start (its command is not installed, a vault item it names is gone) gets
  // "turn it off" staged (fixPlanners.ts); one card, for the first such server.
  const broken = labPremended.value ? servers.find((s) => mcpStartError(s)) : undefined;
  const brokenErr = broken && mcpStartError(broken);
  const setEnabled = async (name: string, on: boolean) => { await api.mcpAction(name, on ? "enable" : "disable"); void list.reload(); };
  // Its Undo is kept on this device until the horizon, past leaving this page (fixKeep.ts), in this context only.
  const serverFix = useStagedFix(broken && brokenErr ? planFix(brokenErr, { server: broken, setEnabled }) : undefined, brokenErr?.message,
    keepFix("mcp.server", labPremended.value ? scopeOf(contexts.value?.active) : undefined, { setEnabled }));

  const run = async (s: McpServer, action: "start" | "stop" | "enable" | "disable") => {
    const r = await act.run(() => api.mcpAction(s.name, action));
    if (r) props.toast(action === "start" ? `${s.name} started` : action === "stop" ? `${s.name} stopped` : action === "enable" ? `${s.name} is on` : `${s.name} is off`);
    void list.reload();
  };
  const press = (s: McpServer) => {
    const p = primaryAction(s);
    if (!p) return;
    if (p.action === "start" && !s.consented) setConsent(s); else void run(s, p.action);
  };

  return (
    <>
      <SectionHead title="Tools for the agent" sub="Tools from other programs (MCP servers) that the agent can use." />
      <SettingGroup id="mcp-servers-list" title="Servers" sub={list.data?.path ? <>Saved in <span class="mono" title={list.data.path}>{tildePath(tidyPath(list.data.path))}</span></> : undefined}>
        <Setting id="add-server" title="Add server" sub="Each server needs your OK once." help="Mini starts a server only when it is needed. If you later change what it runs, Mini asks again."
          control={<Button icon="plus" onClick={() => setEditing({ editing: false, draft: emptyMcpDraft() })}>Add server</Button>} />
        <div ref={table} class="set-list mcp-list">
        {labPremended.value && serverFix && <ErrorState title="A server cannot start" error={serverFix.message} fix={serverFix} />}
        {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot load the servers" safe="Your servers and their settings were not changed." />
          : list.loading && !list.data ? <Loading rows={2} />
          : (
            <Table<McpServer> rows={servers}
              empty={<SettingsNone icon="server" title="No servers yet" sub="A server gives the agent more tools, like Slack or Figma." />}
              columns={[
                { key: "n", title: "Server", render: (s) => <span><b style={{ fontWeight: "var(--fw-semibold)" }}>{s.name}</b><span class="muted mono" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{s.transport === "stdio" ? [s.command, ...(s.args ?? [])].join(" ") : s.url}</span></span> },
                { key: "t", title: "Tools", render: (s) => <><CellName>Tools</CellName>{s.tools.length ? `${s.tools.length}` : <span class="muted">Not listed yet</span>}</> },
                { key: "e", title: "Effect", render: (s) => EFFECT_TEXT[s.sideEffect] ?? s.sideEffect },
                { key: "s", title: "Status", render: (s) => <span><Pill kind={STATUS_META[s.status].pill}>{STATUS_META[s.status].text}</Pill>{s.error && <span style={{ display: "block", fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{s.error}</span>}</span> },
                { key: "a", title: "", width: 150, align: "right", render: (s) => { const p = primaryAction(s); return p ? <Button size="sm" disabled={act.busy} onClick={() => press(s)}>{p.label}</Button> : null; } },
                { key: "m", title: "", width: 44, align: "right", render: (s) => (
                  <RowMenu label={`Server ${s.name}`} items={[
                    { text: "Edit", icon: "edit", run: () => setEditing({ editing: true, draft: draftOfServer(s) }) },
                    ...(s.enabled ? [{ text: "Turn off", icon: "pause", run: () => void run(s, "disable") }] : []),
                    { text: "Remove…", icon: "trash", danger: true, run: () => askConfirm({
                      title: `Remove ${s.name}?`,
                      body: "Mini stops the server and forgets its settings. The agent loses its tools until you add it again.",
                      confirm: "Remove", danger: true,
                      run: async () => { const ok = await act.run(() => api.mcpDelete(s.name)); if (ok !== undefined) props.toast(`${s.name} removed`); void list.reload(); },
                    }) },
                  ]} />) },
              ]} />
          )}
        </div>
        <ErrorNote error={act.error} />
        <Setting id="mcp-secrets" title="Keys and tokens" sub="Keep them in the Vault, not in a server's settings."
          help={<>Write <span class="mono">vault:&lt;item id&gt;</span> as the value and Mini fills it in when the server starts. The agent never sees it.</>}
          control={<Button onClick={() => props.navigate("settings", { section: "vault" })}>Open Vault</Button>} />
      </SettingGroup>

      {labAgentIds.value && <AgentIds wagServers={servers.filter((s) => s.wag).length} toast={props.toast} />}

      {consent && (
        <Dialog title={`Allow ${consent.name}?`} sub="You are asked once for each server." width={480} onClose={() => setConsent(undefined)}
          footer={<><Button onClick={() => setConsent(undefined)}>Cancel</Button><Button kind="primary" onClick={() => { const s = consent; setConsent(undefined); void run(s, "start"); }}>Allow and start</Button></>}>
          <div style={{ fontSize: "var(--fs-body)" }}>{consentText(consent)}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>If you later change what it runs, Mini asks again.</div>
        </Dialog>
      )}
      {editing && <ServerDialog {...editing} others={servers.map((s) => s.name)} onClose={() => setEditing(undefined)}
        onOpenVault={() => { setEditing(undefined); props.navigate("settings", { section: "vault" }); }}
        onSaved={(name) => { setEditing(undefined); props.toast(editing.editing ? `${name} updated` : `${name} added`); void list.reload(); }} />}
    </>
  );
}

function ServerDialog({ editing, draft, others, onClose, onOpenVault, onSaved }: { editing: boolean; draft: McpDraft; others: string[]; onClose: () => void; onOpenVault: () => void; onSaved: (name: string) => void }) {
  const [d, setD] = useState<McpDraft>(draft);
  // Decided once, so clearing a field while typing does not fold it away; a save error in it opens it again.
  const [moreOpen] = useState(!!(draft.cwd || draft.env));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const act = useAction();
  // Start from (adding only): a preset fills the draft; `generated` is what it filled, so a later edit by hand is noticed.
  const [presetId, setPresetId] = useState<McpPresetId | "">("");
  const [tokenId, setTokenId] = useState("");
  const [generated, setGenerated] = useState<McpDraft>(draft);
  const preset = MCP_PRESETS.find((p) => p.id === presetId);
  const choosePreset = (id: McpPresetId | "") => {
    const apply = () => {
      const p = MCP_PRESETS.find((x) => x.id === id);
      const next = p ? presetDraft(p, "", others) : draft;
      setPresetId(id); setTokenId(""); setGenerated(next); setD(next); setErrs({});
    };
    if (JSON.stringify(d) === JSON.stringify(generated)) apply();
    else askConfirm({ title: "Replace what you typed?", body: "Picking another starting point replaces the fields you have filled in.", confirm: "Replace", run: apply });
  };
  const save = async () => {
    const e = { ...validateMcp(d, others, editing), ...(preset ? presetProblems(preset, d) : {}) };
    setErrs(e);
    if (Object.keys(e).length) return;
    const ok = await act.run(() => api.mcpPut(d.name, bodyOf(d)));
    if (ok !== undefined) onSaved(d.name);
  };
  return (
    <Dialog title={editing ? `Edit ${d.name}` : "Add server"} width={520} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Saving…" : "Save"}</Button></>}>
      {!editing && (
        <>
          <Select label="Start from" value={presetId} onChange={choosePreset}
            options={[{ value: "", label: "By hand" }, ...MCP_PRESETS.map((p) => ({ value: p.id, label: p.name }))]} />
          {preset && (
            <PresetGuide preset={preset} value={tokenId} error={errs.token} onOpenVault={onOpenVault}
              onPick={(id) => { const next = { ...d, env: envWithToken(preset, d.env, id) }; setTokenId(id); setD(next); if (JSON.stringify(d) === JSON.stringify(generated)) setGenerated(next); setErrs({ ...errs, token: "" }); }} />
          )}
        </>
      )}
      <Field label="Name" value={d.name} onInput={(v) => setD({ ...d, name: v })} placeholder="files" mono error={errs.name} disabled={editing} autoFocus hint="Its tools become mcp.<name>.<tool>." />
      <Select label="How Mini reaches it" value={d.transport} onChange={(v) => setD({ ...d, transport: v })} options={[{ value: "stdio", label: "Run a program on this computer" }, { value: "http", label: "Connect to a web address" }]} />
      {d.transport === "stdio" ? (
        <>
          <Field label="Command" value={d.command} onInput={(v) => setD({ ...d, command: v })} placeholder="npx" mono error={errs.command} />
          <Field label="Arguments" value={d.args} onInput={(v) => setD({ ...d, args: v })} placeholder={`-y @modelcontextprotocol/server-filesystem "${pathExample("/Users/me/docs")}"`} mono />
          {/* Simple first (docs/dev/SIMPLE_FIRST.md): the optional fields wait under one fold, open whenever one is filled in
              or has a problem, so nothing set is ever hidden. */}
          <details class="set-disc" open={moreOpen || !!errs.env}>
            <summary>More options · folder, environment</summary>
            <Field label="Folder" value={d.cwd} onInput={(v) => setD({ ...d, cwd: v })} placeholder="Optional" mono />
            <Field label="Environment" value={d.env} onInput={(v) => setD({ ...d, env: v })} placeholder="API_KEY=vault:vi_123" mono error={errs.env} hint="One NAME=value per line." />
          </details>
        </>
      ) : (
        <>
          <Field label="Address" value={d.url} onInput={(v) => setD({ ...d, url: v })} placeholder="https://mcp.example.com/mcp" mono error={errs.url} />
          <Field label="Headers" value={d.headers} onInput={(v) => setD({ ...d, headers: v })} placeholder="Authorization: Bearer ${vault:vi_123}" mono error={errs.headers} hint="One Name: value per line." />
          {(labAgentIds.value || d.wag) && (
            <>
              <Checkbox checked={d.wag} onChange={(v) => setD({ ...d, wag: v })} label="Sign agents in with their own ID"
                sub="Agent IDs (Labs): Mini signs each agent a 45-second ID, and the server's sign-in service turns it into a token for that agent only. No shared key." />
              {d.wag && (
                <>
                  <Field label="Token address" value={d.wagTokenUrl} onInput={(v) => setD({ ...d, wagTokenUrl: v })} placeholder="https://auth.example.com/token" mono error={errs.wagTokenUrl} />
                  <Field label="Sign-in service" value={d.wagAudience} onInput={(v) => setD({ ...d, wagAudience: v })} placeholder="https://auth.example.com" mono error={errs.wagAudience} hint="Its issuer address. Each ID is made out to it alone." />
                  <Field label="Scope" value={d.wagScope} onInput={(v) => setD({ ...d, wagScope: v })} placeholder="Optional, like tickets:read" mono />
                  <WorkspaceFence picked={d.wagWorkspaces} onChange={(ids) => setD({ ...d, wagWorkspaces: ids })} />
                </>
              )}
            </>
          )}
        </>
      )}
      <Select label="What its tools do" value={d.sideEffect || "external"} onChange={(v) => setD({ ...d, sideEffect: v })}
        options={(["none", "local", "external", "destructive"] as const).map((v) => ({ value: v, label: EFFECT_TEXT[v] }))} />
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

/** Agent IDs: which workspaces' agents may get an ID for this server. None ticked means any workspace. */
/** What a starting point does, the steps to take, and the picker for the Vault item that holds its token. */
function PresetGuide({ preset, value, error, onPick, onOpenVault }: { preset: McpPreset; value: string; error?: string; onPick: (id: string) => void; onOpenVault: () => void }) {
  const items = useLoad(async () => (vaultLocked.value === true ? [] : (await api.vaultItems()).filter((i) => i.kind === "api_key" || i.kind === "login").sort((a, b) => a.title.localeCompare(b.title))), [vaultTick.value, vaultLocked.value]);
  const locked = vaultLocked.value === true;
  return (
    <div style={{ marginBottom: "var(--sp-3)" }}>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{preset.blurb}</div>
      <ol class="set-sub">{preset.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      {locked ? (
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Unlock your Vault to pick your {preset.tokenLabel}. <Button onClick={onOpenVault}>Open Vault</Button>{error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}</div>
      ) : items.error && !items.data ? (
        <><ErrorState error={items.error} cause={items.cause} onRetry={items.reload} title="Mini cannot read your Vault" safe="Nothing was changed." />{error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}</>
      ) : items.data && items.data.length === 0 ? (
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Your Vault has no keys or logins yet. Save your {preset.tokenLabel} there first. <Button onClick={onOpenVault}>Open Vault</Button>{error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}</div>
      ) : (
        <Select label={preset.tokenLabel} value={value} onChange={onPick} invalid={!!error} hint={error || undefined}
          options={[{ value: "", label: "Choose an item" }, ...(items.data ?? []).map((i) => ({ value: i.id, label: i.title }))]} />
      )}
    </div>
  );
}

function WorkspaceFence({ picked, onChange }: { picked: string[]; onChange: (ids: string[]) => void }) {
  const choices = workspaceChoices(contexts.value);
  if (!choices.length && !picked.length) return null;
  const all = [...choices, ...picked.filter((id) => !choices.some((c) => c.id === id)).map((id) => ({ id, label: id }))];
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
      <legend style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)" }}>Which workspaces' agents get an ID</legend>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{fenceText(picked, all)}. Each ID also names the workspace, so the server can see where the agent was working.</div>
      {all.map((c) => (
        <Checkbox key={c.id} checked={picked.includes(c.id)} label={c.label}
          onChange={(on) => onChange(on ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />
      ))}
    </fieldset>
  );
}
