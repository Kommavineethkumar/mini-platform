// Labs: X-ray in site information, every cut in one place (core/xrayAllCuts.ts). From any page, "Cuts on other sites"
// opens a list of what holds on every other page site: its cut sites, the every-site cuts let through there and
// whether its cuts are paused, then the every-site cuts this page doesn't list. Uncut all, Cut again and Uncut change
// only that entry, on the person's own press, and the line that says so has Undo for that press. Opening the list is
// never stored, nothing is fetched, and nothing reaches the Agent.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, frameHidden } from "@mini/kit";
import { ALL_CUTS_FIRST, ALL_CUTS_NOTE, ALL_CUTS_TITLE, allCutsButton, allCutsCount, allCutsDone, allCutsLead, CUT_AGAIN, cutAgainTitle, FROM_REGULAR, otherSiteDetail, UNCUT_ALL, uncutAllTitle, uncutEverywhereTitle, type AllCuts } from "../core/xrayAllCuts";

export interface AllCutsActions {
  /** Cut (or lift) sites on pages of another page site. */
  onCuts: (page: string, sites: string[], cut: boolean) => void;
  /** Let every-site cuts through on another page site (or cut them there again). */
  onLetThrough: (page: string, sites: string[], on: boolean) => void;
  /** Lift an every-site cut; returns its Undo. */
  onLift: (site: string) => () => void;
}

interface Done { line: string; undo: () => void }

const rowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" };
const nameStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" };
const listStyle = { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-05)" };
const metaStyle = { fontSize: "var(--fs-meta)" };

export function XrayAllCuts({ data, isPrivate, actions, focusOwner }: { data: AllCuts; isPrivate: boolean; actions: AllCutsActions; focusOwner?: string }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const committed = useRef({ focusOwner, done });
  const before = panel.current;
  const disclosure = before?.firstElementChild;
  const doc = before?.ownerDocument;
  const active = doc?.activeElement;
  const list = active?.closest(".xray-allcuts-sites");
  // A passive projection can remove the focused button without removing its row or closing this panel.
  const retired = open && focusOwner === committed.current.focusOwner && done === committed.current.done &&
    active?.matches("button") && list && before?.contains(list) ? active : undefined;
  useLayoutEffect(() => {
    committed.current = { focusOwner, done };
    if (!retired || retired.isConnected || panel.current !== before || !before?.isConnected ||
        !(disclosure instanceof HTMLButtonElement) || disclosure.disabled || before.firstElementChild !== disclosure ||
        disclosure.getAttribute("aria-expanded") !== "true" || disclosure.closest('[hidden], [inert], [aria-hidden="true"]') ||
        !doc?.hasFocus() || frameHidden(doc) || doc.activeElement !== doc.body) return;
    disclosure.focus({ preventScroll: true });
  });
  if (!allCutsCount(data) && !done) return null;
  const sites = all ? data.sites : data.sites.slice(0, ALL_CUTS_FIRST);
  const uncut = (page: string, list: string[]) => {
    actions.onCuts(page, list, false);
    setDone({ line: allCutsDone("uncut", page, list.length), undo: () => actions.onCuts(page, list, true) });
  };
  const cutAgain = (page: string, list: string[]) => {
    actions.onLetThrough(page, list, false);
    setDone({ line: allCutsDone("cutAgain", page, list.length), undo: () => actions.onLetThrough(page, list, true) });
  };
  const lift = (site: string) => {
    const undo = actions.onLift(site);
    setDone({ line: allCutsDone("everywhere", site, 1), undo });
  };
  return (
    <div class="xray-allcuts" ref={panel} style={{ paddingTop: "var(--sp-1)" }}>
      {allCutsCount(data) > 0 && <Button size="sm" kind="ghost" expanded={open} title={ALL_CUTS_TITLE} onClick={() => setOpen(!open)}>{allCutsButton(data)}</Button>}
      {done && (
        <div class="xray-allcuts-done" style={{ ...rowStyle, paddingTop: "var(--sp-05)" }}>
          <span>{done.line}</span>
          <Button size="sm" kind="ghost" title="Put back what that press changed" onClick={() => { done.undo(); setDone(null); }}>Undo</Button>
        </div>
      )}
      {open && allCutsCount(data) > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)", paddingTop: "var(--sp-05)" }}>
          <div class="muted" style={metaStyle}>{allCutsLead(data, isPrivate)}</div>
          {sites.length > 0 && (
            <ul aria-label="Cuts on other sites" class="xray-allcuts-sites" style={listStyle}>
              {sites.map((r) => (
                <li key={r.page} style={rowStyle}>
                  <span style={nameStyle}>{r.page} <span class="muted">· {otherSiteDetail(r)}</span></span>
                  <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
                    {r.cut.length > 0 && <Button size="sm" kind="ghost" title={uncutAllTitle(r.page, r.cut)} onClick={() => uncut(r.page, r.cut)}>{UNCUT_ALL}</Button>}
                    {r.letThrough.length > 0 && <Button size="sm" kind="ghost" title={cutAgainTitle(r.page, r.letThrough)} onClick={() => cutAgain(r.page, r.letThrough)}>{CUT_AGAIN}</Button>}
                    {(r.cutOutside.length > 0 || r.letThroughOutside.length > 0) && <span class="muted" style={metaStyle}>{FROM_REGULAR}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data.sites.length > ALL_CUTS_FIRST && <Button size="sm" kind="ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${data.sites.length}`}</Button>}
          {data.everywhere.length > 0 && (
            <>
              <div class="muted" style={{ ...metaStyle, paddingTop: "var(--sp-05)" }}>Also cut on every site</div>
              <ul aria-label="Also cut on every site" class="xray-allcuts-everywhere" style={listStyle}>
                {data.everywhere.map((e) => (
                  <li key={e.site} style={rowStyle}>
                    <span style={nameStyle}>{e.site}</span>
                    {e.outside
                      ? <span class="muted" style={metaStyle}>{FROM_REGULAR}</span>
                      : <Button size="sm" kind="ghost" title={uncutEverywhereTitle(e.site)} onClick={() => lift(e.site)}>Uncut</Button>}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div class="muted" style={metaStyle}>{ALL_CUTS_NOTE}</div>
        </div>
      )}
    </div>
  );
}
