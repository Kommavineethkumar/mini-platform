import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Context } from "@mini/sdk";
import "./portal.css";
import { mini, plainError } from "./host";
import { me, withFreshPortalReads } from "./portal";
import { can } from "./perms";
import { InviteFlow } from "./sections/Members";
import type { Me, MeOrg } from "./types";
import { bare, isLocalContext } from "./util";

export function InviteChecks() {
  const [context, setContext] = useState<Context>(mini.context);
  useEffect(() => mini.on("context", setContext), []);
  const { account, org, workspace } = context;
  if (isLocalContext(context) || !account || !org || !workspace) {
    return <main style={{ padding: "var(--sp-6)" }}><h1>Invitation checks</h1><p>Open the original Portal workspace to check a saved batch.</p></main>;
  }
  return <ChecksForWorkspace key={JSON.stringify([account, org, workspace])} account={account} org={bare(org)} />;
}

function ChecksForWorkspace({ account, org }: { account: string; org: string }) {
  const [identity, setIdentity] = useState<{ me: Me; org: MeOrg }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const retryFor = useRef<number>();
  const retry = () => {
    if (retryFor.current !== attempt) return;
    retryFor.current = undefined;
    setError("");
    setAttempt(attempt + 1);
  };
  useEffect(() => {
    let current = true;
    const failed = (message: string) => {
      if (!current) return;
      retryFor.current = attempt;
      setError(message);
    };
    const readIdentity = attempt === 0 ? me(account) : withFreshPortalReads(() => me(account));
    readIdentity.then(person => {
      if (!current) return;
      const validId = (id: unknown) => typeof id === "string" && bare(id).trim().length > 0;
      const unverified = () => failed("Portal could not verify this account for invitation checks.");
      if (!validId(person?.user?.id) || !Array.isArray(person?.orgs) ||
          person.orgs.some(entry => !validId(entry?.id))) {
        unverified();
        return;
      }
      const matching = person.orgs.filter(entry => bare(entry.id) === org);
      const exact = matching[0];
      if (matching.length > 1 || (exact && (typeof exact.role !== "string" || !exact.role.trim()))) unverified();
      else if (exact && can(exact.role, "members.manage")) setIdentity({ me: person, org: exact });
      else failed("You need permission to manage members in this organisation.");
    }, e => failed(plainError(e)));
    return () => { current = false; retryFor.current = undefined; };
  }, [account, org, attempt]);
  return <main style={{ padding: "var(--sp-6)" }}>
    <h1>Invitation checks</h1>
    <p>Find the batch saved by this account on this device. This view cannot create or replace invitations.</p>
    {identity ? <InviteFlow s={{ account, ...identity }} checkOnly onClose={() => {}} onSent={() => {}} />
      : error ? <><p role="alert">{error}</p><Button onClick={retry}>Try again</Button></>
      : <p role="status">Checking your Portal account…</p>}
  </main>;
}
