// Pre-mended, STA-07: the three-part card for an action that was not allowed (denial.ts has the words). It reads the rules
// once to name the rule that stopped it, whose it is and since when; until then, or when the rules cannot be read, it says
// only what the refusal itself says. Its one button opens that rule in the Trust ledger, or runs the caller's own retry
// ("Ask again") for a request that was declined or expired. Nothing here changes a rule or lets anything through.
// STA-08: an organisation's policy names whose it is and the area (no button); the agent's Read mode reads your default
// mode and the policy where it was refused to say who chose Read, and opens your own mode only when you chose it.
import type { Context } from "@mini/types";
import { ErrorCard } from "@mini/kit";
import { api } from "../../api/client";
import { denialWords, ruleFor, type Denial } from "./denial";
import { useLoad } from "./hooks";
import { orgName } from "./scopes";

export function DenialCard({ denial, title, onRetry, onOpen, orgNameOf, context, level, now }: {
  denial: Denial;
  title: string;
  /** The caller's own retry: a new request for the person to answer, or the same call under the rules as they are now. */
  onRetry?: () => void;
  /** Open a Trust ledger line (`line`: "rule:<id>"), Agent and access when there is neither, or a Settings row (`to`). No
   *  button without it. */
  onOpen?: (line?: string, to?: { section: string; row: string }) => void;
  /** An organisation's name by id, for an organisation's rule or policy (the contexts the shell knows without it). */
  orgNameOf?: (id: string) => string | undefined;
  /** Where it was refused (an Activity event's context); the current workspace without it. */
  context?: Context;
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  now?: number;
}) {
  const rules = useLoad(() => (denial.ruleId ? api.rules() : Promise.resolve(undefined)), [denial.ruleId]);
  const rule = rules.loading ? undefined : ruleFor(denial, rules.data);
  // STA-08: the policy where it was refused (whose it is, and whether it keeps the agent to Read), and your default mode.
  // Read once; a failed read leaves the words that need neither.
  const ws = context?.workspace;
  const needsPolicy = denial.kind === "policy" || denial.kind === "mode";
  const policy = useLoad(() => (!needsPolicy ? Promise.resolve(undefined)
    : (ws ? api.policyIn({ account: context?.account, org: context?.org, workspace: ws }) : api.policy()).catch(() => undefined)), [needsPolicy, ws, context?.org, context?.account]);
  const settings = useLoad(() => (denial.kind === "mode" ? api.coreSettings().catch(() => undefined) : Promise.resolve(undefined)), [denial.kind]);
  // Read directly, not through the shell store, so apps that borrow this card do not pull the store in.
  const tree = useLoad(() => (needsPolicy && !orgNameOf ? api.contexts().catch(() => undefined) : Promise.resolve(undefined)), [needsPolicy, !!orgNameOf]);
  const mode = settings.data?.["agent.mode"];
  const w = denialWords(denial, {
    rule, now, canRetry: !!onRetry,
    orgNameOf: orgNameOf ?? ((id) => orgName(tree.data, id)),
    orgId: context?.org ?? policy.data?.org ?? undefined,
    ...(!settings.loading && settings.data ? { mode: typeof mode === "string" ? mode : "ask" } : {}),
    ...(!policy.loading && policy.data ? { orgPolicy: policy.data } : {}),
  });
  const action = w.open && onOpen
    ? { label: w.open.label, icon: "right", onClick: () => onOpen(w.open?.line, w.open?.to) }
    : w.again && onRetry ? { label: w.again.label, icon: "refresh", onClick: onRetry } : undefined;
  return (
    <ErrorCard
      title={title}
      tone="blocked"
      level={level}
      happened={w.happened}
      safe={w.safe}
      todo={w.todo}
      action={action}
      details={w.details}
      attrs={{ "data-denial": w.kind, ...(denial.policy ? { "data-policy": denial.policy } : {}), ...(denial.ruleId ? { "data-rule": rule ? "found" : rule === null ? "gone" : "unknown" } : {}) }}
    />
  );
}
