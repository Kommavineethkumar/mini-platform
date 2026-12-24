// The Updates tab as a list (LIB-07): each app with its versions, what it adds, its notes and Update (Review when it asks
// for more), and with two or more, Update all for the ones that add no access (updateAll.ts), so every permission review stays in the path.
import { useRef } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Button, Pill } from "@mini/kit";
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
    <div class="lib-updates" data-testid="updates-list">
      <div class="lib-upd-head">
        <b>{props.entries.length} {props.entries.length === 1 ? "update" : "updates"}</b>
        {note && <span class="lib-upd-note muted" data-testid="update-all-note">{note}</span>}
        {plan.now.length > 0 && !only && <Button kind="primary" size="sm" onClick={() => void everything()} disabled={all || props.batchContext === undefined}>{all ? "Updating…" : "Update all"}</Button>}
      </div>
      <ul ref={list} class="lib-upd-list" aria-label="Updates">
        {props.entries.map((e) => {
          const r = updateRow(e);
          const busy = updatingApps.value.has(e.packageId);
          const mayStart = () => canUpdate(e);
          return (
            <li key={catalogKey(e)} data-flip-key={catalogKey(e)} data-update-row={e.packageId} class="lib-upd-row">
              <AppIcon icon={e.icon} appId={e.packageId} name={e.name} category={e.category} size={32} />
              <div class="lib-upd-who">
                <button type="button" class="lib-upd-name" aria-haspopup="dialog" onClick={() => props.onDetails(e)}>{r.name}</button>
                <span class="num muted" data-testid="update-versions">{versionMove(r)}</span>
                <span class="muted">{entryByline(e, props.tree)}</span>
              </div>
              <div class="lib-upd-what">
                <div class="lib-upd-adds">
                  {/* The first three new permissions; the rest are named in the title and listed in full in the review. */}
                  {r.added.slice(0, 3).map((a) => <Pill kind="warn" key={a}>{`+ ${a}`}</Pill>)}
                  {r.added.length > 3 && <span title={r.added.slice(3).join(", ")}><Pill kind="warn">+{r.added.length - 3} more</Pill></span>}
                  {r.same && <Pill kind="ok">No new access</Pill>}
                </div>
                {r.notes && <div class="lib-upd-notes muted" data-testid="update-notes">{r.notes}</div>}
                <UpdateStatus appId={e.packageId} name={e.name} offer={offerFromEntry(e)} mayStart={mayStart} />
              </div>
              <span class="lib-upd-acts">
                <Button size="sm" kind={only ? "primary" : undefined} label={`${r.review ? "Review" : "Update"} ${e.name}`} disabled={busy || all} onClick={() => props.onUpdate(e)}>{busy ? "Updating…" : r.review ? "Review" : "Update"}</Button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
