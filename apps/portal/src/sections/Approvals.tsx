import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, Pill, Segmented, Tile, ago, useGrantReady } from "@mini/kit";
import * as api from "../portal";
import { Async, Avatar, EmptyState, Note, RiskPill, SearchBox, StatusPill, Who, confirmDialog, run, useBusy, useNow, useResource, PageHead } from "../kitx";
import { can } from "../perms";
import { toPortalError } from "../host";
import { useSession } from "../session";
import { slaCountdown, formatDuration, waitingWords } from "../sla";
import { bare, fmtTime, plural } from "../util";
import { BlockedEscalation } from "./BlockedEscalation";
import { WorkspaceAccessRequests } from "./WorkspaceAccessRequests";
import type { AgentRequest, Device } from "../types";
import { defaultKind, findDecided, jointToDecide, oldestFirst, reasonError, pendingDevices, totalWaiting, waitingLine, type QueueCounts, type QueueKind } from "../approvalsQueue";
import { DeviceRows, JointRows, ListingDecision, ListingRows, ProjectAccessRows, QueueChips, QueueKeys } from "./ApprovalsQueue";
import { Fold } from "../fold";
import { stepTo, useDecline, usePageKeys } from "../approvalKeys";
import "./admin.css";
import { PORTAL_DECISION, PORTAL_OFFER_LABEL, decidedWords, noLineSentence, portalCard, type PortalOffer } from "../approvalCard";
import { Panel, Rows, useShown } from "../moves";

type DecisionCheck = {
  reviewed: string;
  reason: string;
  state: "sending" | "check" | "recorded";
  notice: string;
  recordedReviewerId?: string;
};
const requestContents = (r: AgentRequest) => JSON.stringify([r.id, r.userId, r.summary, r.risk, r.createdAt, r.expiresAt, r.routedToRole, r.detail]);

export function Approvals() {
  const s = useSession();
  const org = bare(s.org.id);
  const manage = can(s.role, "members.manage");
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  // Raised and decided requests arrive live: the host maps `agent_request.*` to `members` (as the badge does).
  const res = useResource(() => api.agentRequests(org), [org], false, ["members"]);
  // Other kinds come from the sources this approver can already read.
  const listings = useResource(() => api.pendingListings(org), [org]);
  const devices = useResource(() => (manage ? api.devices(org) : Promise.resolve([] as Device[])), [org, manage]);
  const joint = useResource(() => api.jointRuns(s.account, org), [s.account, org]);
  const projectScope = JSON.stringify([s.account, s.portalOrigin ?? s.portalHost, org, s.me.user.id, s.role]);
  const project = useResource(async () => ({
    scope: projectScope, rows: await api.projectAccessToDecide(org, s.account),
  }), [projectScope], false, ["members"]);
  const projectRetry = useRef(false);
  const retryProject = async () => {
    if (projectRetry.current || project.loading) return;
    projectRetry.current = true;
    try { await project.reload(); } finally { projectRetry.current = false; }
  };
  const [find, setFind] = useState("");
  const [sel, setSel] = useState<string>(s.nav.params.id ?? "");
  const [listingSel, setListingSel] = useState("");
  const [picked, setPicked] = useState<QueueKind | null>(s.nav.params.id ? "agent" : null);
  // Asked for one request while the page is already open (the "Waiting for approval" widget): that one is shown.
  const asked = s.nav.params.id;
  useEffect(() => { if (asked) { setTab("waiting"); setSel(asked); setPicked("agent"); } }, [s.nav]);
  const now = useNow(30_000);
  const checks = useRef(new Map<string, DecisionCheck>());
  const [, updateChecks] = useState(0);
  const updateCheck = (key: string, value?: DecisionCheck) => {
    if (value) checks.current.set(key, value);
    else checks.current.delete(key);
    updateChecks(n => n + 1);
  };


  const all = res.data ?? [];
  const waiting = oldestFirst(all.filter((r) => r.status === "pending").sort((a, b) => a.expiresAt - b.expiresAt), (r) => r.createdAt);
  const decided = all.filter((r) => r.status !== "pending").sort((a, b) => (b.decidedAt ?? b.createdAt) - (a.decidedAt ?? a.createdAt));
  const found = findDecided(decided, find, s.nameOf);
  const list = tab === "waiting" ? waiting : found;
  // What is on screen, picked or not, stays there when others arrive ahead of it. Decided by someone else, a request says so and
  // has no buttons; no longer listed, the panel asks for a pick. Only this approver's own decision brings the next one, so
  // another never takes its place under a press aimed at it.
  const openAgent = useRef("");
  const openListing = useRef("");
  const openKind = useRef<QueueKind>();
  const lastOne = useRef<QueueKind>();
  const decidedHere = useRef(new Set<string>());
  // Another account, organisation or role is another queue: nothing stays from the one before.
  const queueOf = useRef(projectScope);
  if (queueOf.current !== projectScope) {
    queueOf.current = projectScope;
    openAgent.current = ""; openListing.current = ""; openKind.current = lastOne.current = undefined; decidedHere.current.clear();
  }
  const over = (id: string) => tab === "waiting" && decidedHere.current.has(id) && all.find((r) => r.id === id)?.status !== "pending";
  const wanted = [sel, openAgent.current].find((id) => id && !over(id) && (id === openAgent.current || all.some((r) => r.id === id)) &&
    // While someone searches, the panel shows one of what they found.
    (tab === "waiting" || !find.trim() || list.some((r) => r.id === id)));
  const cur = wanted ? all.find((r) => r.id === wanted) : list[0];
  const checkKey = JSON.stringify([s.account, org, s.me?.user.id, cur?.id, cur?.createdAt]);

  const listingList = oldestFirst(listings.data ?? [], (l) => l.requestedAt);
  const deviceList = oldestFirst(pendingDevices(devices.data, manage), (d) => d.createdAt);
  const jointList = jointToDecide(joint.data);
  const projectRows = !project.loading && !project.error && project.data?.scope === projectScope ? project.data.rows : undefined;
  const projectList = oldestFirst(projectRows ?? [], (r) => r.createdAt);
  const counts: QueueCounts = { listings: listingList.length, agent: waiting.length, devices: deviceList.length, joint: jointList.length, project: projectList.length };
  // The kind the page opened by itself stays too, once every source has answered: until its last one is decided here.
  const allRead = [res, listings, devices, joint, project].every((r) => r.data !== undefined || r.error);
  if (lastOne.current && counts[lastOne.current] === 0) openKind.current = lastOne.current = undefined;
  // Nothing else waits and requests to rejoin a project could not be checked: that kind is shown, so its Retry is in sight.
  const others = totalWaiting(counts) - counts.project;
  if (others === 0 && project.error && !project.loading) openKind.current = "project";
  else if (openKind.current === "project" && projectRows && !projectRows.length && others > 0) openKind.current = undefined;
  const kind = picked ?? openKind.current ?? defaultKind(counts, false);
  if (allRead && !picked && counts[kind] > 0) openKind.current = kind;
  const kindsWaiting = Object.values(counts).filter((n) => n > 0).length;
  const filtered = picked !== null || tab !== "waiting";
  const listed = (id: string) => listingList.some((l) => l.id === id);
  const wantedListing = [listingSel, openListing.current].find((id) => id && (listed(id) || (id === openListing.current && !decidedHere.current.has(id))));
  const curListing = wantedListing ? listingList.find((l) => l.id === wantedListing) : listingList[0];
  if (kind === "agent" && cur) openAgent.current = cur.id;
  if (kind === "listings" && curListing) openListing.current = curListing.id;
  const activeListing = useRef<typeof curListing>();
  activeListing.current = kind === "listings" ? curListing : undefined;
  const pickQueue = (next: QueueKind) => {
    if (next !== kind) activeListing.current = undefined;
    setPicked(next);
  };
  const pickListing = (id: string) => {
    if (id !== curListing?.id) activeListing.current = undefined;
    setListingSel(id);
  };

  // The right side, where a device or a request to rejoin a project shows itself.
  const [side, setSide] = useState<HTMLDivElement | null>(null);
  // Another request picked, or the next one after a decision: the panel beside the list settles.
  const detail = useRef<HTMLDivElement>(null);
  useShown(detail, kind === "agent" ? cur?.id ?? "" : kind === "listings" ? curListing?.id ?? "" : "");

  // The arrows pick the next request, and the row picked takes the focus so it scrolls into view and is read out.
  const queue = useRef<HTMLDivElement>(null);
  const stepped = useRef(false);
  const step = (by: 1 | -1) => {
    const next = kind === "agent" ? stepTo(list.map((r) => r.id), cur?.id, by) : stepTo(listingList.map((l) => l.id), curListing?.id, by);
    if (!next) return;
    stepped.current = true;
    if (kind === "agent") setSel(next); else pickListing(next);
  };
  const walks = kind === "agent" ? list.length > 0 : kind === "listings" && listingList.length > 0;
  usePageKeys(queue, walks ? { ArrowDown: () => step(1), ArrowUp: () => step(-1) } : {});
  useLayoutEffect(() => {
    if (!stepped.current) return;
    stepped.current = false;
    queue.current?.querySelector<HTMLElement>('.adm-queue-list [data-queue-row][aria-current="true"], .adm-queue-list [aria-label="Listings"] [aria-current="true"]')?.focus();
  });

  const after = (r: { reload: () => Promise<unknown> }, id?: string) => async () => {
    if (id) decidedHere.current.add(id);
    // With this kind's last one decided, the page opens another kind that waits, once the list says it is empty.
    if (counts[kind] <= 1) lastOne.current = kind;
    await r.reload(); await s.refreshBadges();
  };

  return (
    <div ref={queue} class="adm-queue">
      <div class="adm-queue-list">
        <div class="adm-queue-head">
          <div class="pt-queue-head">
            {/* The line below says the count in words, so the head does not show it a second time. */}
            <PageHead title="Approvals" />
            <p class="muted pt-queue-count">{waitingLine(counts, projectRows ? "known" : project.error ? "failed" : "checking")}</p>
            {((walks && tab === "waiting") || (kind === "devices" && deviceList.length > 0) || (kind === "project" && projectList.length > 0)) &&
              <QueueKeys yes={kind === "agent" ? "Allow once" : "Approve"} no={kind === "agent" ? "Don’t allow" : kind === "listings" ? "Send back" : "Deny"} />}
          </div>
          {/* The kind chips and Waiting/Decided only matter when more than one kind waits or a filter is set; otherwise the
              queue already shows the one kind with something in it, and the filters stay folded (still in the page). */}
          <Fold id="approvals-filters" title="Filters" autoOpen={filtered || kindsWaiting > (counts[kind] > 0 ? 1 : 0)}>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
              <QueueChips counts={counts} kind={kind} onPick={pickQueue} projectCountKnown={!!projectRows} />
              {kind === "agent" && <Segmented label="Queue" value={tab} onChange={(t) => { setTab(t); setFind(""); setSel(""); openAgent.current = ""; }} items={[{ value: "waiting", label: "Waiting" }, { value: "decided", label: "Decided" }]} />}
            </div>
          </Fold>
        </div>
        <Panel shows={kind}>
        {kind === "agent" ? (<>
        {tab === "decided" && decided.length > 1 && <search class="adm-queue-find">
          <SearchBox value={find} onInput={setFind} placeholder="Find a decision" page />
          {find.trim() !== "" && <p class="muted" role="status"><span class="num">{found.length}</span> of {plural(decided.length, "decision")}</p>}
        </search>}
        <Async res={res} rows={4} isEmpty={() => list.length === 0} empty={tab === "decided" && decided.length > 0 ? <EmptyState icon="search" title="No decisions match" sub="Try a person, a word from the request or what was decided." action={<Button onClick={() => setFind("")}>Show all decisions</Button>} />
          : <EmptyState icon={tab === "waiting" ? "check" : "history"} title={tab === "waiting" ? "Nothing waiting" : "Nothing decided yet"} sub={tab === "waiting" ? "Requests your policies route to admins appear here." : "Decisions you and other approvers make appear here."} />}>
          {() => (
            <Rows as="div" keys={list.map((r) => r.id)} view={tab} role="list" aria-label="Requests" class="adm-queue-rows">
              {list.map((r) => (
                // The button is inside the list item: a button that is one is not said to be a button.
                <div key={r.id} role="listitem" style={{ display: "flex", flexDirection: "column" }}><button type="button" data-queue-row="" aria-current={cur?.id === r.id ? "true" : undefined} onClick={() => setSel(r.id)}
                  style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: "var(--sp-25)", padding: "var(--sp-25) var(--sp-25)", borderRadius: "var(--r-lg)", boxShadow: cur?.id === r.id ? "var(--pill-shadow)" : "none", background: cur?.id === r.id ? "var(--raised)" : "transparent" }}>
                  {/* The face alone: the name is in the line beside it, and twice left no room for what was asked. */}
                  <Avatar name={r.user?.name ?? s.nameOf(r.userId)} size={28} />
                  <span style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}>
                    <span style={{ display: "block", fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.summary}</span>
                    <span class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{(r.user?.name ?? s.nameOf(r.userId))}'s agent · {r.status === "pending" ? waitingWords(r.createdAt, now) : ago(r.decidedAt ?? r.createdAt)}</span>
                    {/* The oldest comes first, so one that is about to run out says so wherever it stands. */}
                    {r.status === "pending" && slaCountdown(r.createdAt, r.expiresAt, now).level !== "ok" && <span class="adm-queue-soon">{r.expiresAt > now ? `${formatDuration(r.expiresAt - now)} left` : "Past its deadline"}</span>}
                  </span>
                  {r.status === "pending" ? <RiskPill risk={r.risk} /> : <StatusPill status={r.status} />}
                </button></div>
              ))}
            </Rows>
          )}
        </Async></>
        ) : kind === "listings" ? <ListingRows now={now} list={listingList} selected={curListing?.id ?? ""} onSelect={pickListing} />
          : kind === "devices" ? <DeviceRows now={now} list={deviceList} onDecided={after(devices)} side={side} />
          : kind === "joint" ? <JointRows list={jointList} />
          : projectRows ? <ProjectAccessRows now={now} list={projectList} onDecided={after(project)} side={side} />
          : <div class="adm-queue-find">
              {project.loading || !project.error ? <p role="status">Checking project access requests…</p>
                : <Note icon="warn">Couldn’t check project access requests.{" "}
                    <Button size="sm" onClick={() => void retryProject()}>Retry project access</Button>
                  </Note>}
            </div>}
        </Panel>
      </div>
      <div class="adm-queue-main">
        {/* Shown while there is one: "Nothing is waiting on a decision" above a request that is waiting for one reads as a contradiction. */}
        <div class="adm-queue-notes"><WorkspaceAccessRequests org={org} /><BlockedEscalation org={org} hideEmpty /></div>
        <div ref={setSide} />
        {kind === "agent" ? (cur ? <Detail key={checkKey} box={detail} r={cur} now={now} onDecided={after(res, cur.id)}
          getCheck={() => checks.current.get(checkKey)} setCheck={value => updateCheck(checkKey, value)} /> : (
          <div style={{ height: "100%", display: "grid", placeItems: "center" }}><EmptyState icon="hand" title="Select a request" sub="Pick one from the list to see what the agent wants to do." /></div>
        )) : kind === "listings" && curListing ? <ListingDecision key={curListing.id} box={detail} listing={curListing}
          isCurrent={() => activeListing.current === curListing && api.getAccount() === s.account} onDecided={after(listings, curListing.id)} />
          : kind === "listings" && listingList.length > 0 ? (
          <div style={{ height: "100%", display: "grid", placeItems: "center" }}><EmptyState icon="hand" title="Select a listing" sub="Pick one from the list to see what it asks for." /></div>
        ) : kind === "joint" && jointList.length > 0 ? (
          <div style={{ height: "100%", display: "grid", placeItems: "center" }}><EmptyState icon="layers" title="Choose a run" sub="It opens in Runs with partners, where you see what it may cost before you decide." /></div>
        ) : null}
      </div>
    </div>
  );
}

function Detail({ r, now, onDecided, getCheck, setCheck, box }: {
  /** The panel's own element: it settles when another request is shown. */
  box: RefObject<HTMLDivElement>;
  r: AgentRequest; now: number; onDecided: () => unknown;
  getCheck: () => DecisionCheck | undefined; setCheck: (value?: DecisionCheck) => void;
}) {
  const s = useSession();
  const [note, setNote] = useState(() => getCheck()?.reason ?? "");
  const [checked, setChecked] = useState(false);
  const check = getCheck();
  const [busy, wrap] = useBusy();
  const pending = r.status === "pending";
  const sla = slaCountdown(r.createdAt, r.expiresAt, now);
  const needsAdmin = r.routedToRole === "admin" && !can(s.role, "members.manage");
  const who = r.user?.name ?? s.nameOf(r.userId);
  // The card the person's Mac built, with a redacted preview (TRUST-SPEC.md 5.11). An admin allows this request once, for the
  // rest of its task where the card offers that, or not; never for good.
  const card = portalCard(r, who);
  const taskOffered = card.offers.includes("task");
  const recordedReviewer = check?.recordedReviewerId ? s.nameOf(check.recordedReviewerId) : undefined;

  const [err, setErr] = useState<string | null>(null);
  const reviewed = requestContents(r);
  // The buttons that allow wait half a second on a request that just came into view, or that now asks for something else.
  const ready = useGrantReady(reviewed);
  const review = useMemo(() => new AbortController(), [s.account, s.org.id, s.me?.user.id, reviewed, pending, needsAdmin]);
  useLayoutEffect(() => () => review.abort(), [review]);
  const inFlight = useRef(false);
  const decide = async (offer: PortalOffer, byKey = false) => {
    if (review.signal.aborted || !pending || needsAdmin || inFlight.current || getCheck()) return;
    const account = api.getAccount();
    // Denying needs a reason the requester will read (the portal stores it as the decision's note); approving does not.
    const e = reasonError(offer === "deny" ? "sendBack" : "approve", note);
    setErr(e);
    if (e) return;
    inFlight.current = true;
    try {
      await wrap(async () => {
        // A key is pressed more easily than a button, and the portal cannot take a decision back: so it asks, once.
        if (offer === "once" && (byKey || r.risk === "high") && !(await confirmDialog({ title: r.risk === "high" ? "Allow a high-risk action once?" : "Allow this once?", body: `${who}'s agent will be allowed to do this one time: ${card.title}`, confirmLabel: "Allow once", danger: false, signal: review.signal }))) return;
        if (review.signal.aborted || account !== api.getAccount()) return;
        const done = offer === "deny" ? `Not allowed for ${who}` : offer === "task" ? `Allowed for this task for ${who}` : `Allowed once for ${who}`;
        // `allow_task` is refused by the Portal unless the Mac's card offered it, and the Mac checks again against its own card.
        const decision = PORTAL_DECISION[offer];
        const sent: DecisionCheck = { reviewed, reason: note, state: "sending", notice: "Waiting for Portal to confirm this decision." };
        setChecked(false);
        setCheck(sent);
        await run({ done, signal: review.signal, fail: error => getCheck()?.notice || toPortalError(error).message }, async () => {
          try {
            const receipt = await api.decideAgentRequest(r.id, { decision, note: note.trim() || undefined });
            setCheck({ ...sent, state: "recorded", notice: "Portal confirmed the decision." });
            return receipt;
          } catch (error) {
            const { status } = toPortalError(error);
            if (status === 0 || status === 408 || status >= 500) {
              setCheck({ ...sent, state: "check", notice: "Portal did not confirm this decision. Check the request before deciding again." });
            } else setCheck();
            throw error;
          }
        }, onDecided);
      });
    } finally {
      inFlight.current = false;
    }
  };

  const decline = useDecline();
  const open = pending && !needsAdmin && !busy && !check;
  usePageKeys(box, {
    a: open && ready && card.offers.includes("once") ? () => void decide("once", true) : undefined,
    d: open && card.offers.includes("deny") ? decline.start : undefined,
  });

  const checkCurrent = async () => {
    const held = getCheck();
    if (review.signal.aborted || !pending || held?.state !== "check" || inFlight.current) return;
    const account = api.getAccount();
    const current = () => !review.signal.aborted && account === api.getAccount() && getCheck() === held;
    inFlight.current = true;
    try {
      await wrap(async () => {
        const latest = await api.readAgentRequest(s.account, r.id);
        if (!current()) return;
        if (!latest || bare(latest.orgId) !== bare(s.org.id) || requestContents(latest) !== held.reviewed || reviewed !== held.reviewed) {
          setCheck({ ...held, notice: "Could not verify the original request. Check again before deciding." });
        } else if (latest.status === "pending") {
          setCheck();
          setChecked(true);
        } else if (latest.status === "allowed" || latest.status === "denied" || latest.status === "expired") {
          setCheck({
            ...held, state: "recorded", notice: `Portal recorded: ${decidedWords(latest)}.`,
            recordedReviewerId: latest.decidedBy ?? undefined,
          });
          await onDecided();
        } else {
          setCheck({ ...held, notice: "Could not verify the original request. Check again before deciding." });
        }
      });
    } catch {
      if (current()) setCheck({ ...held, notice: "Could not check this request. Try the check again." });
    } finally { inFlight.current = false; }
  };

  return (
    <div ref={box} class="adm-queue-detail">
      <div style={{ display: "flex", gap: "var(--sp-3)", alignItems: "flex-start" }}>
        <Tile icon="agent" size={36} color="var(--agent-ink)" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: "var(--pt-fs-title)", fontWeight: 650 }}>{card.title}</h2>
          <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", marginTop: 3 }}>{card.askedBy} · Requested {ago(r.createdAt)} · {fmtTime(r.createdAt)}</div>
        </div>
        {pending ? <Pill kind={sla.level === "ok" ? "neutral" : sla.level === "warn" ? "warn" : "danger"} icon="clock">{sla.label}</Pill> : <StatusPill status={r.status} />}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap", fontSize: "var(--pt-fs-sm)" }}>
        <Who name={who} sub="Member" /><Icon name="right" size={13} color="var(--muted)" />
        <Pill icon="agent" kind="agent">Agent</Pill>
        <span style={{ flex: 1 }} /><RiskPill risk={r.risk} />
      </div>

      <dl class="pt-card-cells" aria-label="What the agent wants to do">
        {card.cells.map((c) => (
          <div key={c.label} class={`pt-card-cell${c.unknown ? " unknown" : ""}`}>
            <dt class="cap">{c.label}</dt>
            <dd>{c.text}{c.fromAgent && <span class="muted"> (from the agent)</span>}</dd>
          </div>
        ))}
      </dl>
      {card.agentId && (
        <p class="pt-agent-id" data-outside={card.agentId.outside ? "" : undefined} title={card.agentId.agent}>
          <span class="sr-only">Agent ID: </span>{card.agentId.text}
        </p>
      )}
      {card.blocked && <Note icon="lock" tone="warn">{card.blocked}</Note>}
      {card.note && <Note icon="warn" tone="warn">{card.note}</Note>}

      {card.preview && <pre class="mono" aria-label="Preview, with secrets hidden" style={{ margin: 0, padding: "var(--sp-3) var(--sp-35)", borderRadius: "var(--r-lg)", background: "var(--wash)", fontSize: "var(--fs-sm)", overflow: "auto", maxHeight: 260 }}>{card.preview}</pre>}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-3)" }}>
        <div style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-lg)", padding: "var(--sp-3)" }}>
          <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>Why it came to you</div>
          <div style={{ fontSize: "var(--fs-body)" }}>Your policies send high-risk agent actions to {r.routedToRole === "admin" ? "organisation admins" : "approvers and admins"}.</div>
        </div>
        <div style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-lg)", padding: "var(--sp-3)" }}>
          <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>Timing</div>
          <div style={{ fontSize: "var(--fs-body)" }}>{pending ? <>{waitingWords(r.createdAt, now)}. {sla.level === "overdue" ? "It is past its deadline." : `Expires ${fmtTime(r.expiresAt)}.`}</> : <>{decidedWords(r)}. Decided {r.decidedAt ? fmtTime(r.decidedAt) : ""}{r.decidedBy ? ` by ${s.nameOf(r.decidedBy)}` : ""}.</>}</div>
        </div>
      </div>

      {pending ? (
        <>
          {needsAdmin && <Note icon="lock">An owner or admin needs to decide this one.</Note>}
          <Note icon="info">{noLineSentence(who, taskOffered)}</Note>
          {(check || checked) && <p role="status">
            {check?.notice ?? "The same request is still pending. Review it before deciding again."}
            {recordedReviewer && recordedReviewer !== "Someone" ? ` Reviewer: ${recordedReviewer}.` : ""}
          </p>}
          {check?.state === "check" && <Button disabled={busy} onClick={() => void checkCurrent()}>Check request status</Button>}
          <div ref={decline.reason}><Field label="Reason" disabled={busy || !!check} onEnter={decline.declining ? () => void decide("deny") : undefined} value={note} onInput={(v) => { setNote(v); if (err) setErr(null); }} placeholder="Required when denying" error={err ?? undefined} hint={decline.declining ? "Press Enter to send it with this reason, or Esc to go back." : `${who} sees your decision and this reason.`} /></div>
          <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end", alignItems: "center", marginTop: "auto" }}>
            <span class="muted" style={{ fontSize: "var(--fs-sm)", marginRight: "auto" }}>{check?.state !== "recorded" && "Decided by you · written to the activity log"}</span>
            {card.offers.map((o) => (
              <Button key={o} kind={o === "once" ? "primary" : undefined} disabled={busy || needsAdmin || !!check || (o !== "deny" && !ready)} onClick={() => void decide(o)}>
                {o === "task" ? card.taskLabel ?? PORTAL_OFFER_LABEL.task : PORTAL_OFFER_LABEL[o]}
              </Button>
            ))}
          </div>
        </>
      ) : r.note ? <div style={{ fontSize: "var(--fs-body)" }}><span class="muted">Note: </span>{r.note}</div> : null}
    </div>
  );
}
