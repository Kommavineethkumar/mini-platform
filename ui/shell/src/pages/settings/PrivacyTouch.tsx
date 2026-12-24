// Settings, Privacy and data: What your apps can touch (lab "What it can touch", round twenty-one). Every app installed
// here on one map (portal.html#touch: "you see at a glance that Terminal Buddy reaches your machine and Meeting Notes
// reaches your microphone, and that nothing else is lit"). A lit tile names the apps that can reach it; a press picks it
// and lists those apps under the map, each with how it came to hold it and its own Revoke. It only shows and revokes,
// on the person's press: nothing here grants, and Undo puts back only the very grant a press took (touchMap.ts).
// Round twenty-seven: the agents too. A standing yes in the Trust ledger that lets the Agent, a guest or a harness reach a
// tile without asking lights that tile and is listed under the picked tile's apps, with Revoke and Undo where the host
// restores the very same line, and Open in the Trust ledger where it can't (touchAgents.ts). Still nothing here grants.
// Round thirty-seven: "Ask me first for all of it" (the hub's Installed "Don't allow any of it"). One press strikes every
// agent yes the map can revoke with Undo, says what it leaves and why, and one Undo for 10 minutes puts back exactly the
// lines that press struck. It only takes yeses away; nothing here makes or widens one.
// Round forty-seven: "Ask me first for what went unused". Beside it, a narrower press strikes only the yeses no agent used
// in the last 30 days (the ledger counts each line's own uses), with the same one Undo for 10 minutes; a picked tile's row
// says when its yes went unused. Yeses in use stay, and still nothing here makes or widens one.
// Round fifty-five: an app's revoke here can be put back for 10 minutes, not 10 seconds, the hub's "Undo for 10 minutes
// (tick it again)". It is kept in the window's put-backs (touchPutBack.ts), shared with each app's Library page: a revoke
// made here shows there as a revoked tile, one made there is listed here under "Revoked in the last 10 minutes", and either
// place puts back exactly what that press took, once. Leaving Settings and coming back keeps it. Nothing here grants.
// Round one hundred and three: the record of what was taken back (touchTaken.ts, round one hundred) shows here too. A tile
// taken back from an app says from which and when, even once no app reaches it; picking it lists each such app with when
// and whether it heard at once, or finds out the next time it tries, with Open to its Library page. It only shows.
import { useEffect, useRef, useState } from "preact/hooks";
import type { InstalledApp } from "@mini/types";
import { Button, ErrorNote } from "@mini/kit";
import { api } from "../../api/client";
import { CapabilityMap } from "../common/CapabilityMap";
import { capabilityInfo } from "../common/capabilities";
import { clock, humanizeId } from "../common/format";
import { useAction, useLoad, useRowMotion } from "../common/hooks";
import {
  TOUCH_UNDO_MS, USE_WINDOW_DAYS, acrossApps, agentUse, acrossSummary, andList, holdText, holderUndoable, revokeFromMap, tileName, touchAreas, undoRefusal,
  type AcrossApp, type AgentUse, type Holder, type MapRevoke, type RevokeApi,
} from "../common/touchMap";
import { ErrorState, Loading } from "../common/ui";
import {
  ASK_FIRST_UNDO_MS, agentHolds, agentNames, agentRestoredText, agentRevokedText, agentSummary, askFirstLabel, askFirstPlan, askFirstRestoredText,
  askFirstStayText, askFirstStruckText, holdNotes, holdWhat, unusedLabel, unusedNote, unusedPlan, unusedText, withAgentLines, type AgentHold,
} from "../common/touchAgents";
import { keepPutBack, putBack, putBacksFor, type PutBack } from "../common/touchPutBack";
import { noteTaken, takenAcross, takenAcrossText, takenText, takenToldText, type Taken } from "../common/touchTaken";
import { tellAccess, withTold } from "../../frame/touchTold";
import { hostLedgerLines, restoreRefusal } from "./trustLogic";
import { labTouch } from "../../state/labs";
import { apps as appsSignal, toast } from "../../state";
import { SettingGroup } from "./SettingsUi";

type Notify = (text: string, o?: { action?: string; onAction?: () => void; ttl?: number }) => void;

/** The installed apps as the across map reads them. */
export const acrossAppsOf = (apps: readonly InstalledApp[]): AcrossApp[] =>
  apps.map((a) => ({ id: a.id, name: a.manifest?.name?.trim() || humanizeId(a.id), asked: a.manifest?.capabilities ?? [] }));

export function TouchSection(props: { navigate?: (page: string, params?: Record<string, unknown>) => void }) {
  if (!labTouch.value) return null;
  return <TouchAcross navigate={props.navigate} />;
}

/**
 * A revoke a moment ago, shown in the list. One Mini can put back comes from the window's put-backs and lasts 10 minutes
 * (`until`), with its Undo; one it can't stays here for 10 seconds with a note.
 */
interface Recent { appId: string; name: string; cap: string; r: MapRevoke; undoing?: boolean; until?: number }

const recentOf = (p: PutBack): Recent => ({ appId: p.appId, name: p.appName, cap: p.cap, r: p.r, undoing: p.undoing, until: p.until });

/** What a revoked row says while it can still be put back, and when that ends. */
export const putBackRowText = (until?: number): string =>
  until === undefined ? "Revoked. You can put it back." : `Revoked. You can put it back until ${clock(until)}.`;

/** An agent's yes revoked a moment ago, shown with its Undo while the window lasts. */
interface RecentAgent { hold: AgentHold; undoing?: boolean }

/** The lines "Ask me first for all of it" struck, shown with one Undo while its window lasts. */
interface AskedFirst { struck: AgentHold[]; undoing?: boolean }

/** A refused restore of one of those lines, in words about the agent (the host's reason when it gave one). */
const askFirstRefusal = (e: unknown): string => restoreRefusal(e) ?? "Some of them can no longer be put back. The agent will ask next time, and you can allow it again then.";

type TouchApi = RevokeApi & Pick<typeof api, "apps" | "grants"> & Partial<Pick<typeof api, "trust" | "activity">>;

/** How many capability calls the unused check reads; a full read means counts may be cut short, so nothing is called unused. */
const USE_LIMIT = 2000;

export function TouchAcross(props: { navigate?: (page: string, params?: Record<string, unknown>) => void; api?: TouchApi; notify?: Notify }) {
  const client: TouchApi = props.api ?? api;
  const notify: Notify = props.notify ?? ((t, o) => { toast(t, o); });
  const data = useLoad(async () => {
    // The agents' yeses are read beside the apps; a host without the ledger (null) or a failed read leaves the apps' map as it was.
    // Agents' capability calls in the window tell whether a capability yes went unused (the host keeps no count for those);
    // a failed read leaves them unknown, so none is called unused.
    const since = Date.now() - USE_WINDOW_DAYS * 86_400_000;
    const [apps, grants, trust, use] = await Promise.all([
      client.apps(), client.grants(),
      client.trust ? client.trust().then((t) => ({ lines: t?.lines ?? null, failed: false }), () => ({ lines: null, failed: true })) : Promise.resolve({ lines: null, failed: false }),
      client.activity ? client.activity({ q: "capability.call", since, limit: USE_LIMIT }).then((rows) => agentUse(rows, Date.now(), USE_LIMIT), () => undefined) : Promise.resolve(undefined),
    ]);
    return { apps, grants, trust, use };
  }, [appsSignal.value]);
  const [picked, setPicked] = useState<string>();
  const [recent, setRecent] = useState<Recent[]>([]);
  const [recentAgents, setRecentAgents] = useState<RecentAgent[]>([]);
  const spentLines = useRef(new Set<string>());
  const [askedFirst, setAskedFirst] = useState<AskedFirst>();
  // The grants as last read, for a put-back pressed from the toast after the page redrew.
  const live = useRef(data.data);
  live.current = data.data;
  // The lines the last "Ask me first" press struck and its Undo has not put back yet: an Undo restores only these, once.
  const askStruck = useRef(new Set<string>());
  const act = useAction();
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  if (!data.data) {
    return (
      <SettingGroup id="touch-across" title="What your apps can touch">
        {data.error ? <ErrorState error={data.error} cause={data.cause} onRetry={data.reload} title="Mini cannot read what your apps can reach" safe="Nothing your apps can reach was changed." /> : <Loading rows={3} />}
      </SettingGroup>
    );
  }

  const across = acrossApps(acrossAppsOf(data.data.apps), data.data.grants);
  const areas = touchAreas(across.lines);
  const holds = data.data.trust.lines ? agentHolds(hostLedgerLines(data.data.trust.lines, Date.now())) : {};
  const holders: Record<string, string[]> = {};
  for (const c of Object.values(across.byCap)) if (c.holders.length) holders[c.id] = c.holders.map((h) => h.name);
  for (const [id, hs] of Object.entries(holds)) holders[id] = [...(holders[id] ?? []), ...agentNames(hs)];
  const cap = picked ? across.byCap[picked] : undefined;
  // Revokes that can still be put back, from here or from an app's own page, in this context (touchPutBack.ts).
  const kept = putBacksFor(undefined, data.data.grants).map(recentOf);
  // Round one hundred and three: what was taken back from each app, by area, while the area stays out of that app's reach.
  const byCap = across.byCap;
  const takenBy = takenAcross(data.data.apps.map((a) => a.id), data.data.grants,
    (appId, id) => Boolean(byCap[id]?.holders.some((h) => h.appId === appId)));
  const takenTiles: Record<string, string> = {};
  for (const [id, ts] of Object.entries(takenBy)) { const said = takenAcrossText(ts); if (said) takenTiles[id] = said; }
  const takenOf = (appId: string, id: string) => takenBy[id]?.find((t) => t.appId === appId);
  const shown = [...recent.filter((x) => !kept.some((k) => k.appId === x.appId && k.cap === x.cap)), ...kept];

  const dropAgent = (lineId: string) => setRecentAgents((cur) => cur.filter((x) => x.hold.line.id !== lineId));
  const undoAgent = async (x: RecentAgent) => {
    const id = x.hold.line.id;
    if (spentLines.current.has(id)) return;
    spentLines.current.add(id);
    setRecentAgents((cur) => cur.map((y) => (y.hold.line.id === id ? { ...y, undoing: true } : y)));
    act.setError(undefined);
    try {
      // Restore puts back the very line the press struck (same limits and end); the host refuses one that ended meanwhile.
      await client.restoreTrust(id);
      notify(agentRestoredText(x.hold));
    } catch (e) {
      act.setError(restoreRefusal(e) ?? undoRefusal(e));
    }
    dropAgent(id);
    void data.reload();
  };
  const revokeAgent = async (hold: AgentHold) => {
    if (hold.revoke !== "undo") return;
    const id = hold.line.id;
    const r = await act.run(() => client.revokeTrust(id));
    if (r === undefined) { void data.reload(); return; }
    spentLines.current.delete(id);
    const x: RecentAgent = { hold };
    setRecentAgents((cur) => [...cur.filter((y) => y.hold.line.id !== id), x]);
    const t = setTimeout(() => { timers.current.delete(t); dropAgent(id); }, TOUCH_UNDO_MS);
    timers.current.add(t);
    notify(agentRevokedText(hold), { action: "Undo", onAction: () => { void undoAgent(x); }, ttl: TOUCH_UNDO_MS });
    void data.reload();
  };

  // "Ask me first for all of it": strike each line in the plan, one by one. A failure stops there; what was struck is kept
  // with its Undo and the error is said, so the press never hides what it did.
  const askFirstAll = async (strike: readonly AgentHold[]) => {
    if (!strike.length || act.busy) return;
    const struck: AgentHold[] = [];
    await act.run(async () => {
      for (const h of strike) {
        await client.revokeTrust(h.line.id);
        struck.push(h);
        askStruck.current.add(h.line.id);
      }
    });
    if (struck.length) {
      // A second press within the window joins the first, so one Undo still puts back everything not yet back.
      const x: AskedFirst = { struck: [...(askedFirst?.struck ?? []).filter((h) => askStruck.current.has(h.line.id)), ...struck] };
      setAskedFirst(x);
      const t = setTimeout(() => {
        timers.current.delete(t);
        setAskedFirst((cur) => {
          if (cur !== x) return cur;
          for (const h of x.struck) askStruck.current.delete(h.line.id);
          return undefined;
        });
      }, ASK_FIRST_UNDO_MS);
      timers.current.add(t);
      notify(askFirstStruckText(struck), { action: "Undo", onAction: () => { void undoAskFirst(x); }, ttl: TOUCH_UNDO_MS });
    }
    void data.reload();
  };
  const undoAskFirst = async (x: AskedFirst) => {
    const todo = x.struck.filter((h) => askStruck.current.has(h.line.id));
    if (!todo.length) return;
    for (const h of todo) askStruck.current.delete(h.line.id);
    setAskedFirst((cur) => (cur === x ? { ...x, undoing: true } : cur));
    act.setError(undefined);
    const back: AgentHold[] = [];
    let refusal: string | undefined;
    for (const h of todo) {
      // Restore puts back the very line the press struck (same limits and end); the host refuses one that ended meanwhile.
      try { await client.restoreTrust(h.line.id); back.push(h); } catch (e) { refusal ??= askFirstRefusal(e); }
    }
    notify(askFirstRestoredText(back, todo.length, refusal));
    if (refusal) act.setError(refusal);
    setAskedFirst((cur) => (cur && cur.struck === x.struck ? undefined : cur));
    void data.reload();
  };

  const drop = (r: MapRevoke) => setRecent((cur) => cur.filter((x) => x.r !== r));
  // Put back exactly what one press took, from a row here, the toast or the app's own page: once, whichever is first.
  // Held again by a newer yes of that app, nothing is restored (putBack reads the app's own grants as this page has them).
  const undo = async (x: Pick<Recent, "appId" | "name" | "r">) => {
    act.setError(undefined);
    const own = (live.current?.grants ?? []).filter((g) => g.appId === x.appId);
    const out = await putBack(client, { appName: x.name, r: x.r }, own);
    if (!out) return;
    if ("said" in out) {
      // Round sixty-nine: the app's open views hear that it can reach the area again (frame/touchTold.ts).
      const tell = out.back ? tellAccess(x.appId, [], [out.back]) : undefined;
      notify(withTold(out.said, x.name, tell ? await tell : false));
    } else act.setError(out.error);
    void data.reload();
  };
  const revoke = async (id: string, h: Holder) => {
    const r = await act.run(() => revokeFromMap(client, h.grants, id));
    // A revoke that failed may still have taken something; show what the host holds now, not what it held before.
    if (!r) { void data.reload(); return; }
    const x: Recent = { appId: h.appId, name: h.name, cap: id, r };
    setRecent((cur) => cur.filter((y) => !(y.appId === h.appId && y.cap === id)));
    const said = `${h.name} can no longer reach ${tileName(id)}`;
    // Round sixty-nine: that app's open views are told at once (frame/touchTold.ts); the toast, once they answered, says so.
    const tell = tellAccess(h.appId, [id]);
    // Round one hundred: the app's own map keeps a record of when it was taken back and whether it heard (touchTaken.ts).
    noteTaken({ appId: h.appId, appName: h.name, r }, tell);
    if (r.undoable) {
      // Kept for 10 minutes in the window's put-backs, here and on the app's own Library page; the toast's Undo is 10 seconds.
      keepPutBack({ appId: h.appId, appName: h.name, r });
      notify(withTold(said, h.name, tell ? await tell : false), { action: "Undo", onAction: () => { void undo(x); }, ttl: TOUCH_UNDO_MS });
    } else {
      setRecent((cur) => [...cur, x]);
      const t = setTimeout(() => { timers.current.delete(t); drop(r); }, TOUCH_UNDO_MS);
      timers.current.add(t);
      const why = h.how === "install" ? "Allowed when it was installed, so there is no undo here" : "There is no undo here";
      notify(withTold(`${said}. ${why}.`, h.name, tell ? await tell : false));
    }
    void data.reload();
  };

  return (
    <SettingGroup id="touch-across" title="What your apps can touch" sub="Every app installed here, on one map. Press a lit area to see which apps can reach it." data-testid="touch-across">
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-2) 0 var(--sp-35)" }}>
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="touch-across-summary">{[...acrossSummary(areas, across.apps), ...agentSummary(holds)].join(" ")}</p>
        <AskFirst plan={askFirstPlan(holds)} unused={unusedPlan(holds, Date.now(), data.data.use)} asked={askedFirst} busy={act.busy}
          onAsk={(strike) => { void askFirstAll(strike); }} onUndo={(x) => { void undoAskFirst(x); }}
          onOpenLedger={props.navigate ? () => props.navigate?.("settings", { section: "agent", row: "trust" }) : undefined} />
        {data.data.trust.failed && <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }} data-testid="touch-agents-unread">Mini couldn't read what you allowed agents to do, so this map shows apps only.</p>}
        <CapabilityMap lines={withAgentLines(across.lines, holds)} title="Across your apps" holders={holders} picked={picked} taken={takenTiles}
          onPick={(id) => setPicked((p) => (p === id ? undefined : id))} />
        {act.error && <ErrorNote error={act.error} />}
        <PutBacks kept={kept.filter((x) => x.cap !== picked)} takenOf={takenOf} onUndo={(x) => { void undo(x); }} />
        {picked && (
          <Picked id={picked} holders={cap?.holders ?? []} refused={cap?.refused ?? []} busy={act.busy}
            recent={shown.filter((x) => x.cap === picked)} taken={takenBy[picked] ?? []}
            agents={holds[picked] ?? []} use={data.data.use} recentAgents={recentAgents.filter((x) => x.hold.cap === picked)}
            onAgentRevoke={(h) => { void revokeAgent(h); }} onAgentUndo={(x) => { void undoAgent(x); }}
            onOpenLine={props.navigate ? (line) => props.navigate?.("settings", { section: "agent", row: "trust", line }) : undefined}
            onRevoke={(h) => { void revoke(picked, h); }} onUndo={(x) => { void undo(x); }}
            onOpen={props.navigate ? (appId) => props.navigate?.("library", { appId }) : undefined}
            onClose={() => setPicked(undefined)} />
        )}
      </div>
    </SettingGroup>
  );
}

/**
 * "Revoked in the last 10 minutes": every app revoke that can still be put back, made here or on an app's own Library page,
 * each with its Undo, which puts back exactly what that press took. The picked tile's own revokes are in its list instead.
 */
function PutBacks(props: { kept: readonly Recent[]; takenOf?: (appId: string, cap: string) => Taken | undefined; onUndo: (x: Recent) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useRowMotion(list, props.kept.map((x) => `${x.appId}-${x.cap}`));
  if (!props.kept.length) return null;
  return (
    <section class="cmap-says" aria-label="Revoked in the last 10 minutes" data-testid="touch-put-backs">
      <div class="cmap-says-h" aria-hidden="true">Revoked in the last 10 minutes</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
      <ul role="list" ref={list}>
        {props.kept.map((x) => {
          const name = tileName(x.cap);
          // Round one hundred and three: whether the app heard it, from the window's record (touchTaken.ts).
          const t = props.takenOf?.(x.appId, x.cap);
          return (
            <li key={`${x.appId}-${x.cap}`} data-flip-key={`${x.appId}-${x.cap}`} data-testid="touch-put-back" data-app={x.appId} data-cap={x.cap} style={{ alignItems: "center" }}>
              <span class="cmap-says-text" style={{ flex: 1 }}>
                <span><span style={{ fontWeight: "var(--fw-semibold)" }}>{x.name}</span>{` can no longer reach ${name}.`}</span>
                <span class="cmap-says-notes">{[putBackRowText(x.until).replace(/^Revoked\. /, ""), t ? takenToldText(t) : ""].filter(Boolean).join(" ")}</span>
              </span>
              <Button size="sm" disabled={x.undoing} onClick={() => props.onUndo(x)} label={`Undo: allow ${name} for ${x.name} again`}>{x.undoing ? "Undoing…" : "Undo"}</Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * "Ask me first for all of it", under the summary: the press, what it leaves and why, and once pressed, what it did with
 * one Undo. Shown only when agents hold a yes the map can revoke, or a press is still in its Undo window.
 */
function AskFirst(props: {
  plan: ReturnType<typeof askFirstPlan>; unused: readonly AgentHold[]; asked?: AskedFirst; busy: boolean;
  onAsk: (strike: readonly AgentHold[]) => void; onUndo: (x: AskedFirst) => void; onOpenLedger?: () => void;
}) {
  const { plan, asked, unused } = props;
  if (!plan.strike.length && !asked) return null;
  const stay = askFirstStayText(plan.stay);
  // The narrower press only when it would leave some yeses standing; when every yes went unused, the line alone says so.
  const narrower = unused.length > 0 && unused.length < plan.strike.length;
  const n = asked?.struck.length ?? 0;
  return (
    <div data-testid="touch-ask-first" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      {asked && (
        <div data-testid="touch-ask-first-done" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }} role="status">
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>
            {askFirstStruckText(asked.struck)} You can undo this for 10 minutes, or restore each one from What you've allowed.
          </span>
          <Button size="sm" disabled={asked.undoing} onClick={() => props.onUndo(asked)} label={`Undo: put back the ${n === 1 ? "permission" : `${n} permissions`} you just revoked`}>
            {asked.undoing ? "Undoing…" : "Undo"}
          </Button>
        </div>
      )}
      {plan.strike.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button size="sm" disabled={props.busy} onClick={() => props.onAsk(plan.strike)} title={askFirstLabel(plan)}>
            Ask me first for all of it
          </Button>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }}>Agents keep working, and ask you before they use these areas.</span>
        </div>
      )}
      {unused.length > 0 && (
        <div data-testid="touch-unused" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          {narrower && (
            <Button size="sm" disabled={props.busy} onClick={() => props.onAsk(unused)} title={unusedLabel(unused)}>
              Ask me first for what went unused
            </Button>
          )}
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="touch-unused-text">
            {unusedText(unused)}{narrower ? " The permissions agents use stay." : ""}
          </span>
        </div>
      )}
      {stay && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="muted" style={{ flex: 1, fontSize: "var(--fs-meta)" }} data-testid="touch-ask-first-stay">{stay}</span>
          {props.onOpenLedger && <Button size="sm" onClick={props.onOpenLedger}>See what you've allowed</Button>}
        </div>
      )}
    </div>
  );
}

/** The picked tile's apps: each with how it holds the access and a Revoke of its own (automatic ones have none). */
function Picked(props: {
  id: string; holders: readonly Holder[]; refused: readonly { appId: string; name: string }[]; busy: boolean; recent: readonly Recent[];
  /** What was taken back from apps that no longer reach this area, from the window's record (touchTaken.ts). */
  taken?: readonly Taken[];
  onRevoke: (h: Holder) => void; onUndo: (x: Recent) => void; onOpen?: (appId: string) => void; onClose: () => void;
  agents?: readonly AgentHold[]; recentAgents?: readonly RecentAgent[]; use?: AgentUse;
  onAgentRevoke?: (h: AgentHold) => void; onAgentUndo?: (x: RecentAgent) => void; onOpenLine?: (lineId: string) => void;
}) {
  const name = tileName(props.id);
  const sentence = capabilityInfo(props.id).sentence;
  const hid = `touch-picked-${props.id.replace(/[^a-z0-9]/gi, "-")}`;
  const gone = props.recent.filter((x) => !props.holders.some((h) => h.appId === x.appId));
  // Round one hundred and three: an app this area was taken back from has its own row saying when and whether it heard,
  // beside the row with Undo while there is one, and on its own once that row goes.
  const taken = (props.taken ?? []).filter((t) => !props.holders.some((h) => h.appId === t.appId));
  const takenOnly = taken.filter((t) => !gone.some((x) => x.appId === t.appId));
  // An app revoked a moment ago has its own row with Undo; it joins "not allowed now" once that row and its record go.
  // Revoke moves an app down to where its Undo is, and Undo brings it back up; another tile is another list.
  const list = useRef<HTMLUListElement>(null);
  useRowMotion(list, [...props.holders, ...gone, ...takenOnly].map((x) => x.appId), { view: props.id });
  const refused = props.refused.filter((r) => !gone.some((x) => x.appId === r.appId) && !taken.some((t) => t.appId === r.appId));
  return (
    <section class="cmap-says" aria-labelledby={hid} data-testid="touch-picked" data-cap={props.id}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-2)" }}>
        <div class="cmap-says-h" id={hid} style={{ flex: 1 }}>{props.holders.length ? `Apps that can reach ${name}` : `No app can reach ${name} now`}</div>
        <Button size="sm" onClick={props.onClose} label={`Close the list for ${name}`}>Close</Button>
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-meta)", marginBottom: "var(--sp-1)" }}>{sentence}.</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
      <ul role="list" ref={list}>
        {props.holders.map((h) => (
          <li key={h.appId} data-flip-key={h.appId} data-testid="touch-holder" data-app={h.appId} style={{ alignItems: "center" }}>
            <span class="cmap-says-text" style={{ flex: 1 }}>
              <span style={{ fontWeight: "var(--fw-semibold)" }}>{h.name}</span>
              <span class="cmap-says-notes">{holdText(h)}</span>
            </span>
            {props.onOpen && <Button size="sm" onClick={() => props.onOpen?.(h.appId)} label={`Open ${h.name}'s page in the Library`}>Open</Button>}
            {/* Every Revoke on this map comes with Undo; an install or dev-folder grant has none, so it is revoked from the app's own Library page. */}
            {h.how !== "auto" && holderUndoable(h) && (
              <Button size="sm" disabled={props.busy} onClick={() => props.onRevoke(h)} label={`Revoke ${name} for ${h.name}`}>Revoke</Button>
            )}
          </li>
        ))}
        {gone.map((x) => {
          const t = taken.find((y) => y.appId === x.appId);
          return (
            <li key={`gone-${x.appId}`} data-flip-key={x.appId} data-testid="touch-revoked" data-app={x.appId} style={{ alignItems: "center" }}>
              <span class="cmap-says-text muted" style={{ flex: 1 }}>
                <span>{x.name}</span>
                <span class="cmap-says-notes">{[x.r.undoable ? putBackRowText(x.until) : "Revoked. There is no undo here.", t ? takenToldText(t) : ""].filter(Boolean).join(" ")}</span>
              </span>
              {x.r.undoable && <Button size="sm" disabled={x.undoing} onClick={() => props.onUndo(x)} label={`Undo: allow ${name} for ${x.name} again`}>{x.undoing ? "Undoing…" : "Undo"}</Button>}
            </li>
          );
        })}
        {takenOnly.map((t) => (
          <li key={`taken-${t.appId}`} data-flip-key={t.appId} data-testid="touch-taken" data-app={t.appId} style={{ alignItems: "center" }}>
            <span class="cmap-says-text muted" style={{ flex: 1 }}>
              <span>{t.appName}</span>
              <span class="cmap-says-notes">{takenText(t)}</span>
            </span>
            {props.onOpen && <Button size="sm" onClick={() => props.onOpen?.(t.appId)} label={`Open ${t.appName}'s page in the Library`}>Open</Button>}
          </li>
        ))}
        {refused.length > 0 && (
          <li data-testid="touch-refused">
            <span class="cmap-says-text muted">Asked for it and not allowed now: {andList(refused.map((r) => r.name))}.</span>
          </li>
        )}
      </ul>
      <AgentList name={name} agents={props.agents ?? []} recent={props.recentAgents ?? []} busy={props.busy} use={props.use}
        onRevoke={props.onAgentRevoke} onUndo={props.onAgentUndo} onOpenLine={props.onOpenLine} />
    </section>
  );
}

/**
 * The picked tile's agents: each standing yes that lets one reach it without asking, what it allows, how long, how much it
 * was used, and Revoke with Undo where the host puts back the very same line. A harness's yes ends its conversation when
 * struck, and an organisation's is not the person's to strike, so those open the Trust ledger instead of a Revoke here.
 */
function AgentList(props: {
  name: string; agents: readonly AgentHold[]; recent: readonly RecentAgent[]; busy: boolean; use?: AgentUse;
  onRevoke?: (h: AgentHold) => void; onUndo?: (x: RecentAgent) => void; onOpenLine?: (lineId: string) => void;
}) {
  const gone = props.recent.filter((x) => !props.agents.some((h) => h.line.id === x.hold.line.id));
  const list = useRef<HTMLUListElement>(null);
  useRowMotion(list, [...props.agents.map((h) => h.line.id), ...gone.map((x) => x.hold.line.id)], { view: props.name });
  if (!props.agents.length && !gone.length) return null;
  return (
    <div data-testid="touch-agents" style={{ marginTop: "var(--sp-2)" }}>
      <div class="cmap-says-h">Agents allowed without asking</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a ul styled list-style: none */}
      <ul role="list" ref={list}>
        {props.agents.map((h) => (
          <li key={h.line.id} data-flip-key={h.line.id} data-testid="touch-agent" data-line={h.line.id} style={{ alignItems: "center" }}>
            <span class="cmap-says-text" style={{ flex: 1 }}>
              <span style={{ fontWeight: "var(--fw-semibold)" }}>{h.name}</span>
              <span class="cmap-says-notes">{[holdWhat(h), holdNotes(h), unusedNote(h, Date.now(), props.use)].filter(Boolean).join(" ")}</span>
            </span>
            {h.revoke !== "undo" && props.onOpenLine && (
              <Button size="sm" onClick={() => props.onOpenLine?.(h.line.id)} label={`Open ${h.name}'s permission for ${props.name} in What you've allowed`}>Open</Button>
            )}
            {h.revoke === "undo" && props.onRevoke && (
              <Button size="sm" disabled={props.busy} onClick={() => props.onRevoke?.(h)} label={`Revoke ${h.name}'s permission for ${props.name}`}>Revoke</Button>
            )}
          </li>
        ))}
        {gone.map((x) => (
          <li key={`gone-${x.hold.line.id}`} data-flip-key={x.hold.line.id} data-testid="touch-agent-revoked" data-line={x.hold.line.id} style={{ alignItems: "center" }}>
            <span class="cmap-says-text muted" style={{ flex: 1 }}>
              <span>{x.hold.name}</span>
              <span class="cmap-says-notes">Revoked. It will ask before it uses {props.name} again.</span>
            </span>
            {props.onUndo && <Button size="sm" disabled={x.undoing} onClick={() => props.onUndo?.(x)} label={`Undo: put back ${x.hold.name}'s permission for ${props.name}`}>{x.undoing ? "Undoing…" : "Undo"}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
