// Pre-mended, STA-07: the three-part card for an action that was not allowed (denial.ts has the words). It reads the rules
// once to name the rule that stopped it, whose it is and since when; until then, or when the rules cannot be read, it says
// only what the refusal itself says. Its one button opens that rule in the Trust ledger, or runs the caller's own retry
// ("Ask again") for a request that was declined or expired. Nothing here changes a rule or lets anything through.
import { ErrorCard } from "@mini/kit";
import { api } from "../../api/client";
import { denialWords, ruleFor, type Denial } from "./denial";
import { useLoad } from "./hooks";

export function DenialCard({ denial, title, onRetry, onOpen, orgNameOf, level, now }: {
  denial: Denial;
  title: string;
  /** The caller's own retry: a new request for the person to answer, or the same call under the rules as they are now. */
  onRetry?: () => void;
  /** Open a Trust ledger line (`line`: "rule:<id>"), or Agent and access when there is no line. No button without it. */
  onOpen?: (line?: string) => void;
  /** An organisation's name by id, for an organisation's rule ("your organisation" without it). */
  orgNameOf?: (id: string) => string | undefined;
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  now?: number;
}) {
  const rules = useLoad(() => (denial.ruleId ? api.rules() : Promise.resolve(undefined)), [denial.ruleId]);
  const rule = rules.loading ? undefined : ruleFor(denial, rules.data);
  const w = denialWords(denial, { rule, now, canRetry: !!onRetry, orgNameOf });
  const action = w.open && onOpen
    ? { label: w.open.label, icon: "right", onClick: () => onOpen(w.open?.line) }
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
      attrs={{ "data-denial": w.kind, ...(denial.ruleId ? { "data-rule": rule ? "found" : rule === null ? "gone" : "unknown" } : {}) }}
    />
  );
}
