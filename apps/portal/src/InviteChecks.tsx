import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Context } from "@mini/sdk";
import "./portal.css";
import { mini, plainError } from "./host";
import { me } from "./portal";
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
  useEffect(() => {
    let current = true;
    me(account).then(person => {
      if (!current) return;
      const exact = person.orgs.find(entry => bare(entry.id) === org && can(entry.role, "members.manage"));
      if (exact) setIdentity({ me: person, org: exact });
      else setError("You need permission to manage members in this organisation.");
    }, e => { if (current) setError(plainError(e)); });
    return () => { current = false; };
  }, [account, org, attempt]);
  return <main style={{ padding: "var(--sp-6)" }}>
    <h1>Invitation checks</h1>
    <p>Find the batch saved by this account on this device. This view cannot create or replace invitations.</p>
    {identity ? <InviteFlow s={{ account, ...identity }} checkOnly onClose={() => {}} onSent={() => {}} />
      : error ? <><p role="alert">{error}</p><Button onClick={() => { setError(""); setAttempt(v => v + 1); }}>Try again</Button></>
      : <p role="status">Checking your Portal account…</p>}
  </main>;
}
