// Settings › Agent › Access › Apps agents may use: one choice an app, saved as it is made. An app's own page in the Library has
// the same choice for that app (`AgentUseSection`). The host keeps and enforces it, for helpers and scheduled jobs too.
import { ErrorNote, Section, Select, SettingRow } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { ErrorState, Loading } from "../common/ui";
import { AGENT_APP } from "../../state/labs";
import { AGENT_USES, agentApps, keptUse, reachesByOthers, stillReaches, type AgentApp, type AgentUse } from "./agentAppsModel";
import { LongList } from "./LongList";
import { Setting, SettingGroup } from "./SettingsUi";

const Choice = ({ app, busy, onChange }: { app: AgentApp; busy: boolean; onChange: (use: AgentUse) => void }) => (
  <Select ariaLabel={`What agents may do with ${app.name}`} width={220} value={app.use} disabled={busy} onChange={(v) => onChange(v as AgentUse)} options={AGENT_USES} />
);

export function AgentApps() {
  const list = useLoad(async () => agentApps((await api.actions()) ?? []), []);
  const act = useAction();
  const choose = (app: AgentApp, use: AgentUse) => void act.run(() => api.setAgentUse(app.id, use)).then((ok) => {
    if (ok !== undefined) list.set((list.data ?? []).map((a) => (a.id === app.id ? { ...a, use } : a)));
  });
  const rows = list.data ?? [];
  return (
    <SettingGroup id="agent-apps" title="Apps agents may use" sub="This also holds for helpers and scheduled jobs. What you do yourself is never limited.">
      {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot list your apps" safe="Your choices were not changed, and they still apply." />
        : !list.data ? <Loading rows={3} />
        : !rows.length ? <div class="set-only">No app here has anything for agents to use yet.</div>
        : (
          <LongList rows={rows} idOf={(a) => a.id} words={(a) => a.name} noun={["app", "apps"]} stays={(a) => a.use !== "all"}
            filters={[{ id: "limited", label: "Limited", keep: (a) => a.use !== "all" }]}>
            {(a) => <Setting title={a.name} sub={stillReaches(a, rows)} control={<Choice app={a} busy={act.busy} onChange={(use) => choose(a, use)} />} />}
          </LongList>
        )}
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}

/** The same choice on an app's own page in the Library, from that app's own record. Nothing for one that gives agents nothing to do. */
export function AgentUseSection({ app }: { app: { id: string; name: string; actions?: readonly unknown[] } }) {
  const none = app.id === AGENT_APP || !app.actions?.length;
  const kept = useLoad(async () => (none ? null : keptUse(await api.coreSettings(), app.id)), [app.id, none]);
  const act = useAction();
  if (none || !kept.data) return null;
  const row = { ...app, use: kept.data };
  const choose = (use: AgentUse) => void act.run(() => api.setAgentUse(app.id, use)).then((ok) => { if (ok !== undefined) kept.set(use); });
  return (
    <div data-app-section="agent-use"><Section title="Agents">
      <div class="card" style={{ padding: "var(--sp-05) var(--sp-4)" }}>
        <SettingRow first title="What agents may do here" sub={reachesByOthers(row) ?? "This also holds for helpers and scheduled jobs."} control={<Choice app={row} busy={act.busy} onChange={choose} />} />
      </div>
      <ErrorNote error={act.error} />
    </Section></div>
  );
}
