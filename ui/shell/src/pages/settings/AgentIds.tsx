// Settings › MCP servers › Agent IDs (Labs, `labs.agentids`). Mini signs each agent a short-lived Workload
// Authorization Grant for the MCP servers set to use them; this group is where the person names the issuer address,
// copies the two documents to publish there, and sees which agent got an ID for which server.
import { useEffect, useState } from "preact/hooks";
import { Button, Checkbox, ErrorNote, Field } from "@mini/kit";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { useAction, useLoad } from "../common/hooks";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { Setting, SettingGroup } from "./SettingsUi";
import { byAgent, docText, issuerProblem, keyLine, liveGrants, nextKeyText, nextStep, rotateConfirmText, rotationUntil, type AgentIdsStatus } from "./agentIdsModel";
import "./agentIds.css";

export function AgentIds({ wagServers, toast }: { wagServers: number; toast: PageProps["toast"] }) {
  const st = useLoad(() => api.agentIds(), []);
  const act = useAction();
  const [draft, setDraft] = useState<string | undefined>();
  const [now, setNow] = useState(() => Date.now());
  // The time the old key would stay published until, fixed when the confirmation opens.
  const [rotating, setRotating] = useState<number | undefined>();
  // The confirmation's "The key leaked" box: drop the old key from the public keys at once.
  const [leaked, setLeaked] = useState(false);
  const data: AgentIdsStatus | undefined = st.data;
  // A new ID was signed somewhere in Mini, or a switch changed (this lab's, from another window): show it at once.
  useEffect(() => {
    const tap = (ev: { type: string; keys?: unknown }) => {
      if (ev.type === "wag.issued") { void st.reload(); return; }
      if (ev.type !== "settings.changed") return;
      const keys = Array.isArray(ev.keys) ? ev.keys : [];
      if (!keys.length || keys.some((k) => typeof k === "string" && (k === "labs.agentids" || k === "labs" || k.startsWith("mcp.")))) void st.reload();
    };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, []);
  const live = liveGrants(data?.recent ?? [], now);
  // Tick only while an ID is alive, so a quiet page costs nothing.
  useEffect(() => {
    if (!live.length) return;
    const t = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(t);
  }, [now, live.length]);
  // The lab is on (the caller checked), so a load that has no answer yet says so instead of leaving a gap.
  if (!data) {
    if (!st.error && !st.loading) return null;
    return (
      <SettingGroup id="agent-ids" title="Agent IDs">
        {st.error ? <ErrorState error={st.error} cause={st.cause} onRetry={st.reload} title="Mini cannot load Agent IDs" safe="Your keys and the issuer address were not changed." />
          : <Loading rows={2} />}
      </SettingGroup>
    );
  }
  if (!data.enabled) return null;
  const value = draft ?? data.issuer ?? "";
  const problem = issuerProblem(value);
  const step = nextStep(data, wagServers);
  const save = async () => {
    if (problem) return;
    const r = await act.run(() => api.setAgentIdsIssuer(value.trim() || null));
    if (r) { setDraft(undefined); toast(value.trim() ? "Issuer address saved" : "Issuer address removed"); void st.reload(); }
  };
  const copy = async (what: string, text: string) => {
    try { await navigator.clipboard.writeText(text); toast(`${what} copied`); }
    catch { toast("Mini could not copy it. Your system did not allow it.", undefined, "error"); }
  };
  const rotate = async () => {
    const r = await act.run(() => api.rotateAgentIdsKey(leaked));
    if (r) {
      setRotating(undefined); setLeaked(false);
      toast(leaked ? "New key made and the old one taken out. Republish the public keys now." : "New key made. Copy the public keys and republish them.");
      void st.reload();
    }
  };
  const prepareNext = async () => {
    const r = await act.run(() => api.prepareNextAgentIdsKey());
    if (r) { toast(r.next ? nextKeyText(r.next.kid, r.jwksUrl) : "Next key made."); void st.reload(); }
  };
  const when = (ms: number) => new Date(ms).toLocaleString();
  const agents = byAgent(data.recent);
  return (
    <SettingGroup id="agent-ids" title="Agent IDs" sub={`Each agent signs in with its own ID that Mini signs and that lasts ${data.ttlSeconds} seconds, instead of a shared key.`}>
      {step && <div class="muted" role="note" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-1) 0" }}>Next: {step}</div>}
      <Setting id="agent-ids-issuer" title="Issuer address" sub="Where you publish Mini's public keys for the servers' sign-in services to read."
        help="A server's sign-in service trusts this address once. Mini can't serve it from this computer, so publish the two documents below there, on any https site you control."
        control={<Button disabled={act.busy || !!problem || value.trim() === (data.issuer ?? "")} onClick={save}>Save</Button>} />
      <Field label="Issuer address" value={value} onInput={setDraft} placeholder="https://ids.example.com/mini" mono error={problem} />
      {data.discovery !== undefined && data.discoveryUrl && (
        <Setting id="agent-ids-discovery" title="Discovery document" sub={<span class="mono">{data.discoveryUrl}</span>}
          control={<Button icon="copy" onClick={() => void copy("Discovery document", docText(data.discovery))}>Copy</Button>} />
      )}
      {data.jwks !== undefined && (
        <Setting id="agent-ids-keys" title="Public keys" sub={data.jwksUrl ? <span class="mono">{data.jwksUrl}</span> : "Publish these next to the discovery document."}
          help="Only the public half. The private key stays on this computer."
          control={<Button icon="copy" onClick={() => void copy("Public keys", docText(data.jwks))}>Copy</Button>} />
      )}
      {data.kid && (
        <Setting id="agent-ids-rotate" title="Signing key" sub={keyLine(data.kid, data.previous, now, when, data.next)}
          help="Rotating makes a new key that signs from then on and deletes the old private key. The old public key stays in the public keys for a while, so servers that kept a copy keep working while you republish. Publish the next key first to have it in the public keys before it signs."
          control={(
            <span style={{ display: "inline-flex", gap: "var(--sp-1)" }}>
              {!data.next && <Button size="sm" kind="ghost" disabled={act.busy} onClick={() => { act.setError(undefined); void prepareNext(); }}>Publish next key</Button>}
              <Button size="sm" kind="ghost" disabled={act.busy} onClick={() => { act.setError(undefined); setLeaked(false); setRotating(rotationUntil(Date.now(), data.graceSeconds)); }}>Rotate key</Button>
            </span>
          )} />
      )}
      <Setting id="agent-ids-live" title="Alive now" sub={live.length ? "Each badge is one agent's ID. Its ring empties as it runs out, and nobody can use it after." : "No ID is alive. An agent gets one the moment it calls a server set to Agent IDs."} />
      {live.length > 0 && (
        <ul class="agent-id-badges" aria-label="Agent IDs alive now">
          {live.map(({ grant, left, seconds }) => (
            <li key={grant.jti} class="agent-id-badge" style={{ "--left": String(left) }} aria-label={`${grant.nickname || grant.agentId} for ${grant.server}, ${seconds} seconds left`}>
              <span class="ring" aria-hidden="true" />
              <span class="who">{grant.nickname || grant.agentId}</span>
              <span class="where muted">{grant.server}{grant.scope ? ` · ${grant.scope}` : ""}</span>
              <span class="left mono">{seconds}s</span>
            </li>
          ))}
        </ul>
      )}
      <Setting id="agent-ids-recent" title="Recent IDs" sub={agents.length ? `${data.recent.length} given to ${agents.length} ${agents.length === 1 ? "agent" : "agents"}` : "None yet. They show here when an agent uses a server set to Agent IDs."} />
      {agents.length > 0 && (
        <ul aria-label="Agents that got an ID" style={{ margin: 0, padding: "0 0 var(--sp-2) var(--sp-4)", fontSize: "var(--fs-sm)" }}>
          {agents.map((a) => (
            <li key={a.sub}><b style={{ fontWeight: "var(--fw-semibold)" }}>{a.name}</b> <span class="muted">· {a.count} for {a.servers.join(", ")} · last {new Date(a.last).toLocaleString()}</span><span class="mono muted" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{a.sub}</span></li>
          ))}
        </ul>
      )}
      <ErrorNote error={rotating === undefined ? act.error ?? st.error : st.error} />
      {rotating !== undefined && (
        <ConfirmDialog title="Rotate the Agent IDs key?" confirm={leaked ? "Rotate and take out" : "Rotate key"} danger={leaked} busy={act.busy} error={act.error} onClose={() => { setRotating(undefined); setLeaked(false); }} onConfirm={() => { if (!act.busy) void rotate(); }}>
          <div style={{ fontSize: "var(--fs-body)" }}>{rotateConfirmText(when(rotating), data.jwksUrl, { leaked, nextKid: data.next?.kid })}</div>
          <Checkbox checked={leaked} onChange={setLeaked} disabled={act.busy} label="The key leaked" sub="Take the old key out of the public keys now, with no grace period." />
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}
