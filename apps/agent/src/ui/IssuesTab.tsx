// The Issues tab: every Issue on this device, grouped, with the person's choices, and a Clear that asks once.
import { Button, EmptyPanel, LinkButton, ago } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { IssueChange } from "../core/run-health-issues";
import type { IssueGroup, IssueView } from "../core/run-health-view";
import { BackgroundAi, SpendLine } from "./BackgroundAi";
import type { Controller, UiState } from "./controller";
import { DIAGNOSE_TITLE } from "./diagnoseWords";
import { CHANGE_HINTS, CHANGE_LABELS, CHANGES_FOR, GROUP_LABELS, issueFacts, issueTitle, issueWhere } from "./runHealth";

const GROUP_ORDER: IssueGroup[] = ["open", "snoozed", "resolved", "muted", "ignored"];
const OFF = "Run health is off. Turn it on in Settings.";

export function IssuesTab({ c, s }: { c: Controller; s: UiState }) {
  useEffect(() => { void c.loadIssues(); }, [c]);
  const h = s.health;
  const on = h?.on !== false;
  const [busy, setBusy] = useState<string | undefined>();
  const [note, setNote] = useState<Record<string, string>>({});
  const botName = (id: string) => s.convs.find((x) => x.id === id)?.title;
  const actions = c.state.actions;

  const change = async (v: IssueView, kind: IssueChange["kind"]) => {
    if (busy) return;
    setBusy(v.fp);
    const outcome = await c.changeIssue(v.fp, { kind }).catch(() => "failed" as const);
    setBusy(undefined);
    setNote((n) => ({ ...n, [v.fp]: outcome === "failed" ? "Could not save that." : "" }));
  };

  const titleOf = (v: IssueView) => issueTitle(v, actions);
  const whereOf = (v: IssueView) => { const w = issueWhere(v, botName); return w.charAt(0).toLowerCase() + w.slice(1); };
  const names = rowNames(h?.issues ?? [], titleOf, whereOf);

  const row = (v: IssueView) => {
    const title = titleOf(v);
    const name = names.get(v.fp) ?? title;
    const where = [issueWhere(v, botName), issueFacts(v).join(" · "), `last seen ${ago(v.lastSeenAt)}`];
    const latest = v.group === "open" && typeof c.openDiagnose === "function" ? v.runIds.at(-1) : undefined;
    if (v.group === "snoozed" && v.snoozedUntil) where.push(`Snoozed until ${new Date(v.snoozedUntil).toLocaleDateString()}`);
    return (
      <li key={v.fp} style={{ padding: "var(--sp-2) 0" }}>
        <b>{title}</b>
        <div class="muted">{where.join(" · ")}</div>
        {latest && <div><LinkButton label={`${DIAGNOSE_TITLE} The latest run: ${name}`} onClick={() => void c.openDiagnose(latest)}>{DIAGNOSE_TITLE}</LinkButton></div>}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
          {CHANGES_FOR[v.group].map((k) => {
            const hintId = `issue-hint-${v.fp}-${k}`;
            return (
              <span key={k}>
                <Button size="sm" kind="ghost" label={`${CHANGE_LABELS[k]}: ${name}`} describedBy={hintId} busy={busy === v.fp} onClick={() => void change(v, k)}>{CHANGE_LABELS[k]}</Button>
                <span id={hintId} class="sr-only">{CHANGE_HINTS[k]}</span>
              </span>
            );
          })}
          {note[v.fp] ? <span role="alert">{note[v.fp]}</span> : null}
        </div>
      </li>
    );
  };

  const groups: Partial<Record<IssueGroup, IssueView[]>> = {};
  for (const v of h?.issues ?? []) {
    const list = groups[v.group] ?? [];
    list.push(v);
    groups[v.group] = list;
  }
  const body = !h || (h.loading && h.issues.length === 0) ? <p class="muted">Loading…</p>
    : !on ? <p class="muted">{OFF}</p>
    : h.unread ? <IssueReadRetry c={c} />
    : h.issues.length === 0 ? <EmptyPanel size="compact" icon="check" title="No issues." body="Runs that go wrong again and again show up here." />
    : GROUP_ORDER.filter((g) => groups[g]).map((g) => {
      const id = `issues-group-${g}`;
      return (
        <section key={g}>
          <h3 class="cap" id={id} style={{ margin: 0, fontSize: "inherit" }}>{GROUP_LABELS[g]} · {groups[g]?.length}</h3>
          <ul aria-labelledby={id} style={{ listStyle: "none", margin: 0, padding: 0 }}>{groups[g]?.map(row)}</ul>
        </section>
      );
    });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      {on ? <SpendLine c={c} s={s} /> : null}
      {body}
      {on ? <BackgroundAi c={c} s={s} /> : null}
      <ClearFooter c={c} />
    </div>
  );
}

/** Recovery only reads the issue book; it never clears it or repeats an issue action. */
function IssueReadRetry({ c }: { c: Controller }) {
  const [retrying, setRetrying] = useState(false);
  const phase = useRef<"ready" | "reading" | "closed">("ready");
  useLayoutEffect(() => () => { phase.current = "closed"; }, []);
  const retry = async () => {
    if (phase.current !== "ready") return;
    phase.current = "reading";
    setRetrying(true);
    try { await c.loadIssues(); }
    finally {
      if (phase.current === "reading") { phase.current = "ready"; setRetrying(false); }
    }
  };
  return <div>
    <p class="muted" role="status">{retrying ? "Checking the issue list…" : "Could not read the issue list."}</p>
    <Button size="sm" busy={retrying} onClick={() => void retry()}>Retry issue list</Button>
  </div>;
}

/** Each row's name for its buttons: its title; with where it was seen when another row has the same title; with its place in that run of rows when even those match. */
function rowNames(views: readonly IssueView[], titleOf: (v: IssueView) => string, whereOf: (v: IssueView) => string): Map<string, string> {
  const group = (list: readonly IssueView[], keyOf: (v: IssueView) => string): Map<string, IssueView[]> => {
    const out = new Map<string, IssueView[]>();
    for (const v of list) out.set(keyOf(v), [...(out.get(keyOf(v)) ?? []), v]);
    return out;
  };
  const names = new Map<string, string>();
  for (const [title, same] of group(views, titleOf)) {
    const first = same[0];
    if (!first) continue;
    if (same.length === 1) { names.set(first.fp, title); continue; }
    for (const [where, rows] of group(same, whereOf)) {
      rows.forEach((v, i) => {
        names.set(v.fp, rows.length === 1 ? `${title}, ${where}` : `${title}, ${where} (${i + 1} of ${rows.length})`);
      });
    }
  }
  return names;
}

/** The two-step Clear: it is there whether run health is on or off, so a person who turned it off can still delete what was recorded. */
function ClearFooter({ c }: { c: Controller }) {
  const [review, setReview] = useState<symbol>();
  const activeReview = useRef<symbol>();
  useLayoutEffect(() => () => { activeReview.current = undefined; }, []);
  const [clearing, setClearing] = useState(false);
  const [clearNote, setClearNote] = useState<"cleared" | "failed" | undefined>();
  const cancel = () => { activeReview.current = undefined; setReview(undefined); };
  const clear = async () => {
    if (!review || activeReview.current !== review) return;
    cancel();
    setClearing(true);
    const ok = await c.clearHealthData().catch(() => false);
    setClearing(false);
    setClearNote(ok ? "cleared" : "failed");
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
      {review && !clearing ? (
        <>
          <span>This removes the list of issues, the health notes on your runs and what the failure alerts remember. What the agent said about a run stays with that run. It cannot be undone.</span>
          <Button size="sm" kind="danger" onClick={() => void clear()}>Clear it</Button>
          <Button size="sm" kind="ghost" onClick={cancel}>Cancel</Button>
        </>
      ) : (
        <Button size="sm" kind="ghost" busy={clearing} onClick={() => {
          if (clearing || activeReview.current) return;
          const next = Symbol();
          activeReview.current = next;
          setClearNote(undefined); setReview(next);
        }}>Clear run health data</Button>
      )}
      {clearNote === "cleared" ? <span role="status">Cleared.</span> : null}
      {clearNote === "failed" ? <span role="alert">Could not clear.</span> : null}
    </div>
  );
}
