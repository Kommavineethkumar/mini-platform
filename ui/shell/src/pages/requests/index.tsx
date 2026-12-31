// Requests (A3): one inbox for everything that needs a decision, with the who -> agent -> resource chain.
// Round two hundred and ninety-two: with hundreds of decided requests a row (`Row`) is drawn again only when what it shows changes
// (`rowWords`, `sameRowWords`), so the countdown's tick and a decision arriving no longer draw every row; its dates come from a kept
// formatter (`clock`); and as a list is first shown it fills after its first paint (../common/rowFill.ts `useRowFill`, as the Trust
// ledger does), with every row drawn at once first for the keyboard, the browser's find and printing.
// Round two hundred and ninety-eight: each read is merged into the requests the page holds (`mergeRequests`), so a request it showed
// stays when newer ones push it out of the host's newest 200, as Activity's events have since round two hundred and ninety-five.
// The request shown stays the one shown until the person answers it, picks another, or changes the tab or a filter: the list is in
// the order of what expires first, so "the first one" is another request as soon as one that expires sooner arrives (`open`).
import { createContext, type ComponentChildren, type JSX } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { memo } from "preact/compat";
import { OVERLAY_COORD_MAX, type ApprovalRequest } from "@mini/types";
import { useBump, Badge, Banner, BotAvatar, Button, Chip, ChipGroup, Empty, ErrorNote, Field, Icon, KV, Pill, Segmented, Select, Tile, useScrollEdges } from "@mini/kit";
import { api, decideShown } from "../../api/client";
import { actorLabel } from "../common/actors";
import { appNames, useApps, useContexts } from "../common/data";
import { clock, dayHeading, expiresIn, formatCountdown, fullTime } from "../common/format";
import { focusIsLost } from "../common/keepPlace";
import { useRowFill } from "../common/rowFill";
import { stepRows } from "../common/rowKeys";
import { useAction, useLoad, useRowMotion } from "../common/hooks";
import { pendingRequests, rulesTick } from "../../state";
import { labLeash, labTouch } from "../../state/labs";
import { decidedLedgerAction, madeLine, openLineMadeFrom } from "../../frame/decidedLedger";
import { CardFacts, CardWarnings, RadioChoices, useClickGuard } from "../../frame/ApprovalCard";
import { PANE_TRUST_BUTTON } from "../settings/trustForApp";
import { LeashStrip } from "../settings/LeashStrip";
import { hostLedgerLines } from "../settings/trustLogic";
import { setKeepClear } from "../../state/keepClear";
import { connection } from "../../state/store";
import { visibleInterval } from "../../state/visibleInterval";
import { orgName } from "../common/scopes";
import "./requests.css";
import { cardFor, decideRefusal, detailMasked, requestStainHint, splitOffers, type DecideRefusal } from "../../state/trustModel";
import { summaryShown } from "../../state/summaryShown";
import { stainLabOn } from "../../state/stainLab";
import { StainHint } from "../common/StainHint";
import { RequestStainPlaces } from "./RequestStainPlaces";
import { capabilityInfo } from "../common/capabilities";
import { appById } from "../../state/store";
import { narrowDecisions } from "../../state/refusalWords";
import { AppIcon, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import "../common/techDetails.css";
import { KIND_META, PASSWORD_NOTE, pendingCountLabel, QUESTION_TEXT_MAX, RISK_META, answerText, buildAnswer, limitsFor, chain, decidable, plainRowLabel, limitsText, decidedGroups, decisionsFor, routeRequestId, detailView, splitDetailRows, FACET_LABEL, filterRequests, installAsk, morePermissionsLabel, requestChips, rowLead, toggleFacet, type RequestFilter, type RowLead as RowLeadView, looksSecret, mergeRequests, questionOf, questionShown, rowTitle, siteOf, statusPill, taskSite, waiting, type InstallLine, type LimitChoice, decidedByText } from "./logic";

export function RequestsPage(props: PageProps) {
  const list = useLoad(() => api.requests("all"), [pendingRequests.value]);
  const apps = useApps();
  const tree = useContexts();
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  const routeId = routeRequestId(props.params);
  const [sel, setSel] = useState<string | undefined>(routeId);
  // NTF-03: chips by app, agent and status, combined; they start empty with each tab.
  const [filter, setFilter] = useState<RequestFilter>({});

  // Live: the shell store refreshes `pendingRequests` on request.created / request.decided events, which
  // re-runs the load above. Poll every 3 s while the events socket is down, and slowly as a safety net. Neither runs while the
  // window is hidden; on show the poll asks at once if a period went by.
  const offline = connection.value !== "online";
  useEffect(() => visibleInterval(() => void list.reload(), offline ? 3_000 : 20_000), [offline]);

  // Round two hundred and ninety-eight: what the page holds, each read merged into it by id; a read the page has merged already, or
  // none yet, changes nothing.
  const held = useRef<{ read?: ApprovalRequest[]; all: ApprovalRequest[] }>({ all: [] });
  if (list.data && list.data !== held.current.read) {
    // The shell's own read has every request that waits, the ones past the page's read too: those run out first.
    const waits = pendingRequests.peek();
    held.current = { read: list.data, all: mergeRequests([...held.current.all, ...waits], list.data, waits) };
  }
  const all = held.current.all;
  const names = appNames(apps.data);
  const pending = waiting(all);
  // The countdown clock: every second while there is something to count down, and not while the window is hidden.
  const ticking = pending.length > 0 || tab === "waiting";
  const [now, setNow] = useState(Date.now());
  useEffect(() => (ticking ? visibleInterval(() => setNow(Date.now()), 1000) : undefined), [ticking]);
  const allGroups = useMemo(() => decidedGroups(all, now), [all, Math.floor(now / 60_000)]);
  const tabRows = tab === "waiting" ? pending : allGroups.flatMap((g) => g.items);
  const chips = requestChips(tabRows, filter, names);
  const shownPending = filterRequests(pending, filter, names);
  const groups = allGroups.map((g) => ({ ...g, items: filterRequests(g.items, filter, names) })).filter((g) => g.items.length > 0);
  const rows = tab === "waiting" ? shownPending : groups.flatMap((g) => g.items);
  const filtered = Object.keys(filter).length > 0;
  // The requests the person answered here.
  const answered = useRef(new Set<string>());
  // The request on screen, picked or not. It stays when others arrive ahead of it, and when it ends by itself (then it says how it
  // ended and has no buttons): another one never takes its place under a press aimed at it. Only the person moves on (`letGo`), and
  // the first of the list is shown then, past one just answered that the host's list still has as waiting. An answer that lands once
  // the person has picked another leaves that one be.
  const open = useRef<string>();
  const letGo = () => { open.current = undefined; setSel(undefined); };
  const isAnswered = (r: ApprovalRequest) => r.status === "pending" && answered.current.has(r.id);
  const current = all.find((r) => r.id === sel) ?? (open.current !== undefined ? all.find((r) => r.id === open.current) : rows.find((r) => !isAnswered(r)));
  if (current) open.current = current.id;
  // Below NARROW_PX (a third or half pane, a phone) there is no room for two columns: the page shows the list, and a
  // picked request replaces it with a Back control (B13).
  const box = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(box);
  // Both columns fit, only just: the list and the labels give way, so what a request asks for is not read a word a line.
  const tight = useNarrow(box, TIGHT_PX);
  const showList = !narrow || sel === undefined;
  // Nothing in this list and no filter hiding any: the list takes the whole page, rather than stand beside an empty half.
  const bare = !narrow && !!list.data && !current && (tab === "waiting" ? pending.length === 0 : allGroups.length === 0);
  const showDetail = narrow ? sel !== undefined : !bare;

  // Round two hundred and ninety-two: as a list is first shown (a tab picked, the list back after a narrow pane's detail) it draws
  // its first rows at once and the rest after the first paint, and a chip pressed fills it the same way from the rows already drawn;
  // a link to one request draws every row at once.
  const fill = useRowFill(rows.length, `${tab}|${showList}`, routeId !== undefined, filter);
  // The request the person answered leaves the list where it stood and the ones under it close up; Waiting or Decided, or a filter,
  // picked settles the list as a whole. A request that arrives or runs out by itself moves nothing.
  const listBox = useRef<HTMLDivElement>(null);
  const ids = rows.map((r) => r.id);
  const view = JSON.stringify([tab, filter]);
  const lastList = useRef({ ids, view });
  const wentByAnswer = lastList.current.ids.some((id) => answered.current.has(id) && !ids.includes(id));
  useRowMotion(listBox, list.data ? ids : undefined, { view, off: lastList.current.view === view && !wentByAnswer });
  lastList.current = { ids, view };
  // The list is one Tab stop, the request shown (else the first row), and the arrows step through it (rowKeys.ts).
  const stopId = rows.some((r) => r.id === current?.id) ? current?.id : rows[0]?.id;
  // Where the keyboard goes when the page itself takes away what it was on. A request answered: its buttons go and the next one is
  // shown, so it lands on that request's row, never on its Allow (or on Waiting, with none left). A narrow pane shows the list or
  // one request: on Back as a request opens, and on that request's row again as the list comes back.
  const focusFrom = useRef<string>();
  const backBox = useRef<HTMLDivElement>(null);
  const lastSel = useRef(sel);
  if (sel) lastSel.current = sel;
  const listWas = useRef(showList);
  const focusRow = (id: string | undefined) => {
    const all = [...(listBox.current?.querySelectorAll<HTMLElement>("button.row") ?? [])];
    (all.find((b) => b.dataset.request === id) ?? all.find((b) => b.tabIndex === 0) ?? box.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
  };
  useLayoutEffect(() => {
    const swapped = listWas.current !== showList;
    listWas.current = showList;
    const was = focusFrom.current;
    if (was && (current?.id !== was || !showDetail)) {
      if (current?.id !== was) focusFrom.current = undefined;
      if (showList) focusRow(undefined);
    } else if (swapped && focusIsLost()) {
      if (showList) focusRow(lastSel.current); else backBox.current?.querySelector("button")?.focus();
    }
  }, [current?.id, showList]);
  // The detail settles into place when the person's own choice replaced it (a row picked, the other tab, a request answered and the
  // next one shown), not when a request arriving or the first load does. Worked out on the draw where the choice changed; the
  // detail is keyed by request, so it reads this once, as it mounts.
  const choice = `${tab}|${sel ?? ""}`;
  const lastChoice = useRef(choice);
  const lastShown = useRef(current?.id);
  const next = lastShown.current !== undefined && lastShown.current !== current?.id && answered.current.has(lastShown.current);
  const chosen = lastChoice.current !== choice || next;
  lastChoice.current = choice;
  lastShown.current = current?.id;
  const count = useRef<HTMLSpanElement>(null);
  useBump(count, pending.length);
  // With many askers the filters take a few rows and scroll, so the requests themselves stay in sight.
  const filterBox = useRef<HTMLDivElement>(null);
  // On a phone they are one line that scrolls sideways: a chip there is as wide as the page, so rows of them hid the requests.
  useScrollEdges(filterBox, `${chips.length}:${showList}:${narrow}`, narrow ? "x" : "y");
  const stainOn = stainLabOn.value;
  const words = (r: ApprovalRequest) => rowWords(r, names, now, stainOn);

  useEffect(() => {
    if (routeId) {
      fill.drawAll();
      setSel(routeId);
      setFilter({});
      const r = all.find((x) => x.id === routeId);
      if (r) setTab(r.status === "pending" ? "waiting" : "decided");
    }
  }, [routeId, list.data === undefined]);

  return (
    <Page>
      <div ref={box} data-narrow={narrow ? "" : undefined} style={{ flex: 1, minHeight: 0, display: "flex" }}>
        {showList && <div style={{ width: narrow || bare ? "100%" : tight ? 300 : 360, flex: narrow || bare ? 1 : "none", minWidth: 0, borderRight: narrow || bare ? 0 : "1px solid var(--hair)", display: "flex", flexDirection: "column", minHeight: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", padding: "var(--sp-4) var(--sp-4) var(--sp-25)" }}>
            <h1 class="t-head" style={{ margin: 0 }}>Requests</h1>
            {pending.length > 0 && <span ref={count} style={{ display: "inline-flex" }}><Badge>{pendingCountLabel(pending.length)}<span class="sr-only"> waiting</span></Badge></span>}
            <span style={{ flex: 1 }} />
            <Segmented label="Requests view" value={tab} onChange={(v) => { setTab(v); letGo(); setFilter({}); }} items={[{ value: "waiting", label: "Waiting" }, { value: "decided", label: "Decided" }]} />
          </div>
          {chips.length > 0 && <div ref={filterBox} class={`rq-filters mini-scroll-fade${narrow ? " rq-one-line" : ""}`} style={{ padding: "var(--sp-1) var(--sp-4) var(--sp-2)", marginTop: "calc(-1 * var(--sp-1))", flex: "none", ...(narrow ? {} : { maxHeight: "calc(4.5 * (var(--hit) + var(--sp-1)))", overflowY: "auto" }) }}>
            <ChipGroup label="Filter requests">
              <Chip pressed={!filtered} onClick={() => setFilter({})}>All</Chip>
              {chips.map((c) => <Chip key={`${c.kind}:${c.key}`} pressed={filter[c.kind] === c.key} count={c.count}
                label={`${FACET_LABEL[c.kind]}: ${c.label}, ${c.count}`} onClick={() => { setFilter(toggleFacet(filter, c)); letGo(); }}>{FACET_LABEL[c.kind]}: {c.label}</Chip>)}
            </ChipGroup>
          </div>}
          <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "var(--sp-1) var(--sp-2) var(--sp-3)" }} {...fill.listProps}>
            {bare && <RequestsLeash />}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys between the rows' own buttons */}
            <div ref={listBox} onKeyDown={(e) => stepRows(e)}>
            {list.error && !list.data ? <ErrorState error={list.error} cause={list.cause} onRetry={list.reload} title="Mini cannot load requests" safe="No request was answered or changed." />
              : list.loading && !list.data ? <div style={{ padding: "var(--sp-2)" }}><Loading /></div>
              : tab === "waiting" ? (
                pending.length === 0
                  ? <Settled on={wentByAnswer}><Empty icon="check" title="Nothing waiting" sub="When an app or the agent needs you, it shows here and at the top of the window." /></Settled>
                  : shownPending.length === 0 ? <NoMatch onClear={() => setFilter({})} />
                  : shownPending.slice(0, fill.upTo).map((r) => <Row key={r.id} id={r.id} w={words(r)} selected={current?.id === r.id} stop={stopId === r.id} pick={setSel} />)
              ) : allGroups.length === 0 ? <Empty icon="clock" title="No decisions yet" sub="What you allow and do not allow is kept here." />
              : groups.length === 0 ? <NoMatch onClear={() => setFilter({})} />
              : drawnGroups(groups, fill.upTo).map((g) => (
                <div key={g.heading}>
                  <h2 class="cap" style={{ margin: 0, padding: "var(--sp-3) var(--sp-2) var(--sp-1)" }}>{g.heading}</h2>
                  {g.items.map((r) => <Row key={r.id} id={r.id} w={words(r)} selected={current?.id === r.id} stop={stopId === r.id} pick={setSel} />)}
                </div>
              ))}
            </div>
          </div>
        </div>}
        {showDetail && <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "auto" }}>
          {narrow && <div ref={backBox} style={{ padding: "var(--sp-3) var(--sp-4) 0" }}><Button icon="left" onClick={() => setSel(undefined)}>Requests</Button></div>}
          <RequestsLeash />
          {current
            ? <KeyWidth.Provider value={tight ? 100 : KEY_WIDTH}><Detail key={current.id} settle={chosen} follows={next} r={current} names={names} now={now} orgOf={(id) => orgName(tree.data, id.replace(/^org:/, ""))}
                onDecided={(msg, action) => { if (action) props.toast(msg, action); else props.toast(msg); answered.current.add(current.id); if (open.current === current.id) { focusFrom.current = current.id; letGo(); } void list.reload(); }} /></KeyWidth.Provider>
            : (tab === "waiting" ? pending.some((r) => !isAnswered(r)) : allGroups.length > 0) && <Settled on={chosen} style={{ paddingTop: "var(--req-empty-top, 58px)" }}><Empty icon="shield" title="Select a request" sub="Pick one on the left to see who is asking and what happens if you allow it." /></Settled>}
        </div>}
      </div>
    </Page>
  );
}

/** What stands in for the list or the detail once an answer emptied it settles into place (`on`, read once as it mounts); on a page that opens empty it is simply there. */
function Settled({ on, children, style }: { on: boolean; children: ComponentChildren; style?: JSX.CSSProperties }) {
  const [cls] = useState(() => (on ? "mini-settle-sm" : undefined));
  return <div class={cls} style={style}>{children}</div>;
}

function NoMatch({ onClear }: { onClear: () => void }) {
  return <Empty icon="search" title="Nothing matches these filters" sub="Other requests are still here." action={<Button onClick={onClear}>Show all</Button>} />;
}

/** Round two hundred and ninety-two: the groups as drawn, their requests in reading order up to `upTo`, a group shown once its first is. */
function drawnGroups<G extends { items: ApprovalRequest[] }>(groups: G[], upTo: number): G[] {
  if (upTo === Infinity) return groups;
  let budget = upTo;
  return groups.flatMap((g) => {
    if (budget <= 0) return [];
    const items = budget >= g.items.length ? g.items : g.items.slice(0, budget);
    budget -= items.length;
    return [{ ...g, items }];
  });
}

type PillKind = ReturnType<typeof statusPill>["kind"];
/**
 * Round two hundred and ninety-two: what a row shows, worked out by the list on each draw (against the time now, for a waiting
 * request's "expires in") and compared with what it showed (`sameRowWords`), so a row is drawn again only when one of these changes.
 */
interface RowWords {
  lead: RowLeadView; title: string; summary: string; /** What exactly, where many ask with the same words: "Run: git status". */ exact?: string; stain?: string; when: string;
  pill: { kind: PillKind; text: string; icon?: string }; risk?: { pill: PillKind; label: string };
}

function rowWords(r: ApprovalRequest, names: Record<string, string>, now: number, stainOn: boolean): RowWords {
  const k = KIND_META[r.kind];
  const st = statusPill(r);
  const risk = RISK_META[r.risk];
  return {
    lead: rowLead(r, names),
    title: rowTitle(r, names),
    summary: summaryShown(r),
    exact: exactAsk(r),
    // Labs Stain: a waiting request that carries a value a page showed says so in the list, by site (never the value).
    stain: r.status === "pending" && r.kind !== "question" ? requestStainHint(r, stainOn) : undefined,
    when: r.status === "pending" ? (r.routedTo === "user" ? expiresIn(r.expiresAt, now) : "Sent to your organisation's admins") : clock(r.decidedAt ?? r.createdAt),
    pill: r.status === "pending" ? (r.routedTo !== "user" ? { kind: "progress", icon: "org", text: "Admin" } : { kind: k.pill, text: k.label }) : { kind: st.kind, text: st.text },
    risk: risk ? { pill: risk.pill, label: risk.label } : undefined,
  };
}

const sameLead = (a: RowLeadView, b: RowLeadView): boolean =>
  a.kind === "app" ? b.kind === "app" && a.appId === b.appId && a.name === b.name
  : a.kind === "agent" ? b.kind === "agent" && a.seed === b.seed && a.name === b.name
  : b.kind === "kind" && a.icon === b.icon;

/** The card's own first line for a waiting action, when it says more than the summary does. Read once for each read of the request. */
const exacts = new WeakMap<ApprovalRequest, string>();
function exactAsk(r: ApprovalRequest): string | undefined {
  if (r.status !== "pending" || r.kind !== "action") return undefined;
  let what = exacts.get(r);
  if (what === undefined) {
    what = cardFor(r).what.text.replace(/\s+/g, " ").trim();
    if (summaryShown(r).toLowerCase().includes(what.toLowerCase())) what = "";
    exacts.set(r, what);
  }
  return what || undefined;
}

/** Round two hundred and ninety-two: whether a row would show the same as it did. */
function sameRowWords(a: RowWords, b: RowWords): boolean {
  return a.title === b.title && a.summary === b.summary && a.exact === b.exact && a.stain === b.stain && a.when === b.when
    && a.pill.kind === b.pill.kind && a.pill.text === b.pill.text && a.pill.icon === b.pill.icon
    && a.risk?.pill === b.risk?.pill && a.risk?.label === b.risk?.label && sameLead(a.lead, b.lead);
}

/** NTF-03: a row leads with who asked: the app's own icon, or the agent's avatar; the request's kind only when neither. */
function RowLead({ lead }: { lead: RowLeadView }) {
  if (lead.kind === "app") return <span class="rq-lead" style={{ display: "inline-flex", flex: "none" }}><AppIcon appId={lead.appId} name={lead.name} size={30} /></span>;
  if (lead.kind === "agent") return <span class="rq-lead" style={{ display: "inline-flex", flex: "none" }}><BotAvatar seed={lead.seed} size={30} /></span>;
  return <Tile icon={lead.icon} size={30} radius={9} color="var(--muted)" bg="var(--wash)" />;
}

/** A request's row. Round two hundred and ninety-two: its press picks it by id through the page's own setter, which never changes. */
const Row = memo(function Row({ id, w, selected, stop, pick }: { id: string; w: RowWords; selected: boolean; /** The list's Tab stop. */ stop: boolean; pick: (id: string) => void }) {
  return (
    <button type="button" class="row" data-request={id} data-flip-key={id} tabIndex={stop ? 0 : -1} onClick={() => pick(id)} aria-current={selected ? "true" : undefined}
      style={{ height: "auto", width: "100%", border: 0, textAlign: "left", alignItems: "flex-start", gap: "var(--sp-25)", padding: "var(--sp-25) var(--sp-25)", margin: "var(--sp-05) 0", ...(selected ? { background: "var(--sel)" } : {}), borderRadius: "var(--r-lg)" }}>
      <RowLead lead={w.lead} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontSize: "var(--fs-body)", fontWeight: "var(--fw-semibold)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{w.title}</span>
        <span title={w.summary} style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere", fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>{w.summary}</span>
        {w.exact && <span class="req-row-exact" title={w.exact}>{w.exact}</span>}
        {w.stain && <StainHint text={w.stain} class="req-row-stain" />}
        <span class="muted" style={{ display: "block", fontSize: "var(--fs-meta)", marginTop: "var(--sp-05)" }}>{w.when}</span>
      </span>
      <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "var(--sp-05)", flex: "none" }}>
        <Pill kind={w.pill.kind} icon={w.pill.icon}>{w.pill.text}</Pill>
        {w.risk && <Pill kind={w.risk.pill}>{w.risk.label} risk</Pill>}
      </span>
    </button>
  );
}, (a, b) => a.id === b.id && a.selected === b.selected && a.stop === b.stop && a.pick === b.pick && sameRowWords(a.w, b.w));

type ToastAction = { label: string; run: () => void };

/** A check's look: a glyph of its own and a word for each outcome, so a failure never differs from a caution by colour alone. */
function checkLook(ok: boolean | "warn"): { icon: string; ink: string; word: string } {
  if (ok === true) return { icon: "check", ink: "var(--ok-ink)", word: "Passed" };
  if (ok === "warn") return { icon: "warn", ink: "var(--warn-ink)", word: "Caution" };
  return { icon: "x", ink: "var(--danger-ink)", word: "Failed" };
}

/** The rows `detailView` makes of a question's own fields (prompt, choices, allowText, waitFor). */
const QUESTION_ROWS: ReadonlySet<string> = new Set(["Prompt", "Choices", "Allow text", "Wait for"]);

/** The plain name of what a request is about: the action's title in its app, or the permission's as an install review says it. */
function exactTitle(r: ApprovalRequest): string | undefined {
  if (r.capability) { const t = capabilityInfo(r.capability).title; return t && t !== r.capability ? t : undefined; }
  return r.appId ? appById.value.get(r.appId)?.manifest.actions?.find((a) => a.id === r.action)?.title : undefined;
}
const detailRow = ([a, b]: [string, string], _i: number, rows: [string, string][]): [string, ComponentChildren] => [plainRowLabel(a, rows), <span class={/^(Input|Arguments)/.test(a) ? "mono" : ""} style={{ fontSize: "var(--fs-sm)" }}>{b}</span>];

function Detail({ r, names, now, orgOf, onDecided, settle, follows }: { r: ApprovalRequest; names: Record<string, string>; now: number; orgOf: (id: string) => string | undefined; onDecided: (msg: string, action?: ToastAction) => void; /** Mounted by the person's own choice: settle into place (kit `.mini-settle-sm`), read once as it mounts. */ settle?: boolean; /** Mounted in the place of the request just answered, read once as it mounts. */ follows?: boolean }) {
  const k = KIND_META[r.kind];
  const risk = RISK_META[r.risk];
  const side = useContext(KeyWidth) < KEY_WIDTH ? "var(--sp-4)" : "var(--sp-6)"; // with little room the three answers still stand on one line
  // Round two hundred and twenty-one: the summary and what the request carries are shown with every card or routing number
  // masked (`summaryShown`, `detailMasked`); the request, its limits and its decision use the request as it is.
  const detailShown = detailMasked(r.detail);
  // An install request that carries its permission lines shows them in the install review's words, in place of the raw rows.
  const ask = installAsk(r.kind, detailShown);
  const dv = detailView(detailShown);
  const split = splitDetailRows(dv.rows, detailShown);
  // A question's own fields are its form below, not rows of raw keys and ids over it.
  const plain = r.kind === "question" ? split.plain.filter(([k]) => !QUESTION_ROWS.has(k)) : split.plain, technical = [...split.technical, ...(dv.tech ?? [])];
  const nodes = chain(r, names, undefined, exactTitle);
  // A call that is asked every time: what it does is on the host's card, and one yes covers one run.
  const card = useMemo(() => cardFor(r), [r]);
  const facts = card.facts ? card : undefined;
  const site = siteOf(r);
  const [limits, setLimits] = useState<LimitChoice>({ for: "default", where: "default" });
  const [settleOnMount] = useState(() => (settle ? "mini-settle-sm" : undefined));
  // Simple first: Don't allow and the main choice show; the longer-lasting ways to allow wait behind "More ways to allow".
  const [moreWays, setMoreWays] = useState(false);
  useEffect(() => setMoreWays(false), [r.id]);
  // "More ways to allow" goes once pressed: the focus moves on to the first way it showed (they come first in the bar),
  // instead of falling to the page with the button.
  const decisionBar = useRef<HTMLDivElement>(null);
  const moreWaysFocus = useRef(false);
  useLayoutEffect(() => {
    if (!moreWays || !moreWaysFocus.current) return;
    moreWaysFocus.current = false;
    decisionBar.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [moreWays]);
  const act = useAction();
  // The click-through guard of Mini's own approval card (TRUST-SPEC 5.10): a button that allows waits half a second once the request
  // comes into view, and again when what it asks for changes in place. Where this request took the place of the one just answered,
  // every button waits as it appears, so the second press of a double click never answers a request nobody has read.
  const armed = useClickGuard(card);
  const [taking] = useState(() => !!follows);
  const settled = useRef(false);
  if (armed) settled.current = true;
  const held = (deny: boolean) => !armed && (!deny || (taking && !settled.current));
  const canDecide = decidable(r, now);
  // Mini's notices rest above the bar with the buttons, so "Allowed once" never lies over the next request's own.
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const box = () => { const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height, scale: 1 }; };
    setKeepClear(`requests:${r.id}`, { rects: [{ x: 0, y: 0, w: OVERLAY_COORD_MAX, h: OVERLAY_COORD_MAX }], frame: el, box, shown: () => el.isConnected, part: true });
    return () => setKeepClear(`requests:${r.id}`, null);
  }, [r.id, r.status]);
  const routed = r.routedTo !== "user";
  const st = statusPill(r);
  const q = questionOf(r);

  // Decisions the host refused (TRUST-HOST.md "Decide", Part 2): each takes away the buttons it rules out, the latest is said in
  // plain words above what is left.
  const [refused, setRefused] = useState<DecideRefusal[]>([]);
  const decide = async (d: ReturnType<typeof decisionsFor>[number]) => {
    let no: DecideRefusal | undefined;
    const res = await act.run(async () => {
      try { return await decideShown(r, d.decision, limitsFor(r, d.decision, limits)); }
      catch (e) { no = decideRefusal(e); if (!no) throw e; return undefined; }
    });
    if (no) { const said = no; setRefused((x) => [...x, said]); return; }
    if (!res) return;
    // Round two hundred and sixty-five: a yes that leaves a line in the Trust ledger offers Open the Trust ledger, at that line,
    // as the approval card's toast does (frame/decidedLedger.ts); nothing is read until it is pressed.
    const ledger = decidedLedgerAction(r.id, d.decision);
    onDecided(r.kind === "agent_connect" ? (d.decision === "deny" ? `${actorLabel(r.actor, names)} was not connected` : `${actorLabel(r.actor, names)} is connected`) : d.decision === "deny" ? "Not allowed" : d.decision === "allow_always" ? "Allowed, and a rule was added" : d.decision === "allow_task_site" ? `Allowed on ${taskSite(r)} for this task` : d.decision === "allow_task" || d.decision === "allow_task_where" ? "Allowed for this task" : "Allowed once",
      ledger && { label: ledger.action, run: ledger.onAction });
  };

  return (
    <div class={settleOnMount} style={{ minHeight: "100%", display: "flex", flexDirection: "column" }}>
      <div style={{ flex: 1, padding: `var(--sp-5) ${side}`, display: "flex", flexDirection: "column", gap: "var(--sp-4)", maxWidth: 860 }}>
        {/* In a narrow pane the risk and the countdown drop below the title instead of squeezing it to a word a line. */}
        <div class="rq-head" style={{ display: "flex", alignItems: "flex-start", flexWrap: "wrap", gap: "var(--sp-3)" }}>
          <Tile icon={k.icon} size={40} radius={11} color="var(--agent-ink)" bg="var(--wash)" />
          <div class="rq-head-t" style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "break-word" }}>
            <h2 class="t-title" style={{ margin: 0 }}>{summaryShown(r)}</h2>
            <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{k.label} · {actorLabel(r.actor, names)} · asked {dayHeading(r.createdAt, now) === "Today" ? clock(r.createdAt) : `${dayHeading(r.createdAt, now)} at ${clock(r.createdAt)}`}</div>
          </div>
          {/* The two pills go together: on a phone one stayed by the title while the other wrapped under it. */}
          <span class="rq-pills">
          <Pill kind={risk.pill}>{risk.label} risk</Pill>
          {r.status === "pending"
            ? <Pill kind={r.expiresAt > now ? "warn" : "neutral"} icon="clock"><time class="num" dateTime={new Date(r.expiresAt).toISOString()}>{formatCountdown(r.expiresAt, now)}</time></Pill>
            : <Pill kind={st.kind}>{st.text}</Pill>}
          </span>
        </div>

        <div role="group" aria-label="Who is asking" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          {nodes.map((n, i) => (
            <>
              {i > 0 && <span style={{ color: "var(--faint)", display: "flex" }}><Icon name="right" size={13} /></span>}
              <span title={n.exact} style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)", padding: "5px var(--sp-25) 5px var(--sp-15)", borderRadius: "var(--r-lg)", background: "var(--fill)" }}>
                <Tile icon={n.icon} size={24} radius={7} color="var(--muted)" />
                <span style={{ lineHeight: "var(--lh-tight)", fontSize: "var(--fs-sm)" }}>{n.label}{n.sub && <span class="muted" style={{ display: "block", fontSize: "var(--fs-meta)" }}>{n.sub}</span>}</span>
              </span>
            </>
          ))}
        </div>

        {(!q || r.status !== "pending" || !canDecide || !!facts?.facts || !!dv.text || plain.length + technical.length > 0) && <div class="card" style={{ padding: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
          <h3 class="cap" style={{ margin: 0 }}>{r.status === "pending" && !q ? "What happens if you allow" : "What was asked"}</h3>
          {facts?.facts ? <CardFacts card={facts} /> : ask ? <InstallAskLines ask={ask} /> : (dv.text || (q && !(r.status === "pending" && canDecide))) && <div style={{ fontSize: "var(--fs-body)", overflowWrap: "anywhere" }}>{dv.text || (q && questionShown(q).prompt)}</div>}
          {!ask && !facts?.facts && plain.length > 0 && <Facts rows={plain.map(detailRow)} />}
          {!ask && !facts?.facts && !dv.text && !q && dv.rows.length === 0 && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>No more detail was given. {r.summary ? `It wants to: ${r.summary.replace(/[.\s]+$/, "")}.` : r.capability ? `It wants to use ${r.capability}.` : ""}</div>}
          {!ask && technical.length > 0 && (
            <details class="req-tech tech-disc">
              <summary>Technical details</summary>
              <div style={{ paddingTop: "var(--sp-2)" }}><Facts rows={technical.map(([a, b]) => [a, <span class="mono" style={{ fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>{b}</span>])} /></div>
            </details>
          )}
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Every decision is saved in Activity.</div>
        </div>}

        {r.status === "pending" && !q && <CardWarnings card={card} />}

        {/* Labs Stain (round one hundred and nineteen): where the Agent had put this request's marked values, with an Open each. */}
        <RequestStainPlaces r={r} on={stainLabOn.value} />

        {dv.checks.length > 0 && (
          <div class="card" style={{ padding: "var(--sp-4)" }}>
            <h3 class="cap" style={{ margin: "0 0 var(--sp-2)" }}>Checks</h3>
            {dv.checks.map((c, i) => {
              const look = checkLook(c.ok);
              return (
                <div key={i} class="req-check" style={{ display: "flex", gap: "var(--sp-2)", fontSize: "var(--fs-body)", padding: "var(--sp-05) 0" }}>
                  <span style={{ color: look.ink, display: "flex", paddingTop: "var(--sp-05)" }}><Icon name={look.icon} size={14} /></span>
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}><span class="sr-only">{look.word}: </span>{c.text}</span>
                </div>
              );
            })}
          </div>
        )}

        {q && r.status === "pending" && canDecide && <QuestionForm q={q} busy={act.busy} waits={held(false)} cancelWaits={held(true)} error={act.error}
          onAnswer={(a) => void act.run(() => api.decide(r.id, "answer", undefined, undefined, a)).then((x) => { if (x) onDecided("Answered"); })}
          onCancel={() => void act.run(() => api.decide(r.id, "deny")).then((x) => { if (x) onDecided("Cancelled"); })} />}
        {q && r.status !== "pending" && answerText(r) && <Facts rows={[["Your answer", <span style={{ fontSize: "var(--fs-sm)" }}>{answerText(r)}</span>]]} />}

        {canDecide && !facts?.facts && (r.kind === "action" || r.kind === "capability" || r.kind === "credential") && (
          <details class="card req-limits tech-disc" open={limits.for !== "default" || limits.where !== "default" || undefined} style={{ padding: "var(--sp-3) var(--sp-4)" }}>
            <summary class="cap">Limits if you allow</summary>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)", paddingTop: "var(--sp-2)" }}>
            <div style={{ display: "flex", gap: "var(--sp-25)", flexWrap: "wrap" }}>
              <Select width={220} label="How long" value={limits.for} onChange={(v) => setLimits({ ...limits, for: v })}
                options={[{ value: "default", label: "Standard for this choice" }, { value: "15m", label: "15 minutes" }, { value: "1h", label: "1 hour" }, { value: "day", label: "24 hours" }]} />
              {site && <Select width={220} label="Where" value={limits.where} onChange={(v) => setLimits({ ...limits, where: v })}
                options={[{ value: "default", label: "As asked" }, { value: "site", label: `Only ${site}` }, { value: "any", label: "Any site" }]} />}
            </div>
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Limits narrow the grant. They do not apply to Don't allow.</div>
            </div>
          </details>
        )}
        {routed && r.status === "pending" && (
          <Banner role="status" icon="org">Waiting for {orgOf(r.routedTo) ?? "your organisation"}'s admins to decide. You will see the outcome here.</Banner>
        )}
        {r.status !== "pending" && (
          <Facts rows={[
            ["Outcome", st.text],
            ["Decided by", decidedByText(r)],
            ["When", r.decidedAt ? fullTime(r.decidedAt) : "Unknown"],
            ...(limitsText(r.limits) ? [["Limits", limitsText(r.limits)] as [string, string]] : []),
          ]} />
        )}
        {/* Round two hundred and sixty-five: a decided yes that left a line opens it; the ledger is read only on the press. */}
        {labTouch.value && madeLine(r) && (
          <div><Button class="req-ledger" onClick={() => { void openLineMadeFrom(r.id); }}>{PANE_TRUST_BUTTON}</Button></div>
        )}
        {canDecide && refused.length > 0 && <Banner tone="warn" role="status" icon="shield" class="req-refusal">{refused.at(-1)?.text}</Banner>}
        <ErrorNote error={act.error} />
      </div>

      {r.status === "pending" && (
        <div ref={bar} style={{ position: "sticky", bottom: 0, background: "var(--cover)", borderTop: "1px solid var(--hair)", padding: `var(--sp-3) ${side}`, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)" }}>
          <span class="muted" style={{ flex: "1 1 220px", fontSize: "var(--fs-sm)", display: "flex", gap: "var(--sp-15)", alignItems: "center" }}><Icon name="shield" size={13} />Mini asks you this, not the app or page.</span>
          {canDecide && r.kind === "question" ? null : canDecide
            ? <div ref={decisionBar} style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", justifyContent: "flex-end", marginLeft: "auto" }}>{(() => {
                const all = narrowDecisions(decisionsFor(r.kind, r), refused);
                const { main, more: extra } = splitOffers(all);
                const shown = moreWays ? [...extra, ...main] : main;
                return <>
                  {extra.length > 0 && !moreWays && <Button kind="ghost" expanded={false} disabled={act.busy || held(false)} onClick={() => { moreWaysFocus.current = true; setMoreWays(true); }}>More ways to allow</Button>}
                  {/* The further ways settle in as they are asked for; the choices that were there keep their places at the end of the bar. */}
                  {shown.map((d) => <Button key={`${d.decision} ${d.label}`} class={extra.includes(d) ? "mini-settle-sm" : undefined} kind={d.primary ? "primary" : ""} disabled={act.busy || held(d.decision === "deny")} onClick={() => decide(d)}>{d.label}</Button>)}
                </>;
              })()}</div>
            : <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{routed ? "An admin decides this one." : "This request expired."}</span>}
        </div>
      )}
    </div>
  );
}

/** One permission line: its plain title, Sensitive said in words (never by colour alone), the sentence, and the app's reason. */
function InstallLineRow({ l }: { l: InstallLine }) {
  return (
    <li class="req-perm" data-sensitive={l.sensitive ? "" : undefined} style={{ display: "flex", gap: "var(--sp-25)", padding: "var(--sp-25) 0", borderTop: "1px solid var(--hair)" }}>
      <span style={{ color: l.sensitive ? "var(--warn-ink)" : "var(--muted)", display: "flex", paddingTop: "var(--sp-05)" }}><Icon name={l.sensitive ? "warn" : "shield"} size={14} /></span>
      <div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-sm)" }}>
          <span style={{ fontWeight: "var(--fw-semibold)" }}>{l.title}</span>
          {l.sensitive && <Pill kind="warn">Sensitive</Pill>}
        </div>
        <div style={{ fontSize: "var(--fs-sm)" }}>{l.sentence}</div>
        {l.reason && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Why: {l.reason}</div>}
        {l.perUse && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Allowing this only lets the app ask. You decide each time.</div>}
      </div>
    </li>
  );
}

const PERM_LIST = { listStyle: "none", margin: 0, padding: 0 } as const;

/**
 * What an install would let the app do, before Allow: the install review's lines (pages/library/InstallFlow.tsx
 * `PermissionLines`, same titles, sentences and reasons), sensitive ones first and in sight, the others behind one disclosure.
 */
function InstallAskLines({ ask }: { ask: NonNullable<ReturnType<typeof installAsk>> }) {
  const hidden = ask.rest.length + ask.more;
  return (
    <>
      {ask.description && <div style={{ fontSize: "var(--fs-body)" }}>{ask.description}</div>}
      {ask.note && <div class="req-install-note" style={{ fontSize: "var(--fs-sm)" }}>{ask.note}</div>}
      <div>
        <h3 class="cap" style={{ margin: "0 0 var(--sp-1)" }}>Permissions</h3>
        <ul class="req-perms" style={PERM_LIST}>{ask.lines.map((l, i) => <InstallLineRow key={i} l={l} />)}</ul>
        {hidden > 0 && (
          <details class="req-perms-more tech-disc" style={{ borderTop: "1px solid var(--hair)", paddingTop: "var(--sp-2)" }}>
            <summary>{morePermissionsLabel(hidden)}</summary>
            <ul style={{ ...PERM_LIST, marginTop: "var(--sp-2)" }}>{ask.rest.map((l, i) => <InstallLineRow key={i} l={l} />)}</ul>
            {ask.more > 0 && <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-2) 0", borderTop: "1px solid var(--hair)" }}>{ask.rest.length ? "and " : ""}{ask.more} more</div>}
          </details>
        )}
      </div>
      {ask.rows.length > 0 && (
        <details class="req-install-tech tech-disc">
          <summary>Technical details</summary>
          <div style={{ paddingTop: "var(--sp-2)" }}><Facts rows={ask.rows.map(([a, b]) => [a, <span style={{ fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>{b}</span>])} /></div>
        </details>
      )}
    </>
  );
}

/** Answer form for a `question` request: choices, optional free text (never for passwords), and Done / Cancel for tab hand-offs. */
function QuestionForm({ q, busy, waits, cancelWaits, error, onAnswer, onCancel }: { q: NonNullable<ReturnType<typeof questionOf>>; busy: boolean; /** The click-through guard: the answer, and Cancel, wait a moment. */ waits: boolean; cancelWaits: boolean; error: unknown; onAnswer: (a: NonNullable<ReturnType<typeof buildAnswer>["answer"]>) => void; onCancel: () => void }) {
  const [choice, setChoice] = useState<string | undefined>();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const handoff = !!q.waitFor && !q.choices.length && !q.allowText;
  // Round two hundred and fifty-seven: the prompt and the choices show masked; the answer is built from `q` and sent by id.
  const shown = questionShown(q);
  const send = () => {
    const r = buildAnswer(q, { choiceId: choice, text });
    if (r.problem) setProblem(r.problem); else if (r.answer) { setProblem(undefined); onAnswer(r.answer); }
  };
  return (
    <div class="card" style={{ padding: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-3)" }} role="group" aria-label="Answer the question">
      <div style={{ fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{shown.prompt}</div>
      {q.waitFor && (
        <Banner role="status" icon="globe">{q.waitFor.label} in the tab{q.waitFor.tabId ? "" : " the agent opened"}, then press Done. The agent waits until you do.</Banner>
      )}
      {q.choices.length > 0 && (
        <RadioChoices label="Choices" class="ac-choices" itemClass="ac-choice" value={choice}
          onChange={(id) => { setChoice(id); setProblem(undefined); }} items={shown.choices.map((c) => ({ value: c.id, face: c.label }))} />
      )}
      {q.allowText && <Field label={q.choices.length ? "Or write an answer" : "Your answer"} value={text} onInput={(v) => { setText(v.slice(0, QUESTION_TEXT_MAX)); setProblem(undefined); }} placeholder="Type here" onEnter={() => { if (!waits) send(); }}
        hint={looksSecret(text) ? <span style={{ color: "var(--danger-ink)" }}>This looks like a password or code. {PASSWORD_NOTE}</span> : PASSWORD_NOTE} />}
      <ErrorNote error={problem} />
      <ErrorNote error={error as any} />
      <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end" }}>
        <Button disabled={busy || cancelWaits} onClick={onCancel}>{handoff ? "Cancel" : "Cancel the question"}</Button>
        <Button kind="primary" disabled={busy || waits} onClick={send}>{handoff ? "Done" : "Send answer"}</Button>
      </div>
      {!q.allowText && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{PASSWORD_NOTE} Sign in on the page itself.</div>}
    </div>
  );
}

export const NARROW_PX = 640;
/** Under this the list and its request stand side by side with little to spare. */
const TIGHT_PX = 860;
/** The room a request's labels take: in a narrow pane 160px left the values beside them a few letters to a line. */
const KEY_WIDTH = 160;
const KeyWidth = createContext(KEY_WIDTH);
function Facts({ rows }: { rows: [ComponentChildren, ComponentChildren][] }) {
  return <KV keyWidth={useContext(KeyWidth)} rows={rows} />;
}

/** True while the element is narrower than `px`. Starts from the window width so the first paint is close. */
function useNarrow(ref: { current: HTMLElement | null }, px = NARROW_PX): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.innerWidth < px);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth > 0 && el.clientWidth < px));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return narrow;
}

/**
 * Earned leash proposals on the Requests page (TRUST-SPEC.md 6.12: "a card waits in the ledger and on the Requests page"), in
 * the main window only. Read only while the Labs switch is on: the host offers no proposal otherwise.
 */
function RequestsLeash() {
  const on = labLeash.value;
  const trust = useLoad(() => (on ? api.trust({ includeBlocks: true }) : Promise.resolve(null)), [on, rulesTick.value]);
  const [said, setSaid] = useState("");
  const now = Date.now();
  const lines = useMemo(() => (trust.data ? hostLedgerLines(trust.data.lines, now) : []), [trust.data]);
  if (!on) return null;
  return (
    <div class="ls-requests">
      <LeashStrip lines={lines} surface="requests" now={now}
        onAnswered={(text) => { setSaid(text); void trust.reload(); }} onStale={() => void trust.reload()} />
      <div role="status" class="ls-said">{said}</div>
    </div>
  );
}
