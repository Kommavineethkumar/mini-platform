// Rules another workspace or project of the team has, to use here too (state/ruleElsewhere.ts): choose where from, then which.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Select, Skeleton, Waiting } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { ruleWords, type RuleWords } from "@mini/types/teamRules";
import type { Place } from "../state/ruleDraft";
import { fitHere, rulesNear, takeRules, type Near } from "../state/ruleElsewhere";
import { placeName, placeWord } from "../state/starters";
import { toast } from "../state/store";

/** "Website, in Studio" */
const called = (s: CollabScope): string => (s.label.project ? `${s.label.project}, in ${s.label.workspace}` : s.label.workspace);

export function RulesTake({ scope, place, have, onBack, onClose, onTaken }: { scope: CollabScope; place: Place; have: readonly RuleWords[]; onBack: () => void; onClose: () => void; onTaken: () => Promise<unknown> }) {
  const [near, setNear] = useState<Near[] | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [from, setFrom] = useState(""), [not, setNot] = useState<ReadonlySet<string> | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const box = useRef<HTMLDivElement>(null), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setFailed(false); rulesNear(scope).then((n) => { if (live.current) setNear(n); }, () => { if (live.current) setFailed(true); }); }, [turn, scope.key]);
  useEffect(() => { if (near?.length) box.current?.querySelector<HTMLElement>("select, input:not(:disabled)")?.focus(); }, [near]);
  const at = near?.find((n) => n.scope.key === from) ?? near?.[0];
  const rows = useMemo(() => (at?.rules ?? []).map((rule) => ({ rule, here: fitHere(rule, place, have, placeWord(scope)) })), [at, place, have]);
  // One that is switched off there is there to be chosen, and not chosen for them.
  const off = not ?? new Set(rows.filter((r) => !r.rule.on).map((r) => r.rule.id));
  const chosen = rows.flatMap(({ rule, here }) => (here.words && !off.has(rule.id) ? [here.words] : []));
  const take = async () => {
    setBusy(true); setError(undefined);
    try {
      const { n, undo } = await takeRules(scope, chosen);
      toast(n === 1 ? "The rule is on here too, from now on" : `${n} rules are on here too, from now on`, { action: "Undo", undo: true, onAction: () => { void undo().then(onTaken); } });
      await onTaken();
      if (live.current) onBack();
    } catch (e) { if (live.current) { setError((e as Error).message); setBusy(false); } else toast((e as Error).message, { icon: "warn" }); }
  };
  return (
    <Dialog class="rules" title="Use rules from another place" sub={`They become rules of ${placeName(scope)}. What you change here changes nothing there.`} width={600} onClose={busy ? undefined : onClose} footer={<>
      <Button onClick={onBack} disabled={busy}>Back</Button>
      {!!near?.length && <Button kind="primary" disabled={busy || !chosen.length} onClick={() => void take()}>{busy ? "Adding…" : chosen.length === 1 ? "Add 1 rule" : `Add ${chosen.length || ""} rules`.replace("  ", " ")}</Button>}
    </>}>
      {failed ? <Empty icon="warn" title="Mini could not read the rules" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
        : !near ? <Waiting class="rules-wait" role="status" aria-label="Looking in your other places"><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
        : !at ? <Empty icon="zap" title="No other place has rules" sub="Rules in the other workspaces and projects you can open are offered here." />
        : <div ref={box} class="rules-box">
          {near.length > 1 ? <Select label="From" value={at.scope.key} options={near.map((n) => ({ value: n.scope.key, label: called(n.scope) }))} disabled={busy} onChange={(v) => { setFrom(v); setNot(null); setError(undefined); }} /> : <p class="rules-hint">{`From ${called(at.scope)}`}</p>}
          <ul class="rules-take" aria-label={`Rules in ${called(at.scope)}`}>{rows.map(({ rule, here }) => (
            <li key={rule.id}><Checkbox checked={!!here.words && !off.has(rule.id)} disabled={busy || !here.words} label={ruleWords(here.words ?? rule)} sub={here.why ?? (rule.on ? undefined : "It is off there. Here it would be on.")}
              onChange={(on) => { const next = new Set(off); if (on) next.delete(rule.id); else next.add(rule.id); setNot(next); }} /></li>
          ))}</ul>
          <ErrorNote error={error} />
        </div>}
    </Dialog>
  );
}
