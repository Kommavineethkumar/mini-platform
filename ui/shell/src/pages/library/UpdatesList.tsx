// The Updates tab as a list (LIB-07): each app with its versions, what it adds, its notes and Update (Review when it asks
// for more), and Update all for the ones that add no access. Update all uses the same one-click update as the update icon,
// one app at a time, and stops at the first review the host opens, so every permission review stays in the path.
import { useRef, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Button, Pill, textPx } from "@mini/kit";
import { UpdateButton } from "../../frame/UpdateButton";
import { activeContext } from "../../state/store";
import { startUpdate, updatingApps } from "../../state/updates";
import { offerFromEntry } from "../../state/updatesModel";
import { useRowMotion } from "../common/hooks";
import { AppIcon } from "../common/ui";
import { catalogKey, entryByline, type RichEntry } from "./logic";
import { contextKey } from "./savedCatalog";
import { UpdateStatus } from "./UpdateStatus";
import { updateAllNote, updateAllPlan, updateAllSummary, updateRow, versionMove } from "./installSteps";

export function UpdatesList(props: {
  entries: RichEntry[]; tree: ContextsTree | undefined; onUpdate: (e: RichEntry) => void; onDetails: (e: RichEntry) => void;
  onDone: () => void; batchContext: string | undefined; mayStartUpdate?: (e: RichEntry) => boolean; toast: (text: string, action?: undefined, tone?: "error") => void;
}) {
  const plan = updateAllPlan(props.entries);
  const canUpdate = (entry: RichEntry) => props.mayStartUpdate?.(entry) !== false;
  const note = updateAllNote(plan);
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useRowMotion(list, props.entries.map(catalogKey));
  const updatingAll = useRef(false);
  const updateAll = async () => {
    const scope = props.batchContext;
    if (updatingAll.current || scope === undefined || contextKey(activeContext.peek()) !== scope) return;
    // A return to the same workspace is a new visit, not permission to resume the old batch.
    let left = false;
    const unwatch = activeContext.subscribe(context => { if (contextKey(context) !== scope) left = true; });
    const stillHere = () => !left && contextKey(activeContext.peek()) === scope;
    updatingAll.current = true;
    setAll(true);
    const updated: string[] = [], failed: string[] = [], alreadyUpdating: string[] = [], unconfirmed: string[] = [];
    let stopped: string | undefined;
    try {
      for (const e of plan.now) {
        if (!stillHere()) return;
        const offer = offerFromEntry(e);
        if (!offer || !canUpdate(e)) continue;
        const outcome = await startUpdate(e.packageId, offer, { quiet: "all" });
        if (outcome === "review") { stopped = e.name; break; }
        if (outcome === "updated") updated.push(e.name);
        else if (outcome === "already-updating") alreadyUpdating.push(e.name);
        else if (outcome === "unconfirmed") unconfirmed.push(e.name);
        else failed.push(e.name);
      }
      if (!stillHere()) return;
      const s = updateAllSummary({ updated, failed, alreadyUpdating, unconfirmed, stoppedForReview: stopped });
      if (s.error) props.toast(s.text, undefined, "error");
      else props.toast(s.text);
      props.onDone();
    } finally {
      unwatch();
      updatingAll.current = false;
      setAll(false);
    }
  };
  return (
    <div class="lib-updates" data-testid="updates-list" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)", flexWrap: "wrap" }}>
        <span style={{ fontSize: "var(--fs-body)" }}><b style={{ fontWeight: "var(--fw-semibold)" }}>{props.entries.length} {props.entries.length === 1 ? "update" : "updates"}</b></span>
        {note && <span class="muted" data-testid="update-all-note" style={{ fontSize: textPx(12.5), flex: "1 1 240px" }}>{note}</span>}
        <span style={{ flex: note ? "none" : 1 }} />
        {plan.now.length > 0 && <Button kind="primary" size="sm" onClick={() => void updateAll()} disabled={all || props.batchContext === undefined}>{all ? "Updating…" : "Update all"}</Button>}
      </div>
      <ul ref={list} aria-label="Updates" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", borderTop: "1px solid var(--hair)" }}>
        {props.entries.map((e) => {
          const r = updateRow(e);
          const busy = updatingApps.value.has(e.packageId);
          const mayStart = () => canUpdate(e);
          return (
            <li key={catalogKey(e)} data-flip-key={catalogKey(e)} data-update-row={e.packageId} style={{ display: "flex", gap: "var(--sp-3)", alignItems: "flex-start", padding: "var(--sp-25) 0", borderBottom: "1px solid var(--hair)" }}>
              <AppIcon icon={e.icon} appId={e.packageId} name={e.name} category={e.category} size={32} />
              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
                <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "baseline", flexWrap: "wrap" }}>
                  <button type="button" class="lib-upd-name" aria-haspopup="dialog" onClick={() => props.onDetails(e)}>{r.name}</button>
                  <span class="num muted" data-testid="update-versions" style={{ fontSize: textPx(12.5) }}>{versionMove(r)}</span>
                  <span class="muted" style={{ fontSize: textPx(11.5) }}>{entryByline(e, props.tree)}</span>
                </div>
                <div style={{ display: "flex", gap: "var(--sp-15)", flexWrap: "wrap" }}>
                  {/* The first three new permissions; the rest are named in the title and listed in full in the review. */}
                  {r.added.slice(0, 3).map((a) => <Pill kind="warn" key={a}>+ {a}</Pill>)}
                  {r.added.length > 3 && <span title={r.added.slice(3).join(", ")}><Pill kind="warn">+{r.added.length - 3} more</Pill></span>}
                  {r.same && <Pill kind="ok">No new access</Pill>}
                </div>
                {r.notes && <div class="muted" data-testid="update-notes" style={{ fontSize: textPx(12.5), whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.notes}</div>}
                <UpdateStatus appId={e.packageId} name={e.name} offer={offerFromEntry(e)} mayStart={mayStart} />
              </div>
              <span style={{ display: "inline-flex", gap: "var(--sp-15)", alignItems: "center", flex: "none" }}>
                <UpdateButton appId={e.packageId} offer={offerFromEntry(e)} mayStart={mayStart} quiet="failure" />
                <Button size="sm" label={`${r.review ? "Review" : "Update"} ${e.name}`} disabled={busy || all} onClick={() => props.onUpdate(e)}>{busy ? "Updating…" : r.review ? "Review" : "Update"}</Button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
