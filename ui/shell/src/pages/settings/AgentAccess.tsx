// Agent and access (A7): default mode, rules table with add/edit/delete, org rules locked.
import { useEffect, useState } from "preact/hooks";
import type { Rule, RuleDecision } from "@mini/types";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, Locked, Pill, Select, Table } from "@mini/kit";
import { pathExample } from "../../state/typedPath";
import { api } from "../../api/client";
import { useContexts } from "../common/data";
import { rulesTick } from "../../state";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { agentLimits } from "../common/agentLimits";
import { orgName } from "../common/scopes";
import { askConfirm } from "../../state/store";
import { ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { AGENT_MODES, asMode, useCoreSettings, type AgentMode } from "./core";
import { ACTOR_KINDS, DECISIONS, draftOf, emptyDraft, isOrgRule, normalise, orderRules, ruleSource, scopeText, validateRule, type RuleDraft } from "./rules";
import { Choice, ChoiceGroup, MoreOptions, RowMenu, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { AgentApps } from "./AgentApps";
import { TrustLedger } from "./TrustLedger";
import "./settingsPages.css";
import { ledgerAreasFrom } from "./trustLogic";

const PILL: Record<RuleDecision, "ok" | "warn" | "danger"> = { allow: "ok", ask: "warn", deny: "danger" };
const DLABEL: Record<RuleDecision, string> = { allow: "Allow", ask: "Ask", deny: "Deny" };

export function AgentAccess(props: PageProps) {
  const cs = useCoreSettings();
  const rules = useLoad(() => api.rules(), []);
  // Rules made elsewhere (Activity, Requests, the portal's org rules arriving): the table follows.
  useWatch(() => rulesTick.value, () => { void rules.reload(); });
  const tree = useContexts();
  const here = tree.data?.active;
  // What the organisation in front holds every agent to, whatever is chosen here. Unread, nothing is said.
  const limits = useLoad(() => here?.account && here.org ? api.policyIn(here).then((p) => ({ org: here.org, says: agentLimits(p) }), () => undefined) : Promise.resolve(undefined), [here?.account, here?.org, here?.workspace]).data;
  const modeAct = useAction();
  const del = useAction();
  const [editing, setEditing] = useState<{ id?: string; draft: RuleDraft } | undefined>();

  // "Make a rule…" from Activity opens the dialog with a suggestion.
  const suggested = props.params?.newRule as Partial<RuleDraft> | undefined;
  useEffect(() => { if (suggested) setEditing({ draft: { ...emptyDraft(), ...suggested } }); }, [JSON.stringify(suggested)]);

  const mode = asMode(cs.get("agent.mode", "ask"));
  const list = orderRules(rules.data ?? []);

  return (
    <>
      <SectionHead title="Access" sub="How the agent acts, where, and what it needs to ask first." />
      <SettingGroup id="agent-mode" title="What it may do on its own" sub="The most any chat may do. A chat can be stricter, never looser.">
        {/* A mode is saved as soon as it is chosen, so the arrows only move between the cards; Space or Return chooses. */}
        <ChoiceGroup label="Default agent mode" selectOnMove={false} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))", gap: "var(--sp-25)", padding: "var(--sp-2) 0 var(--sp-35)" }}>
          {AGENT_MODES.map((m) => (
            <Choice name={m.value} selected={mode === m.value} title={m.title} sub={m.sub} onClick={() => void modeAct.run(() => cs.save("agent.mode", m.value as AgentMode))} />
          ))}
        </ChoiceGroup>
        {limits?.org === here?.org && !!limits?.says.length && <p class="muted" data-agent-limits="" style={{ margin: "0 0 var(--sp-35)", fontSize: "var(--fs-sm)" }}><Icon name="lock" size={12} /> {orgName(tree.data, here?.org) ?? "Your organisation"} decides this too: {limits?.says.join(" ")}</p>}
        <ErrorNote error={modeAct.error ?? cs.error} />
      </SettingGroup>

      <AgentApps />

      {/* Round two hundred and sixty-eight: a later read of the rules that failed is said by the ledger where its lines come from them. */}
      {rules.data && <TrustLedger rules={rules.data} orgNameOf={(id) => orgName(tree.data, id)} reload={() => void rules.reload()} toast={(t, o) => props.toast(t, undefined, o?.quiet ? "quiet" : undefined)}
        rulesFailed={rules.error ? { error: rules.error, cause: rules.cause, retry: rules.reload } : undefined}
        focusLine={typeof props.params?.line === "string" ? props.params.line : undefined} focusAreas={ledgerAreasFrom(props.params?.areasOf)} />}

      {/* Simple first: the rule table is for people who write their own rules. Open by itself once a rule exists (yours or
          your organisation's), when the rules could not be read, and while a rule is being added or edited. */}
      <MoreOptions groups name="rules-more" summary="Advanced rules · always allow, ask or deny a kind of action" open={list.length > 0 || !!rules.error || !!editing}>
      <SettingGroup id="rules" title="Rules" sub="The patterns behind the list above, checked before every action. Your organisation's rules win and are locked.">
        <Setting id="add-rule" title="Add rule" sub="Always allow, ask or deny a kind of action."
          help={<>The first matching rule wins. Use * as a wildcard, like <span class="mono">terminal.*</span>.</>}
          control={<Button icon="plus" onClick={() => setEditing({ draft: emptyDraft() })}>Add rule</Button>} />
        <div class="set-list">
          {rules.error && !rules.data ? <ErrorState error={rules.error} cause={rules.cause} onRetry={rules.reload} title="Mini cannot load the rules" safe="Your rules were not changed, and they still apply." />
            : rules.loading && !rules.data ? <Loading rows={3} />
            : (
              <Table<Rule> rows={list}
                empty={<Empty icon="shield" title="No rules yet" sub="Without rules the agent follows the choice above. Add a rule to always allow, ask or deny a kind of action." />}
                columns={[
                  { key: "a", title: "Action", render: (r) => <span class="mono" style={{ fontSize: "var(--fs-sm)" }}>{r.actionPattern}</span> },
                  { key: "who", title: "Who", render: (r) => ACTOR_KINDS.find((a) => a.value === r.actorKind)?.label.replace("The built-in agent", "Agent") ?? r.actorKind },
                  { key: "w", title: "Where", render: (r) => (r.where === "*" ? "Anywhere" : r.where) },
                  { key: "d", title: "Decision", render: (r) => <Pill kind={PILL[r.decision]}>{DLABEL[r.decision]}</Pill> },
                  { key: "s", title: "Scope", render: (r) => isOrgRule(r) ? <Locked text={ruleSource(r, (id) => orgName(tree.data, id))} /> : scopeText(r) },
                  { key: "m", title: "", width: 44, align: "right", render: (r) => isOrgRule(r) ? <span title="Set by your organisation" style={{ color: "var(--muted)" }}><Icon name="lock" size={13} /></span>
                    : <RowMenu label={`Rule ${r.actionPattern}`} items={[
                        { text: "Edit", icon: "edit", run: () => setEditing({ id: r.id, draft: draftOf(r) }) },
                        { text: "Delete…", icon: "trash", danger: true, run: () => askConfirm({
                          title: "Delete this rule?",
                          body: `Actions matching ${r.actionPattern} will follow the next matching rule, or what the agent may do on its own. This cannot be undone.`,
                          confirm: "Delete", danger: true,
                          run: async () => { const ok = await del.run(() => api.deleteRule(r.id)); if (ok !== undefined) { props.toast("Rule deleted"); void rules.reload(); } },
                        }) },
                      ]} /> },
                ]} />
            )}
        </div>
        <ErrorNote error={del.error} />
      </SettingGroup>
      </MoreOptions>

      {editing && <RuleDialog key={editing.id ?? "new"} id={editing.id} initial={editing.draft} others={rules.data ?? []} onClose={() => setEditing(undefined)}
        onSaved={() => { setEditing(undefined); props.toast(editing.id ? "Rule updated" : "Rule added"); void rules.reload(); }} />}
    </>
  );
}

function RuleDialog({ id, initial, others, onClose, onSaved }: { id?: string; initial: RuleDraft; others: Rule[]; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState<RuleDraft>(initial);
  const [errs, setErrs] = useState<ReturnType<typeof validateRule>>({});
  const act = useAction();
  const save = async () => {
    const e = validateRule(d, others, id);
    setErrs(e);
    if (Object.keys(e).length) return;
    const n = normalise(d);
    const ok = await act.run(() => (id ? api.updateRule(id, n) : api.createRule(n)));
    if (ok !== undefined) onSaved();
  };
  return (
    <Dialog title={id ? "Edit rule" : "Add rule"} sub="Rules are checked before every action." width={500} onClose={onClose} typed={d}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Saving…" : "Save rule"}</Button></>}>
      <Field label="Action" value={d.actionPattern} onInput={(v) => setD({ ...d, actionPattern: v })} placeholder="terminal.* or cap:vault.fill" mono error={errs.actionPattern} autoFocus
        hint="An action id with * as a wildcard. Capabilities start with cap:." />
      <Select label="Applies to" value={d.actorKind} onChange={(v) => setD({ ...d, actorKind: v })} options={ACTOR_KINDS} />
      <Field label="Where" value={d.where} onInput={(v) => setD({ ...d, where: v })} placeholder={`github.com, ${pathExample("~/projects")} or *`} error={errs.where} hint="A site, a folder, or * for anywhere." />
      <Select label="Then" value={d.decision} onChange={(v) => setD({ ...d, decision: v })} options={DECISIONS} />
      <ErrorNote error={act.error} />
    </Dialog>
  );
}
