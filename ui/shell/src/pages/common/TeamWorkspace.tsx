// The shared "make somewhere to work" step: shown in first-run onboarding (after a portal is set up or joined) and in Settings
// › Workspaces, for every signed-in portal that has no organisation or an organisation with no workspace (pages/common/teamLogic.ts).
import { useRef, useState } from "preact/hooks";
import { Button, Empty, ErrorNote, Field, Pill, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { contexts, refreshContexts, switchContext } from "../../state";
import { useAction } from "./hooks";
import { createTeamSpace, defaultTeamName, DEFAULT_TEAM_WORKSPACE, TEAM_PLACEHOLDER, teamError, teamGaps, validateTeamForm, type TeamErrors, type TeamGap } from "./teamLogic";

const host = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

type Draft = { team: string; workspace: string };
/** What was typed, per portal gap. The form is replaced by an "offline" card while the portal cannot be reached and comes back afterwards: the names must come back with it. */
const drafts = new Map<string, Draft>();
/** Forgets every draft (tests). In the product a draft goes when it is submitted or when its account is no longer signed in. */
export const clearTeamDrafts = () => drafts.clear();
const accountKey = (account: TeamGap["account"]) => `${JSON.stringify([account.id, account.user.id, account.portalUrl])}/`;
const draftKey = (gap: TeamGap) => accountKey(gap.account) + (gap.kind === "no-org" ? "" : gap.org.id);
/** Drops the typed names of an account that was removed or signed out, so they do not stay in memory for the session. */
contexts.subscribe((tree) => {
  if (!drafts.size) return;
  const live = (tree?.accounts ?? []).filter((a) => a.status !== "signed_out").map(accountKey);
  for (const k of [...drafts.keys()]) if (!live.some((prefix) => k.startsWith(prefix))) drafts.delete(k);
});

/** One portal's gap: a short explanation and the form (or, for a member who cannot create one, what to do). */
export function TeamWorkspace({ gap, onDone }: { gap: TeamGap; onDone?: () => void }) {
  const noOrg = gap.kind === "no-org";
  const key = draftKey(gap);
  // The same form can stay mounted while the organisation list changes; read only this exact gap's draft.
  const f = drafts.get(key) ?? { team: defaultTeamName(gap.account), workspace: DEFAULT_TEAM_WORKSPACE };
  const [, redraw] = useState(0);
  const setF = (next: Draft) => { drafts.set(key, next); redraw(n => n + 1); };
  const [validation, setValidation] = useState<{ key: string; errors: TeamErrors }>();
  const [problem, setProblem] = useState<{ key: string; message: string }>();
  const errs = validation?.key === key ? validation.errors : {};
  const act = useAction();
  const sending = useRef(false);
  const where = host(gap.account.portalUrl);

  if (gap.kind === "no-workspace" && !gap.canCreate) {
    return (
      <Empty icon="layers" title={`You are in ${gap.org.name}, but not in a workspace yet`}
        sub="Ask an owner or admin of the organisation to add you to one. It will appear here and in the sidebar as soon as they do." />
    );
  }

  const create = async () => {
    if (sending.current || !teamGaps(contexts.peek()).some(current =>
      draftKey(current) === key && (current.kind === "no-org" || current.canCreate))) return;
    const submitted = drafts.get(key) ?? f;
    const e = validateTeamForm(submitted, gap);
    setValidation({ key, errors: e });
    if (Object.keys(e).length) return;
    setProblem(undefined);
    sending.current = true;
    let createdKey: string | undefined;
    try {
      const ok = await act.run(async () => {
        try {
          const ctx = await createTeamSpace(api, gap, submitted, orgId => {
            const account = accountKey(gap.account);
            if (!contexts.peek()?.accounts.some(row => row.status !== "signed_out" && accountKey(row) === account)) return;
            createdKey = account + orgId;
            // Only the exact organisation just acknowledged by Portal inherits this submitted workspace name.
            if (!drafts.has(createdKey)) drafts.set(createdKey, submitted);
          });
          await refreshContexts();
          await switchContext(ctx);
          drafts.delete(key);
          if (createdKey) drafts.delete(createdKey);
          return true;
        } catch (err) {
          await refreshContexts().catch(() => {}); // a half-made team can now offer its exact workspace-only draft
          setProblem({ key: createdKey ?? key, message: teamError(err, gap) });
          return false;
        }
      });
      if (ok) onDone?.();
    } finally { sending.current = false; }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", minWidth: 0 }}>
        <Pill kind="ok" dot>Connected</Pill>
        <span class="muted ell" style={{ fontSize: textPx(12.5) }}>{gap.account.user.email} · {where}</span>
      </div>
      <div style={{ fontSize: "var(--fs-body)" }}>
        {noOrg
          ? "This portal has no team yet. Name your team and its first workspace, which is where shared apps, tasks and files live."
          : `${gap.org.name} has no workspace yet. Create the first one, which is where shared apps, tasks and files live.`}
      </div>
      {noOrg && <Field label="Team name" value={f.team} onInput={(v) => setF({ ...f, team: v })} error={errs.team} autoFocus onEnter={create} placeholder={TEAM_PLACEHOLDER} />}
      <Field label="First workspace" value={f.workspace} onInput={(v) => setF({ ...f, workspace: v })} error={errs.workspace} autoFocus={!noOrg} onEnter={create} placeholder={DEFAULT_TEAM_WORKSPACE} hint="You can add more later in Settings." />
      <div><Button kind="primary" onClick={create} disabled={act.busy}>{act.busy ? "Creating..." : noOrg ? "Create team and workspace" : "Create workspace"}</Button></div>
      <ErrorNote error={problem?.key === key ? problem.message : undefined} />
    </div>
  );
}
