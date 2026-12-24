// Clear browsing data and Forget this site (PAR10). Both call the host's `data.clear` (CONTRACT § 3.1.1) through wv.clearData,
// and only when the person presses the button that says so: nothing here clears on its own, on open or for an agent.
//
// * ClearDataPanel (History page, "Clear browsing data"): which time (Last hour, Today, Everything), which sites (all, or one
//   site typed in) and what (cookies and sign-ins, cached files, site data), in the personal profile, in the engine Mini
//   browses with. The answer is one plain line: what was cleared, or why nothing was (core/clearData.ts `clearProblem`).
// * ForgetSite (Site information, "Forget this site"): this tab's site, in this tab's profile and engine: its cookies and site
//   data, and the permission answers Mini kept for it. A confirm names the site first. History stays.
import { useId, useState } from "preact/hooks";
import { Button, Checkbox, Field, Radio } from "@mini/kit";
import { HISTORY_RANGES, type HistoryRange } from "../core/history";
import { DATA_KINDS, KIND_LABELS, clearArgs, clearStart, clearDone, clearProblem, siteOrigins, type DataKind } from "../core/clearData";
import { identityOf, storeOf } from "../core/identity";
import { hostOf } from "../core/url";
import { forgetSiteAnswers } from "../live";
import { forgetProjectTabs } from "../projectTabs";
import { KV } from "../core/types";
import { mini } from "../mini";
import { shortName, usable } from "../engines/model";
import { currentEngine, engineById, engines } from "../engines/registry";
import { wv } from "../webview";
import { clearSummary } from "./clearSummary";

type Outcome = { ok: boolean; text: string };

export function ClearDataPanel({ onClose }: { onClose(): void }) {
  const [start] = useState(() => clearStart(currentEngine.value));
  const [range, setRange] = useState<HistoryRange>(start.range);
  const [scope, setScope] = useState<"all" | "site">("all");
  const [site, setSite] = useState("");
  const [kinds, setKinds] = useState<DataKind[]>(start.kinds);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  // Only one engine is cleared. It is named where there is another one that keeps its own data, and nowhere else.
  const engine = engineById(currentEngine.value ?? "system");
  const only = engine && engines.value.filter(usable).length > 1 ? (engine.builtIn ? "the built-in engine" : shortName(engine)) : undefined;
  const name = useId();
  const summaryId = useId();
  const origins = scope === "site" ? siteOrigins(site) : undefined;
  const siteBad = scope === "site" && !!site.trim() && !origins;
  const ready = !busy && kinds.length > 0 && (scope === "all" || !!origins);
  const toggle = (k: DataKind, on: boolean) => setKinds((list) => (on ? DATA_KINDS.filter((x) => x === k || list.includes(x)) : list.filter((x) => x !== k)));
  const clear = async () => {
    if (!ready) return;
    setBusy(true);
    setOutcome(undefined);
    try {
      const args = clearArgs({ store: "personal", kinds, range, origins: origins ?? undefined });
      await wv.clearData(args);
      if (kinds.includes("storage")) {
        await forgetCompared(args.origins, args.since);
        await forgetClosedPages(undefined, args.origins, args.since);
        await forgetMoments(args.origins, args.since);
      }
      setOutcome({ ok: true, text: clearDone(kinds, range, origins ? hostOf(origins[0]) : undefined) });
    } catch (e) {
      setOutcome({ ok: false, text: clearProblem(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Clear browsing data" class="clear-data">
      <h2 class="clear-data-title">Clear browsing data</h2>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{`Removes what sites stored on this device for your personal tabs${only ? ` in ${only}` : ""}. Your history stays: to delete it, use Clear history.`}</div>
      {/* The group names are plain lines, not legends: in a column like this one WebKit counts a legend's height twice, which left an
          empty band under the buttons. */}
      <fieldset aria-labelledby={`${name}-time`} style={{ border: 0, margin: 0, padding: 0, display: "flex", gap: "var(--sp-1) var(--sp-25)", flexWrap: "wrap" }}>
        <span id={`${name}-time`} class="clear-data-group">Time</span>
        {HISTORY_RANGES.map((r) => <Radio key={r.value} name={`${name}-range`} checked={range === r.value} disabled={busy} onChange={() => setRange(r.value)} label={r.label} />)}
      </fieldset>
      <fieldset aria-labelledby={`${name}-sites`} style={{ border: 0, margin: 0, padding: 0, display: "flex", gap: "var(--sp-1) var(--sp-25)", flexWrap: "wrap" }}>
        <span id={`${name}-sites`} class="clear-data-group">Sites</span>
        <Radio name={`${name}-scope`} checked={scope === "all"} disabled={busy} onChange={() => setScope("all")} label="All sites" />
        <Radio name={`${name}-scope`} checked={scope === "site"} disabled={busy} onChange={() => setScope("site")} label="One site" />
        {scope === "site" && <div style={{ flex: "1 1 100%" }}><Field ariaLabel="Site to clear" value={site} placeholder="example.com" disabled={busy} onInput={setSite} onEnter={() => void clear()}
          invalid={siteBad} error={siteBad ? "Type a site such as example.com." : undefined} /></div>}
      </fieldset>
      <fieldset aria-labelledby={`${name}-what`} style={{ border: 0, margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
        <span id={`${name}-what`} class="clear-data-group">What to clear</span>
        {DATA_KINDS.map((k) => <Checkbox key={k} checked={kinds.includes(k)} disabled={busy} onChange={(on) => toggle(k, on)} label={KIND_LABELS[k]} />)}
      </fieldset>
      {!outcome?.ok && <div id={summaryId} class="muted" data-testid="clear-summary" style={{ fontSize: "var(--fs-sm)" }}>
        {clearSummary(kinds, range, scope === "all" ? undefined : origins ? hostOf(origins[0]) : null)}
      </div>}
      <div style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }}>
        <Button size="sm" kind="danger" disabled={!ready} busy={busy} describedBy={outcome?.ok ? undefined : summaryId} onClick={() => void clear()}>Clear</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={onClose}>{outcome?.ok ? "Done" : "Cancel"}</Button>
      </div>
      <div role="status" aria-live="polite" style={{ fontSize: "var(--fs-sm)" }}>{busy ? "Clearing…" : outcome?.ok ? outcome.text : ""}</div>
      {outcome && !outcome.ok && <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>{outcome.text}</div>}
    </section>
  );
}

type SiteTab = { id: string; url: string; private: boolean; agent: boolean; profile?: string };

/**
 * What Mini itself kept from pages set side by side (Compare pages, Labs) goes with their site data: the pages from the sites named,
 * or every comparison of that time. Its code loads only when there is something to forget.
 */
async function forgetCompared(origins?: readonly string[], since?: number): Promise<void> {
  try {
    if (!(await mini.kv.get(KV.comparePages))) return;
    await (await import("../comparePages")).forgetCompared({ ...(origins ? { origins } : {}), ...(since !== undefined ? { since } : {}) });
  } catch { /* nothing kept, or out of reach: each comparison can still be deleted where it is shown */ }
}

/** So do the closed pages kept for the person's projects (projectTabs.ts), in the profile that was cleared. */
const forgetClosedPages = (profile: string | undefined, origins?: readonly string[], since = 0): Promise<void> =>
  forgetProjectTabs((r) => (r.profile ?? "") === (profile ?? "") && r.closedAt >= since && (!origins || origins.includes(new URL(r.url).origin)));

/** The moments of a video the person kept (Labs) go the same way: those of the sites named, or of pages used in that time. */
async function forgetMoments(origins?: readonly string[], since?: number): Promise<void> {
  try {
    if (!(await mini.kv.get(KV.moments))) return;
    await (await import("../moments")).forgetMoments({ ...(origins ? { origins } : {}), ...(since !== undefined ? { since } : {}) });
  } catch { /* nothing kept, or out of reach: each moment can still be removed where it is shown */ }
}

/**
 * Forget one site in one tab's profile: its cookies and site data in the tab's engine, then the permission answers kept for it.
 * When the engine refuses, nothing is forgotten (the answers stay too) and the refusal is returned in words.
 */
export async function forgetSite(tab: SiteTab, engine?: string): Promise<Outcome> {
  const origins = siteOrigins(tab.url);
  if (!origins || tab.agent) return { ok: false, text: "Only a web site you opened yourself can be forgotten here." };
  try {
    await wv.clearData(clearArgs({ store: storeOf(identityOf(tab)), kinds: ["cookies", "storage"], range: "all", origins, engine }));
  } catch (e) {
    return { ok: false, text: clearProblem(e) };
  }
  forgetSiteAnswers(new URL(tab.url).origin, tab.profile);
  await forgetCompared(origins);
  await forgetClosedPages(tab.profile, origins);
  await forgetMoments(origins);
  return { ok: true, text: `Forgot ${hostOf(tab.url)}. You are signed out of it here.` };
}

/**
 * Site information's "Forget this site": a button, then a confirm that names the site, then one line of what happened. `engine`
 * is the engine the tab's page runs in (absent: the host's default).
 */
export function ForgetSite({ tab, engine }: { tab: SiteTab; engine?: string }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const note = useId();
  if (tab.agent || tab.private || !siteOrigins(tab.url)) return null;
  const host = hostOf(tab.url);
  const forget = async () => {
    setBusy(true);
    try { setOutcome(await forgetSite(tab, engine)); }
    finally { setBusy(false); setAsking(false); }
  };
  return (
    <div class="forget-site" style={{ borderTop: "1px solid var(--hair)", padding: "var(--sp-2) var(--sp-2) var(--sp-15)", display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
      {asking
        ? <>
            <div id={note} style={{ fontSize: "var(--fs-sm)" }}>Forget {host}? Mini signs you out of it, deletes what it stored on this device in this profile, and asks again for its permissions. History stays.</div>
            <div style={{ display: "flex", gap: "var(--sp-15)" }}>
              <Button size="sm" kind="danger" disabled={busy} busy={busy} onClick={() => void forget()}>Forget</Button>
              <Button size="sm" kind="ghost" describedBy={note} disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
            </div>
          </>
        : <Button size="sm" kind="ghost" class="forget-site-ask" label={`Forget this site: ${host}`} onClick={() => { setOutcome(undefined); setAsking(true); }}>Forget this site</Button>}
      {outcome && <div role={outcome.ok ? "status" : "alert"} style={{ fontSize: "var(--fs-sm)", color: outcome.ok ? undefined : "var(--danger-ink)" }}>{outcome.text}</div>}
    </div>
  );
}
