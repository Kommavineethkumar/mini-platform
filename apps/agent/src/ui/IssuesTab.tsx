// The Issues tab: every Issue on this device, grouped, with the person's choices, and a Clear that asks once.
import { Button, ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { IssueChange } from "../core/run-health-issues";
import type { IssueGroup, IssueView } from "../core/run-health-view";
import type { Controller, UiState } from "./controller";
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

  const row = (v: IssueView) => {
    const title = issueTitle(v, actions);
    const where = [issueWhere(v, botName), issueFacts(v).join(" · "), `last seen ${ago(v.lastSeenAt)}`];
    if (v.group === "snoozed" && v.snoozedUntil) where.push(`Snoozed until ${new Date(v.snoozedUntil).toLocaleDateString()}`);
    return (
      <li key={v.fp} style={{ padding: "var(--sp-2) 0" }}>
        <b>{title}</b>
        <div class="muted">{where.join(" · ")}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
          {CHANGES_FOR[v.group].map((k) => {
            const hintId = `issue-hint-${v.fp}-${k}`;
            return (
              <span key={k}>
                <Button size="sm" kind="ghost" label={`${CHANGE_LABELS[k]}: ${title}`} describedBy={hintId} busy={busy === v.fp} onClick={() => void change(v, k)}>{CHANGE_LABELS[k]}</Button>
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
    : h.unread ? null
    : h.issues.length === 0 ? <p class="muted">No issues. Runs that go wrong again and again will show up here.</p>
    : GROUP_ORDER.filter((g) => groups[g]).map((g) => {
      const id = `issues-group-${g}`;
      return (
        <section key={g}>
          <h3 class="cap" id={id} style={{ margin: 0, fontSize: "inherit" }}>{GROUP_LABELS[g]} · {groups[g]?.length}</h3>
          <ul aria-labelledby={id} style={{ listStyle: "none", margin: 0, padding: 0 }}>{groups[g]?.map(row)}</ul>
        </section>
      );
    });

  return <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>{body}<ClearFooter c={c} /></div>;
}

/** The two-step Clear: it is there whether run health is on or off, so a person who turned it off can still delete what was recorded. */
function ClearFooter({ c }: { c: Controller }) {
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearNote, setClearNote] = useState<"cleared" | "failed" | undefined>();
  const clear = async () => {
    setConfirming(false);
    setClearing(true);
    const ok = await c.clearHealthData().catch(() => false);
    setClearing(false);
    setClearNote(ok ? "cleared" : "failed");
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
      {confirming && !clearing ? (
        <>
          <span>This removes the list of issues and the health notes on your runs. It cannot be undone.</span>
          <Button size="sm" kind="danger" onClick={() => void clear()}>Clear it</Button>
          <Button size="sm" kind="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
        </>
      ) : (
        <Button size="sm" kind="ghost" busy={clearing} onClick={() => { if (clearing) return; setClearNote(undefined); setConfirming(true); }}>Clear run health data</Button>
      )}
      {clearNote === "cleared" ? <span role="status">Cleared.</span> : null}
      {clearNote === "failed" ? <span role="alert">Could not clear.</span> : null}
    </div>
  );
}
