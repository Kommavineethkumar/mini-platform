// Settings > MCP servers (PAR7/H25): the servers Mini connects to as a client. Consent is once per server.
import { useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Pill, Select, Table, TextArea, tidyPath } from "@mini/kit";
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
import { RowMenu, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { SettingsNone } from "./SettingsNone";
import { tildePath } from "./pathWords";
import { McpSignInDialog, reasonOf } from "./McpSignIn";
import { McpTools } from "./McpTools";
import { commandWarnings, missingKeys, openAddress, readPaste, withKeys, type McpKey } from "./mcpPaste";
import { EFFECT_TEXT, MCP_PRESETS, STATUS_META, bodyOf, consentLines, consentText, draftOfServer, emptyMcpDraft, envWithToken, presetDraft, presetProblems, primaryAction, toolsLine, validateMcp, type McpDraft, type McpPreset, type McpPresetId, type McpServer } from "./mcpServersModel";

export function McpServers(props: PageProps) {
  const list = useLoad(() => api.mcpServers(), []);
  // A server started, stopped, failed or was edited elsewhere: the host says so, and the list follows.
  useWatch(() => mcpTick.value, () => { void list.reload(); });
  const act = useAction();
  const [editing, setEditing] = useState<{ editing: boolean; draft: McpDraft } | undefined>();
  const [consent, setConsent] = useState<McpServer | undefined>();
  const [looking, setLooking] = useState<string | undefined>();
  const [signingIn, setSigningIn] = useState<string | undefined>();
  const canLimit = list.data?.canLimit === true;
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
    const r = await act.run(() => api.mcpAction(s.name, action).catch((e: unknown) => {
      // It answers only to people who signed in: that is the next step, not a fault.
      if (action !== "start" || reasonOf(e) !== "needs_sign_in") throw e;
      setSigningIn(s.name);
      return null;
    }));
    if (r === null) return void list.reload();
    // Just allowed: what it can do is the next thing to know, and the place to turn a part of it off.
    if (r && action === "start" && !s.consented) setLooking(s.name);
    else if (r) props.toast(action === "start" ? `${s.name} started` : action === "stop" ? `${s.name} stopped` : action === "enable" ? `${s.name} is on` : `${s.name} is off`);
    void list.reload();
  };
  const shown = servers.find((s) => s.name === looking);
  const press = (s: McpServer) => {
    if (s.enabled && s.waiting) return setLooking(s.name);
    const p = primaryAction(s);
    if (!p) return;
    if (p.action === "sign-in") setSigningIn(s.name);
    else if (p.action === "start" && !s.consented) setConsent(s); else void run(s, p.action);
  };
  const signOut = (s: McpServer) => askConfirm({
    title: `Sign out of ${s.name}?`, body: "The agent can't use its tools until you sign in again. What it already did there stays.", confirm: "Sign out",
    run: async () => {
      const r = await act.run(() => api.mcpSignOut(s.name));
      if (r) props.toast(r.told === false ? `Signed out here, but ${s.name} could not be told. Remove Mini on its own page too.` : `Signed out of ${s.name}`);
      void list.reload();
    },
  });

  return (
    <>
      <SectionHead title="Tools for the agent" sub="Let the agent use other services and programs. You choose which, and what they may do." />
      <SettingGroup id="mcp-servers-list" title="Services and programs" sub={list.data?.path ? <>Saved in <span class="mono" title={list.data.path}>{tildePath(tidyPath(list.data.path))}</span></> : undefined}>
        <Setting id="add-server" title="Add tools" sub="Nothing starts before you allow it." help="Many services offer tools for AI assistants (MCP servers). Mini starts one only when it is needed, and asks again if it changes."
          control={<Button icon="plus" onClick={() => setEditing({ editing: false, draft: { ...emptyMcpDraft(), sandbox: canLimit } })}>Add tools</Button>} />
        <div ref={table} class="set-list mcp-list">
        {labPremended.value && serverFix && <ErrorState title="One of them cannot start" error={serverFix.message} fix={serverFix} />}
        {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot load this list" safe="Nothing was changed." />
          : list.loading && !list.data ? <Loading rows={2} />
          : (
            <Table<McpServer> rows={servers}
              empty={<SettingsNone icon="server" title="Nothing added yet" sub="Add a service, like Slack or Figma, and the agent can use its tools." />}
              columns={[
                { key: "n", title: "Name", render: (s) => <span><b style={{ fontWeight: "var(--fw-semibold)" }}>{s.name}</b><span class="muted mono" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{s.transport === "stdio" ? [s.command, ...(s.args ?? [])].join(" ") : s.url}</span></span> },
                { key: "t", title: "What it can do", render: (s) => (s.tools.length ? <Button size="sm" kind="ghost" class="mcp-what" label={`${toolsLine(s)}, ${s.name}`} onClick={() => setLooking(s.name)}>{toolsLine(s)}</Button> : <span class="muted">Not known yet</span>) },
                { key: "s", title: "Status", render: (s) => <span><Pill kind={STATUS_META[s.status].pill}>{STATUS_META[s.status].text}</Pill>{s.error && <span style={{ display: "block", fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{s.error}</span>}{primaryAction(s)?.label === "Give more access" && <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>One of its tools wants more</span>}</span> },
                { key: "a", title: "", width: 150, align: "right", render: (s) => { const p = s.enabled && s.waiting ? { label: "Look at changes" } : primaryAction(s); return p ? <Button size="sm" disabled={act.busy} onClick={() => press(s)}>{p.label}</Button> : null; } },
                { key: "m", title: "", width: 44, align: "right", render: (s) => (
                  <RowMenu label={`Server ${s.name}`} items={[
                    ...(s.enabled && s.status === "running" && (s.waiting || primaryAction(s)?.action !== "stop") ? [{ text: "Stop", icon: "stop", run: () => void run(s, "stop") }] : []),
                    { text: "Edit", icon: "edit", run: () => setEditing({ editing: true, draft: draftOfServer(s) }) },
                    ...(s.enabled && s.signIn?.state === "in" && !s.signIn.wants ? [{ text: "Sign in again", icon: "key", run: () => setSigningIn(s.name) }] : []),
                    ...(s.signIn?.state === "in" ? [{ text: "Sign out…", icon: "logout", run: () => signOut(s) }] : []),
                    ...(s.enabled ? [{ text: "Turn off", icon: "pause", run: () => void run(s, "disable") }] : []),
                    { text: "Remove…", icon: "trash", danger: true, run: () => askConfirm({
                      title: `Remove ${s.name}?`,
                      body: "Mini stops it and forgets its settings. The agent loses its tools until you add it again. A key you gave it stays in your Vault." + (s.signIn?.state === "in" ? " Mini also signs out of it." : ""),
                      confirm: "Remove", danger: true,
                      run: async () => { const ok = await act.run(() => api.mcpDelete(s.name)); if (ok !== undefined) props.toast(`${s.name} removed`); void list.reload(); },
                    }) },
                  ]} />) },
              ]} />
          )}
        </div>
        <ErrorNote error={act.error} />
        <Setting id="mcp-secrets" title="Keys and tokens" sub="A key you type here is kept in your Vault."
          help={<>Mini fills it in when the service is used, and the agent never sees it. In a settings file, write <span class="mono">vault:&lt;item id&gt;</span> as the value.</>}
          control={<Button onClick={() => props.navigate("settings", { section: "vault" })}>Open Vault</Button>} />
      </SettingGroup>

      {labAgentIds.value && <AgentIds wagServers={servers.filter((s) => s.wag).length} toast={props.toast} />}

      {consent && (
        <Dialog title={`Allow ${consent.name}?`} width={480} onClose={() => setConsent(undefined)}
          footer={<><Button onClick={() => setConsent(undefined)}>Not now</Button><Button kind="primary" onClick={() => { const s = consent; setConsent(undefined); void run(s, "start"); }}>Allow and start</Button></>}>
          <div class="mcp-does">{consent.transport === "stdio" ? "Mini will run this program:" : "Mini will connect to:"}</div>
          <div class="mcp-run">{consentText(consent)}</div>
          <ul class="mcp-lines">
            {(consent.transport === "stdio" ? commandWarnings(consent.command ?? "", consent.args ?? []) : openAddress(consent.url) ? ["This address is not encrypted. Others on the network could read what is sent, a key too."] : []).map((w) => <li key={w} class="warn">{w}</li>)}
            {consentLines(consent, (p) => tildePath(tidyPath(p))).map((l) => <li key={l}>{l}</li>)}
          </ul>
        </Dialog>
      )}
      {signingIn && <McpSignInDialog name={signingIn} onClose={() => { setSigningIn(undefined); void list.reload(); }}
        onOpenVault={() => { setSigningIn(undefined); props.navigate("settings", { section: "vault" }); }}
        onDone={() => {
          const s = servers.find((x) => x.name === signingIn), first = !s?.tools.length;
          setSigningIn(undefined);
          // Signed in to be used: it starts, and the first time what it can do is shown.
          void act.run(() => api.mcpAction(signingIn, "start")).then((r) => { if (r && first) setLooking(signingIn); else if (r) props.toast(`Signed in to ${signingIn}`); void list.reload(); });
        }} />}
      {shown && <McpTools server={shown} toast={props.toast} onClose={() => setLooking(undefined)} onChanged={() => void list.reload()} />}
      {editing && <ServerDialog {...editing} canLimit={canLimit} others={servers.map((s) => s.name)} onClose={() => setEditing(undefined)}
        onOpenVault={() => { setEditing(undefined); props.navigate("settings", { section: "vault" }); }}
        onSaved={(s) => {
          setEditing(undefined);
          void list.reload();
          // The next question right away: added and not allowed yet, it does nothing.
          if (!editing.editing && !s.consented) setConsent(s); else props.toast(editing.editing ? `${s.name} updated` : `${s.name} added`);
        }} />}
    </>
  );
}

interface ServerDialogProps { editing: boolean; draft: McpDraft; others: string[]; canLimit: boolean; onClose: () => void; onOpenVault: () => void; onSaved: (s: McpServer) => void }

function ServerDialog({ editing, draft, others, canLimit, onClose, onOpenVault, onSaved }: ServerDialogProps) {
  const [d, setD] = useState<McpDraft>(draft);
  // Decided once, so clearing a field while typing does not fold it away; a save error in it opens it again.
  const [moreOpen] = useState(!!(draft.cwd || draft.env));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const act = useAction();
  // Start from (adding only): what was pasted, or a preset, fills the draft; `generated` is what it filled, so a later edit by
  // hand is noticed.
  const [presetId, setPresetId] = useState<McpPresetId | "">("");
  const [tokenId, setTokenId] = useState("");
  const [generated, setGenerated] = useState<McpDraft>(draft);
  const [pasted, setPasted] = useState("");
  const [keys, setKeys] = useState<McpKey[]>([]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const preset = MCP_PRESETS.find((p) => p.id === presetId);
  const read = !editing && !preset ? readPaste(pasted, others, canLimit) : undefined;
  const choosePreset = (id: McpPresetId | "") => {
    const apply = () => {
      const p = MCP_PRESETS.find((x) => x.id === id);
      const next = p ? { ...presetDraft(p, "", others), sandbox: canLimit } : draft;
      setPresetId(id); setTokenId(""); setGenerated(next); setD(next); setErrs({}); setPasted(""); setKeys([]); setTyped({});
    };
    if (JSON.stringify(d) === JSON.stringify(generated)) apply();
    else askConfirm({ title: "Replace what you typed?", body: "Picking another starting point replaces the fields you have filled in.", confirm: "Replace", run: apply });
  };
  const paste = (text: string) => {
    setPasted(text);
    const r = readPaste(text, others, canLimit);
    const next = r.ok ? { ...r.draft, sandbox: r.draft.transport === "stdio" && canLimit } : draft;
    setD(next); setGenerated(next); setKeys(r.ok ? r.keys : []); setErrs({});
  };
  const save = async () => {
    const full = withKeys(d, keys, typed);
    const e: Record<string, string> = { ...validateMcp(full, others, editing), ...missingKeys(keys, typed), ...(preset ? presetProblems(preset, d) : {}) };
    // With nothing read yet, the one thing to fix is the box, not the fields under it.
    if (read && !read.ok && !d.command && !d.url) { setErrs({ paste: read.problem }); return; }
    setErrs(e);
    if (Object.keys(e).length) return;
    const saved = await act.run(() => api.mcpPut(d.name, bodyOf(full)));
    if (saved !== undefined) onSaved(saved);
  };
  const hidden = ["name", "command", "url", "env", "headers", "wagTokenUrl", "wagAudience"].some((k) => errs[k]);
  const fields = (
    <>
      <Field label="Name" value={d.name} onInput={(v) => setD({ ...d, name: v })} placeholder="files" mono error={errs.name} disabled={editing} autoFocus={editing} hint="Small letters, digits, - and _." />
      <Select label="How Mini reaches it" value={d.transport} onChange={(v) => setD({ ...d, transport: v, sandbox: v === "stdio" && canLimit })} options={[{ value: "stdio", label: "Run a program on this computer" }, { value: "http", label: "Connect to a web address" }]} />
      {d.transport === "stdio" ? (
        <>
          <Field label="Command" value={d.command} onInput={(v) => setD({ ...d, command: v })} placeholder="npx" mono error={errs.command} />
          <Field label="Arguments" value={d.args} onInput={(v) => setD({ ...d, args: v })} placeholder={`-y @modelcontextprotocol/server-filesystem "${pathExample("/Users/me/docs")}"`} mono />
          {editing ? (
            /* Simple first (docs/dev/SIMPLE_FIRST.md): the optional fields wait under one fold, open whenever one is filled in
               or has a problem, so nothing set is ever hidden. */
            <details class="set-disc" open={moreOpen || !!errs.env}>
              <summary>More options · folder, environment</summary>
              {optional()}
            </details>
          ) : optional()}
        </>
      ) : (
        <>
          <Field label="Address" value={d.url} onInput={(v) => setD({ ...d, url: v })} placeholder="https://mcp.example.com/mcp" mono error={errs.url} />
          <Field label="Headers" value={d.headers} onInput={(v) => setD({ ...d, headers: v })} placeholder="X-Team: design" mono error={errs.headers} hint="One Name: value per line. Keys go to your Vault." />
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
    </>
  );
  function optional() {
    return (
      <>
        <Field label="Folder" value={d.cwd} onInput={(v) => setD({ ...d, cwd: v })} placeholder="Optional" mono />
        <Field label="Environment" value={d.env} onInput={(v) => setD({ ...d, env: v })} placeholder="API_KEY=…" mono error={errs.env} hint="One NAME=value per line. Keys go to your Vault." />
      </>
    );
  }
  const found = d.command || d.url;
  return (
    <Dialog title={editing ? `Edit ${d.name}` : "Add tools"} width={520} onClose={onClose} typed={[d, pasted, typed]}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Saving…" : editing ? "Save" : "Continue"}</Button></>}>
      {!editing && (
        <>
          <Select label="Start from" value={presetId} onChange={choosePreset}
            options={[{ value: "", label: "An address or a command" }, ...MCP_PRESETS.map((p) => ({ value: p.id, label: p.name }))]} />
          {preset ? (
            <PresetGuide preset={preset} value={tokenId} error={errs.token} onOpenVault={onOpenVault}
              onPick={(id) => { const next = { ...d, env: envWithToken(preset, d.env, id) }; setTokenId(id); setD(next); if (JSON.stringify(d) === JSON.stringify(generated)) setGenerated(next); setErrs({ ...errs, token: "" }); }} />
          ) : (
            <TextArea label="Address or command" value={pasted} onInput={paste} rows={Math.min(8, Math.max(2, pasted.split("\n").reduce((n, l) => n + Math.ceil((l.length || 1) / 52), 0)))} placeholder="https://mcp.example.com/mcp" mono error={errs.paste || (pasted.trim() && read && !read.ok ? read.problem : undefined)}
              hint={found ? <>{d.transport === "http" ? "Connects to a web address" : "Runs a program on this computer"}, as <b>{d.name}</b>.</> : "Copy it from the service's page, where it says MCP. The whole block of settings works too."} />
          )}
          {keys.map((k) => (
            <Field key={k.name} type="password" label={k.optional ? `${k.label} (if it needs one)` : k.label} value={typed[k.name] ?? ""} onInput={(v) => { setTyped({ ...typed, [k.name]: v }); setErrs({ ...errs, [k.name]: "" }); }} error={errs[k.name] || undefined} hint="Kept in your Vault. The agent never sees it." />
          ))}
        </>
      )}
      {editing && fields}
      {d.transport === "stdio" && found && (canLimit || d.sandbox ? (
        <Checkbox checked={d.sandbox} onChange={(v) => setD({ ...d, sandbox: v })} label="Keep it to its own folder"
          sub="It can use the internet and the places its command names. Your other files stay closed to it." />
      ) : <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This computer cannot keep a program to its own folder, so it can open anything you can.</div>)}
      {!editing && (
        <details class="set-disc" open={hidden}>
          <summary>More options · name, folder, what its tools do</summary>
          {fields}
        </details>
      )}
      <ErrorNote error={act.error} />
      {vaultShut(act.error) && <Button onClick={onOpenVault}>Open Vault</Button>}
    </Dialog>
  );
}

/** The host could not keep a key because the Vault is locked: the way there stands beside the reason. */
const vaultShut = (error: unknown): boolean => /unlock your vault/i.test(error instanceof Error ? error.message : String(error ?? ""));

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
