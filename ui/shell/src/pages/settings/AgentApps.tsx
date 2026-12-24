// Settings › Agent › Access › Apps agents may use: one choice an app, saved as it is made. An app's own page in the Library has
// the same choice for that app (`AgentUseSection`). The host keeps and enforces it, for helpers and scheduled jobs too.
import { ErrorNote, Section, Select, SettingRow } from "@mini/kit";
import { api } from "../../api/client";
import { useAction, useLoad } from "../common/hooks";
import { ErrorState, Loading } from "../common/ui";
import { AGENT_USES, agentApps, stillReaches, type AgentApp, type AgentUse } from "./agentAppsModel";
import { LongList } from "./LongList";
import { Setting, SettingGroup } from "./SettingsUi";

function useAgentApps() {
  const list = useLoad(async () => agentApps((await api.actions()) ?? []), []);
  const act = useAction();
  const choose = (app: AgentApp, use: AgentUse) => void act.run(() => api.setAgentUse(app.id, use)).then((ok) => {
    if (ok !== undefined) list.set((list.data ?? []).map((a) => (a.id === app.id ? { ...a, use } : a)));
  });
  return { list, act, choose };
}

const Choice = ({ app, busy, onChange }: { app: AgentApp; busy: boolean; onChange: (use: AgentUse) => void }) => (
  <Select ariaLabel={`What agents may do with ${app.name}`} width={160} value={app.use} disabled={busy} onChange={(v) => onChange(v as AgentUse)} options={AGENT_USES} />
);

export function AgentApps() {
  const { list, act, choose } = useAgentApps();
  const rows = list.data ?? [];
  return (
    <SettingGroup id="agent-apps" title="Apps agents may use" sub="This also holds for helpers and scheduled jobs. What you do yourself is never limited.">
      {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot list your apps" safe="Your choices were not changed, and they still apply." />
        : !list.data ? <Loading rows={3} />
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

/** The same choice on an app's own page in the Library. Nothing for an app that gives agents nothing to do. */
export function AgentUseSection({ appId }: { appId: string }) {
  const { list, act, choose } = useAgentApps();
  const app = list.data?.find((a) => a.id === appId);
  if (!app) return null;
  return (
    <div data-app-section="agent-use"><Section title="Agents">
      <div class="card" style={{ padding: "var(--sp-05) var(--sp-4)" }}>
        <SettingRow first title="What agents may do here" sub={stillReaches(app, list.data ?? []) ?? "This also holds for helpers and scheduled jobs."}
          control={<Choice app={app} busy={act.busy} onChange={(use) => choose(app, use)} />} />
      </div>
      <ErrorNote error={act.error} />
    </Section></div>
  );
}
