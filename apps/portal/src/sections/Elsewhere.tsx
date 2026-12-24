// "In your other organisations" on Portal's Home, right under Needs you: one row for each other organisation of this account
// where something waits, with counts only. A row switches the Portal to that organisation. The pure part is ../elsewhere.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { LinkButton, Section, Tile } from "@mini/kit";
import type { Conversation } from "@mini/types";
import { ELSEWHERE_LIMIT, ELSEWHERE_ORGS, notCheckedWords, otherOrgs, waitingIn, waitingWords, type OtherOrg, type Waiting } from "../elsewhere";
import { isForbidden, mini } from "../host";
import { useResource } from "../kitx";
import { messagesFor } from "../messagesClient";
import { useOnScreen } from "../onScreen";
import { canOpenSection } from "../perms";
import * as api from "../portal";
import { isoDay } from "../projects";
import { useSession, type Session } from "../session";
import { inTurn } from "../teamItems";
import { bare } from "../util";

/** The live feed tells of the organisation on show only, so what is older than this is read again when Home is next looked at. */
const STALE_MS = 5 * 60_000;
/** Organisations read at the same time. */
const AT_ONCE = 2;

/** What one organisation answered; `waiting` is null when it could not be read. */
interface Read { waiting: Waiting | null; at: number }
// Counts only, by account, person and organisation, so that coming back to Home does not ask every organisation again.
const kept = new Map<string, Read>();
/** Test hook: forget what was read. */
export function forgetElsewhere() { kept.clear(); }

/** An older portal without the route, or a list that is not this person's to read, has nothing waiting; that is no failure. */
async function orNothing<T>(read: Promise<T[]>): Promise<T[]> {
  try { return (await api.orMissing(read)) ?? []; } catch (e) { if (isForbidden(e)) return []; throw e; }
}

/** Without `at` the client answers for the organisation on show, whose messages must not be counted as another's. */
async function chatsOf(account: string, org: OtherOrg): Promise<Conversation[]> {
  if (!canOpenSection("messages", org.role) || typeof (mini as { messages?: { at?: unknown } }).messages?.at !== "function") return [];
  return messagesFor({ account, org: { ...org, workspaces: [] } }).conversations();
}

/** The reads Home makes for the organisation on show, for another one. */
async function readOrg(s: Pick<Session, "account" | "me" | "isOperator">, org: OtherOrg): Promise<Read> {
  try {
    const approver = canOpenSection("approvals", org.role, s.isOperator);
    // Fresh: a reply kept from when that organisation was on show may be older than what the person has done there since.
    const [tasks, notifications, conversations, agent, listings] = await api.withFreshPortalReads(() => Promise.all([
      orNothing(api.orgTasks(org.id, { assignee: "me" })),
      orNothing(api.notifications(s.account, org.id)),
      orNothing(chatsOf(s.account, org)),
      approver ? orNothing(api.agentRequests(org.id, "pending")) : [],
      approver ? orNothing(api.pendingListings(org.id)) : [],
    ]));
    return { waiting: waitingIn({ tasks, notifications, conversations, approvals: agent.length + listings.length }, s.me.user.id, isoDay()), at: Date.now() };
  } catch { return { waiting: null, at: Date.now() }; }
}

/** `ready`: Home has read what it shows itself. Nothing is asked before that, or before this place is nearly on screen. */
export function Elsewhere({ ready }: { ready: boolean }) {
  const s = useSession();
  const [near, seen] = useOnScreen();
  const [begun, begin] = useState(false);
  // Home reading again later does not take the rows away.
  useEffect(() => { if (ready) begin(true); }, [ready]);
  const others = otherOrgs(s.me.orgs, s.org.id);
  if (!others.length) return null;
  return <>
    {!seen && <div class="pt-team-near" aria-hidden="true"><i ref={near} /></div>}
    <OtherOrgs key={JSON.stringify([s.account, s.me.user.id, s.org.id])} others={others} on={seen && begun} />
  </>;
}

function OtherOrgs({ others, on }: { others: readonly OtherOrg[]; on: boolean }) {
  const s = useSession();
  const [all, setAll] = useState(false);
  const asked = others.slice(0, ELSEWHERE_ORGS);
  const keyOf = (org: string) => JSON.stringify([s.account, s.me.user.id, org, isoDay()]);
  const turn = useRef(0);
  useEffect(() => {
    // What was counted here before it was on show is out of date once the person has been in it.
    kept.delete(keyOf(bare(s.org.id)));
    return () => { turn.current++; };
  }, []);
  // What was read lately stays, so this also serves "Try again" (the failed ones only) and a later look.
  const res = useResource(() => {
    const mine = ++turn.current, here = () => turn.current === mine;
    return inTurn(asked, AT_ONCE, async (org) => {
      const key = keyOf(org.id), was = kept.get(key);
      if (was && Date.now() - was.at < STALE_MS) return { org, read: was };
      const read = await readOrg(s, org);
      if (here() && read.waiting) kept.set(key, read);
      return { org, read };
    }, here);
  }, [JSON.stringify(asked)], !on, []);

  const oldest = useRef(0);
  oldest.current = res.data?.length ? Math.min(...res.data.map((r) => r.read.at)) : 0;
  const busy = useRef(false);
  busy.current = res.loading;
  useEffect(() => {
    if (!on) return;
    try { return mini.onActive?.((active) => { if (active && !busy.current && oldest.current && Date.now() - oldest.current >= STALE_MS) void res.reload(); }); }
    catch { return; /* outside the shell nothing says so */ }
  }, [on]);

  const rows = (res.data ?? []).flatMap(({ org, read }) => { const words = read.waiting ? waitingWords(read.waiting) : ""; return words ? [{ org, words }] : []; });
  const failed = (res.data ?? []).filter((r) => !r.read.waiting).map((r) => r.org.name);
  if (!rows.length && !failed.length) return null;
  return (
    <Section title="In your other organisations">
      {rows.length > 0 && <div>
        <ul class="portal-list" aria-label="Your other organisations where something is waiting">
          {(all ? rows : rows.slice(0, ELSEWHERE_LIMIT)).map(({ org, words }) => (
            <li key={org.id} class="portal-row">
              <button type="button" class="portal-rowbtn" title={`Switch to ${org.name}`} aria-label={`${org.name}. ${words}. Switch to this organisation`} onClick={() => s.switchOrg(org.id)}>
                <Tile icon="org" size={26} />
                <span class="pt-else-main"><span class="ell">{org.name}</span><span class="muted num">{words}</span></span>
              </button>
            </li>
          ))}
        </ul>
        {rows.length > ELSEWHERE_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</LinkButton></div>}
      </div>}
      {rows.length > 0 && others.length > asked.length && <p class="muted pt-else-note">These are from the first {asked.length} of your {others.length} other organisations.</p>}
      {failed.length > 0 && <p class="muted pt-else-note" role="status">{res.loading ? "Checking…" : notCheckedWords(failed)} <LinkButton size="inline" disabled={res.loading} onClick={() => void res.reload()}>Try again</LinkButton></p>}
    </Section>
  );
}
