import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { Failed } from "../kitx";
import { mini, toPortalError } from "../host";
import { AssignmentOffer } from "./AssignmentOffer";
import { assignmentNominees, assignmentPreflight, getAccount, withFreshPortalReads, type AssignmentNominee } from "../portal";

const REASON = {
  order_not_accepted: "This order is no longer accepted.",
  nominee_ineligible: "This teammate no longer has the required task access.",
  already_assigned: "This teammate is already assigned.",
  registered_agent_requires_review: "Review the registered Agent binding separately.",
  fixture_dispatch_requires_review: "Resolve the Portal test job before proceeding.",
} as const;

export function AssignmentNomineeReview({ account, order, lead }: { account: string; order: string; lead?: string }) {
  const hostWorkspace = useRef(mini.context?.workspace).current;
  const live = useRef(true);
  const generation = useRef(0);
  const [input, paintInput] = useState("");
  const latestInput = useRef("");
  const composing = useRef(false);
  const setInput = (value: string) => { latestInput.current = value; paintInput(value); };
  const [found, setFound] = useState<{ people: AssignmentNominee[]; hasMore: boolean }>();
  const [selected, paintSelected] = useState("");
  const currentSelection = useRef("");
  const select = (value: string) => { currentSelection.current = value; paintSelected(value); };
  const [pending, paintPending] = useState(false);
  const pendingNow = useRef(false);
  const setPending = (value: boolean) => { pendingNow.current = value; paintPending(value); };
  const [error, setError] = useState("");
  const [check, setCheck] = useState<Awaited<ReturnType<typeof assignmentPreflight>>>();
  const active = () => live.current && getAccount() === account && mini.context?.workspace === hostWorkspace;
  const reset = () => { generation.current++; setPending(false); setError(""); setCheck(undefined); };
  useEffect(() => {
    live.current = true;
    const stop = mini.on?.("context", () => { composing.current = false; reset(); setFound(undefined); select(""); setInput(""); });
    return () => { live.current = false; generation.current++; stop?.(); };
  }, []);
  const run = async <T,>(request: () => Promise<T>, accept: (data: T) => void, kind?: "lookup") => {
    if (!active() || pendingNow.current) return;
    reset();
    const turn = generation.current;
    setPending(true);
    const current = () => active() && generation.current === turn;
    try {
      const result = await request();
      if (current()) accept(result);
    } catch (cause) {
      if (!current()) return;
      const { status, code } = toPortalError(cause);
      const temporary = [408, 502, 503, 504].includes(status) || (status === 0 && (code === "timeout" || code === "network_error"));
      setError(kind === "lookup" && temporary
        ? "Mini couldn’t look up teammates right now. Use Find teammate to try again."
        : "Mini couldn’t verify this order or teammate. Refresh the order before trying again.");
    } finally { if (current()) setPending(false); }
  };
  if (!active()) return null;
  const changeInput = (value: string) => { reset(); setInput(value); setFound(undefined); select(""); };
  const search = () => {
    const query = latestInput.current.trim();
    if (pendingNow.current || composing.current || query.length < 2) return;
    setFound(undefined); select("");
    void run(() => assignmentNominees(account, order, query), setFound, "lookup");
  };
  const person = found?.people.find(row => row.id === selected);
  return <section aria-label="Check a replacement assignee">
    <h5>Check a replacement assignee</h5>
    <p>This is a read-only check. Portal cannot confirm what private Agent runs are doing.</p>
    <label>Teammate name{" "}<input aria-label="Teammate name" value={input} maxLength={80} onInput={event => changeInput(event.currentTarget.value)}
      onCompositionStart={event => { composing.current = true; changeInput(event.currentTarget.value); }}
      onCompositionEnd={event => { composing.current = false; changeInput(event.currentTarget.value); }} /></label>
    <Button size="sm" disabled={pending || input.trim().length < 2} onClick={search}>Find teammate</Button>
    {found && !found.people.length && <p>No eligible teammates match this search.</p>}
    {found?.hasMore && <p>Showing the first 20 matches. Narrow the search for more precise results.</p>}
    {!!found?.people.length && <label>Replacement teammate{" "}
      <select aria-label="Replacement teammate" value={selected} onChange={event => {
        reset(); select(event.currentTarget.value);
      }}>
        <option value="">Choose a teammate</option>
        {found.people.map(row => <option key={row.id} value={row.id}>
          {row.name}{found.people.filter(other => other.name.toLowerCase() === row.name.toLowerCase()).length > 1 ? ` (${row.id})` : ""}
        </option>)}
      </select>
    </label>}
    {person && <Button size="sm" disabled={pending} onClick={() => {
      const candidate = found?.people.find(row => row.id === currentSelection.current);
      if (candidate) void run(() => withFreshPortalReads(() => assignmentPreflight(account, order, candidate.id)), setCheck);
    }}>
      Check assignment
    </Button>}
    {pending && <p role="status">Checking Portal…</p>}
    <Failed error={error} />
    {check && person && <div role="status">
      <p>{person.name}: {check.blockers.length ? "Review required." : "No Portal-recorded blockers found."}</p>
      {!!check.blockers.length && <ul>{check.blockers.map(reason => <li key={reason}>{REASON[reason]}</li>)}</ul>}
      <p>Checking an assignment does not send an offer or change permissions.</p>
    </div>}
    {lead && hostWorkspace && <AssignmentOffer account={account} lead={lead} order={order} workspace={hostWorkspace}
      proposal={person && person.id !== lead && check?.reviewBinding ?
        { nomineeId: person.id, name: person.name, binding: check.reviewBinding } : undefined} />}
  </section>;
}
