// The Updates tab as a list (LIB-07): each app with its versions, what it adds, its notes and Update (Review when it asks
// for more), and with two or more, Update all for the ones that add no access (updateAll.ts), so every permission review stays in the path.
import { useRef } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Button, Pill, textPx } from "@mini/kit";
import { activeContext } from "../../state/store";
import { updatingApps } from "../../state/updates";
import { offerFromEntry } from "../../state/updatesModel";
import { useRowMotion } from "../common/hooks";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import { AppIcon } from "../common/ui";
import { catalogKey, entryByline, type RichEntry } from "./logic";
import { contextKey } from "./savedCatalog";
import { UpdateStatus } from "./UpdateStatus";
import { updateAllNote, updateAllPlan, updateRow, versionMove } from "./installSteps";
import { updateAll, updatingAll } from "./updateAll";

export function UpdatesList(props: {
  entries: RichEntry[]; tree: ContextsTree | undefined; onUpdate: (e: RichEntry) => void; onDetails: (e: RichEntry) => void;
  onDone: () => void; batchContext: string | undefined; mayStartUpdate?: (e: RichEntry) => boolean; toast: (text: string, action?: undefined, tone?: "error") => void;
}) {
  const plan = updateAllPlan(props.entries);
  const canUpdate = (entry: RichEntry) => props.mayStartUpdate?.(entry) !== false;
  const note = updateAllNote(plan);
  // One update has one button, on its own row: Update all beside it would do the same.
  const only = props.entries.length === 1;
  const list = useRef<HTMLUListElement>(null);
  useRowMotion(list, props.entries.map(catalogKey));
  useRowStops(() => list.current, "[data-update-row]", props.entries.length > STOPS_FROM);
  const all = !!updatingAll();
  const everything = async () => {
    // Drawn for a workspace the person has left, or before its catalogue was checked: nothing starts.
    if (props.batchContext === undefined || contextKey(activeContext.peek()) !== props.batchContext) return;
    const by = new Map(plan.now.map((e) => [e.packageId, e]));
    const s = await updateAll(plan.now.flatMap((e) => offerFromEntry(e) ?? []), (o) => { const e = by.get(o.appId); return !!e && canUpdate(e); });
    if (!s) return;
    if (s.error) props.toast(s.text, undefined, "error");
    else props.toast(s.text);
    props.onDone();
  };
  return (
    <div class="lib-updates" data-testid="updates-list" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)", flexWrap: "wrap" }}>
        <span style={{ fontSize: "var(--fs-body)" }}><b style={{ fontWeight: "var(--fw-semibold)" }}>{props.entries.length} {props.entries.length === 1 ? "update" : "updates"}</b></span>
        {note && <span class="muted" data-testid="update-all-note" style={{ fontSize: textPx(12.5), flex: "1 1 240px" }}>{note}</span>}
        <span style={{ flex: note ? "none" : 1 }} />
        {plan.now.length > 0 && !only && <Button kind="primary" size="sm" onClick={() => void everything()} disabled={all || props.batchContext === undefined}>{all ? "Updating…" : "Update all"}</Button>}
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
                <Button size="sm" kind={only ? "primary" : undefined} label={`${r.review ? "Review" : "Update"} ${e.name}`} disabled={busy || all} onClick={() => props.onUpdate(e)}>{busy ? "Updating…" : r.review ? "Review" : "Update"}</Button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
