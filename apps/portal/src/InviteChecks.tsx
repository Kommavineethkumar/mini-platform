import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { Failed } from "./kitx";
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
    return <main style={{ padding: "var(--sp-6)" }}><h1 class="t-head">Invitation checks</h1><p>Open the workspace you made the invitations in to check them.</p></main>;
  }
  return <ChecksForWorkspace key={JSON.stringify([account, org, workspace])} account={account} org={bare(org)} />;
}

function ChecksForWorkspace({ account, org }: { account: string; org: string }) {
  const [identity, setIdentity] = useState<{ me: Me; org: MeOrg }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const retryFor = useRef<number>();
  const heading = useRef<HTMLHeadingElement>(null);
  const retry = (event: MouseEvent) => {
    if (retryFor.current !== attempt) return;
    retryFor.current = undefined;
    const button = event.currentTarget;
    const title = heading.current;
    // The retry button disappears during the read. Keep an owned keyboard action in this view.
    if (event.detail === 0 && button instanceof HTMLButtonElement && title?.isConnected &&
        button.ownerDocument === title.ownerDocument && button.ownerDocument.hasFocus() &&
        button.ownerDocument.activeElement === button) title.focus({ preventScroll: true });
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
      const exact = person.orgs.find(entry => bare(entry.id) === org && can(entry.role, "members.manage"));
      if (exact) setIdentity({ me: person, org: exact });
      else failed("You need permission to manage members in this organisation.");
    }, e => failed(plainError(e)));
    return () => { current = false; retryFor.current = undefined; };
  }, [account, org, attempt]);
  return <main style={{ padding: "var(--sp-6)" }}>
    <h1 class="t-head" ref={heading} tabIndex={-1}>Invitation checks</h1>
    <p>See what became of invitations you made on this device. Nothing is made or changed here.</p>
    {identity ? <InviteFlow s={{ account, ...identity }} checkOnly onClose={() => {}} onSent={() => {}} />
      : error ? <Failed error={error}><Button onClick={retry}>Try again</Button></Failed>
      : <p role="status">Checking your Portal account…</p>}
  </main>;
}
