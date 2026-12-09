// The Trust ledger (TRUST-SPEC.md 6.11): every lasting yes as one sentence, where it applies, who set it and when it ends.
// Strike is one press with no confirm (it only tightens) and a Restore for 30 days. Org lines come first and are locked.
// Lines come from the host's read model (GET /api/v1/trust); an older host without it gets lines built from its rules.
// "Add a line" (spec 6.8) is offered here and nowhere else, and only by a host that makes lines (TRUST-HOST.md Part 2).
// A harness line (an agent's "Allow for this conversation", TRUST-HOST.md Part 3) is struck by ending the agent, after this turn
// or now, and never comes back. Pi asks nothing, and a static row says so.
// Each row has a menu (spec 6.11): Renew for a line that ends soon or ended while struck (the same line made again, its sentence
// typed back), Disconnect for a line that names an external agent, and Details. Export saves the lines on screen as JSON or CSV
// (spec 6.10). Yeses made before yeses had an end get a banner and "Give them 30 days" (spec step 13).
// A step the Agent ran under a line links here ("the mark left after a permission", spec 5.9): `focusLine` names the line, whose
// row is shown, opened and focused once.
// Earned leash (spec 6.12, step 9c): proposals sit above the list as a "1 proposal" strip; a row the leash touched shows its
// beads, its level, its end and its because sentence; a rewind that shortens a line changes its row and is announced. A line
// the leash widened renews only through a new proposal, so its Renew moves to that card.
import "./trustLedger.css";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionKind, Risk, Rule, TrustLineDraft, TrustRevokeBody } from "@mini/types";
import { Button, Empty, ErrorNote, Field, Icon, MenuItem, Popover, Segmented, Select, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { rulesTick } from "../../state";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { humanError } from "../common/errors";
import { ConfirmDialog, Loading } from "../common/ui";
import { downloadText } from "../onboarding/Recovery";
import {
  EXACT_KINDS, GONE_LINE, HARNESS_ENDS, LEGACY_KEEP_DAYS, LINE_KIND_OPTIONS, PI_ROW, STRUCK_DAYS, STRUCK_KEY, detailRows, disconnectTarget, emptyLineForm, endLabel, endText, endTone,
  expiredWhileStruck, exportCsv, exportJson, exportName, groupCount, groupLines, hasLiveTwin, hostLedgerLines, isConnectionLine, isHarnessLine, isLegacyLine, canKeepLegacy, keepBody, keptMessage, ledgerLines, ledgerRowId,
  leashCardId, leashDrops, leashRow, lineDraft, lineEnd, lineEnds, lineProblems, lineRefusal, lineRisk, mismatchSentence, parseStruck, proposalFor, renewDays, renewForm, renewRuleBody, renewWay, restoreBody,
  restoreRefusal, sameLine, showsNoEnd, struckMessage, summary, typedBack, viewLines, wasShortened,
  type LedgerSort, type LedgerView, type LineForm, type Struck,
} from "./trustLogic";
import { KIND_TITLE, RISK_WORD, kindOf, type TrustLine } from "../../state/trustModel";
import { RowMenu, SettingGroup } from "./SettingsUi";
import { LeashBeads } from "../../frame/LeashProposal";
import { LeashStrip } from "./LeashStrip";

const kvGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const kvSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage full or off: the strike still happened */ } };

const SOURCE_WORD: Record<TrustLine["source"], string> = { you: "You", task: "Task", harness: "Agent", guest: "Guest", org: "Organisation", app: "App" };

export function TrustLedger({ rules, orgNameOf, reload, toast, focusLine }: {
  rules: Rule[]; orgNameOf: (id: string) => string | undefined; reload: () => void; toast: (t: string) => void;
  /** A line to show, from a link (a step's "Allowed by your yes" mark): its row is opened and focused once the lines load. */
  focusLine?: string;
}) {
  const [struck, setStruck] = useState<Struck[]>(() => parseStruck(kvGet(STRUCK_KEY), Date.now()));
  const [view, setView] = useState<LedgerView>("yes");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<LedgerSort>("expiry");
  const [said, setSaid] = useState("");
  const [adding, setAdding] = useState(false);
  const [noLines, setNoLines] = useState(false);
  // The harness line whose two ways to end are showing (TRUST-HOST.md Part 3).
  const [ending, setEnding] = useState<string | undefined>();
  // The line being renewed in the ledger's sheet, the scoped line whose renewal waits for one confirm, the agent Disconnect asks
  // about, and the rows whose details are open.
  const [renewing, setRenewing] = useState<TrustLine | undefined>();
  const [confirmRenew, setConfirmRenew] = useState<string | undefined>();
  const [disconnecting, setDisconnecting] = useState<{ id: string; name: string } | undefined>();
  const [details, setDetails] = useState<ReadonlySet<string>>(() => new Set());
  const addRef = useRef<HTMLButtonElement | null>(null);
  const act = useAction();
  // The host's read model; `null` from an older host (404), which keeps the rules-derived ledger below.
  const trust = useLoad(() => api.trust({ includeBlocks: true }), []);
  useWatch(() => rulesTick.value, () => { void trust.reload(); });
  const fromHost = !!trust.data;
  // Only a host with the read model can make lines; one without the lines endpoint (404) never shows the button.
  const lines = useLoad(() => (fromHost ? api.trustLinesSupported() : Promise.resolve(false)), [fromHost]);
  const canAdd = fromHost && lines.data === true && !noLines;
  const closeAdd = () => { setAdding(false); setTimeout(() => addRef.current?.focus(), 0); };
  const now = Date.now();
  const all = useMemo(() => (trust.data ? hostLedgerLines(trust.data.lines, now, orgNameOf) : ledgerLines(rules, struck, now, orgNameOf)), [trust.data, rules, struck]);
  const shown = viewLines(all, view, query, sort, now);
  // A rewind (or an end) that shortens a line changes its row at once (`trust.changed` reads the lines again) and says so.
  const seen = useRef<TrustLine[] | undefined>(undefined);
  useEffect(() => {
    if (!trust.data) return;
    const drops = seen.current ? leashDrops(seen.current, all) : [];
    seen.current = all;
    if (drops.length) setSaid(drops.join(" "));
  }, [all]);
  const groups = groupLines(shown);
  // The line a link named: shown in its view with its details open, scrolled to and focused, once per link.
  const [lit, setLit] = useState<string | undefined>();
  const focused = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focusLine || focused.current === focusLine || trust.loading) return;
    focused.current = focusLine;
    const l = all.find((x) => x.id === focusLine);
    if (!l) { setSaid(GONE_LINE); return; }
    setView(l.decision === "allow" ? "yes" : "blocks");
    setQuery("");
    setDetails((d) => new Set(d).add(l.id));
    setLit(l.id);
    setSaid(`This is the yes that allowed it: ${l.sentence}.`);
    setTimeout(() => {
      const el = document.getElementById(ledgerRowId(l.id));
      el?.scrollIntoView?.({ block: "center" });
      el?.focus();
    }, 0);
  }, [focusLine, trust.loading, all]);
  const keep = (next: Struck[]) => { setStruck(next); kvSet(STRUCK_KEY, JSON.stringify(next)); };

  const strike = async (l: TrustLine, when?: TrustRevokeBody["when"]) => {
    if (l.locked) return;
    if (l.fromHost) {
      const ok = await act.run(() => (when ? api.revokeTrust(l.id, { when }) : api.revokeTrust(l.id)));
      if (ok === undefined) return;
      setEnding(undefined);
      setSaid(struckMessage(l, when));
      void trust.reload();
      reload();
      return;
    }
    const rule = rules.find((r) => r.id === l.ref.id);
    if (!rule || l.locked) return;
    const ok = await act.run(() => api.deleteRule(rule.id));
    if (ok === undefined) return;
    keep([{ rule, struckAt: Date.now() }, ...struck.filter((s) => s.rule.id !== rule.id)]);
    setSaid(struckMessage(l));
    reload();
  };
  const restore = async (l: TrustLine) => {
    if (l.fromHost) {
      const ok = await act.run(async () => {
        try { return await api.restoreTrust(l.id); } catch (e) { const plain = restoreRefusal(e); throw plain ? new Error(plain) : e; }
      });
      if (ok === undefined) { void trust.reload(); return; }
      setSaid(`Restored: ${l.sentence}.`);
      toast("Restored");
      void trust.reload();
      reload();
      return;
    }
    const s = struck.find((x) => x.rule.id === l.ref.id);
    if (!s) return;
    const ok = await act.run(() => api.createRule(restoreBody(s.rule)));
    if (ok === undefined) return;
    keep(struck.filter((x) => x !== s));
    setSaid(`Restored: ${l.sentence}.`);
    toast("Restored");
    reload();
  };

  const refreshed = () => { void trust.reload(); reload(); };
  // How a line can be renewed here: a renewal in the sheet needs a host that makes lines; a renewed struck line needs none.
  const wayOf = (l: TrustLine) => {
    const way = renewWay(l, now);
    if (!way || (way === "ledger" && !canAdd) || (l.status === "revoked" && hasLiveTwin(l, all))) return undefined;
    return way;
  };
  const startRenew = (l: TrustLine) => {
    const way = wayOf(l);
    if (way === "ledger") { setAdding(false); setRenewing(l); }
    else if (way === "rule") setConfirmRenew(l.id);
  };
  // A line made again in the sheet: the old one, if it still runs and the person kept it the same, gives way to it.
  const renewed = async (l: TrustLine, sentence: string, draft: TrustLineDraft) => {
    setRenewing(undefined);
    if (l.status !== "revoked" && sameLine(l, draft)) await act.run(() => api.deleteRule(l.ref.id));
    setSaid(`Renewed: ${sentence}.`);
    toast("Renewed");
    refreshed();
  };
  // A line kept to one workspace or project, made again through the rules API with the same scope.
  const renewScoped = async (l: TrustLine) => {
    const days = renewDays(l);
    const ok = await act.run(async () => {
      await api.createRule(renewRuleBody(l, rules.find((r) => r.id === l.ref.id), days, Date.now()));
      if (l.status !== "revoked") await api.deleteRule(l.ref.id);
    });
    if (ok === undefined) return;
    setConfirmRenew(undefined);
    setSaid(`Renewed: ${l.sentence}, for ${days} days.`);
    toast("Renewed");
    refreshed();
  };
  // Legacy yeses given 30 days, one by one (the host has no bulk call and can't add an end in place): a new rule, then the old one goes.
  const keepLegacy = async (targets: TrustLine[]) => {
    const at = Date.now();
    let done = 0;
    await act.run(async () => {
      for (const l of targets) {
        await api.createRule(keepBody(l, rules.find((r) => r.id === l.ref.id), at));
        await api.deleteRule(l.ref.id);
        done++;
      }
    });
    if (done) { setSaid(keptMessage(done, targets.length, at)); toast(`Kept for ${LEGACY_KEEP_DAYS} days`); }
    refreshed();
  };
  const disconnect = async (target: { id: string; name: string }) => {
    const ok = await act.run(() => api.revokeAgent(target.id));
    if (ok === undefined) return;
    setDisconnecting(undefined);
    setSaid(`Disconnected ${target.name}. It has to ask before it connects again.`);
    toast(`${target.name} was disconnected`);
    refreshed();
  };
  const exportShown = (ext: "json" | "csv") => {
    const at = Date.now();
    downloadText(exportName(at, ext), ext === "json" ? exportJson(shown, at) : exportCsv(shown), ext === "json" ? "application/json" : "text/csv");
    setSaid(`Exported ${shown.length} ${shown.length === 1 ? "line" : "lines"}. Inputs and previews are never in the file.`);
  };
  const toggleDetails = (id: string) => setDetails((d) => { const n = new Set(d); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Renew on a line the leash took back to asking is the proposal card (spec 6.12): focus moves to it in the strip.
  const focusCard = (id: string) => {
    const el = document.getElementById(leashCardId(id));
    el?.scrollIntoView?.({ block: "nearest" });
    el?.focus();
  };
  const menuFor = (l: TrustLine) => {
    const items: { text: string; icon?: string; danger?: boolean; run: () => void }[] = [];
    if (wasShortened(l, now) && proposalFor(l, now)) items.push({ text: "Renew", icon: "refresh", run: () => focusCard(l.id) });
    // A struck line that ended shows Renew as its button, so the menu doesn't offer it twice.
    if (wayOf(l) && !expiredWhileStruck(l, now)) items.push({ text: "Renew", icon: "refresh", run: () => startRenew(l) });
    const target = disconnectTarget(l);
    // A guest's connection line has Disconnect as its own button, so the menu doesn't offer it twice.
    if (target && !isConnectionLine(l)) items.push({ text: `Disconnect ${target.name}`, icon: "logout", danger: true, run: () => setDisconnecting(target) });
    items.push({ text: details.has(l.id) ? "Hide details" : "Details", icon: "info", run: () => toggleDetails(l.id) });
    return items;
  };

  const yeses = all.filter((l) => l.decision === "allow");
  // Legacy yeses the shell can give 30 days without changing what they cover (one with limits keeps only its Strike).
  const ruleOf = (l: TrustLine) => rules.find((r) => r.id === l.ref.id);
  const legacy = fromHost ? all.filter((l) => canKeepLegacy(l, ruleOf(l))) : [];
  // Spec 6.11 "Expiring": a banner when a yes that can be renewed here ends within 3 days.
  const expiringSoon = yeses.filter((l) => l.status === "expiring" && !!wayOf(l)).length;
  return (
    <SettingGroup id="trust" title="Trust" sub="Every lasting yes, where it applies and when it ends. Strike one and the agent asks again next time.">
      <div class="tl-bar">
        <Segmented label="Show" value={view} onChange={setView} items={[{ value: "yes", label: "Yeses" }, { value: "blocks", label: "Blocks" }]} />
        <Field ariaLabel="Search the ledger" value={query} onInput={setQuery} placeholder="Search" icon="search" />
        <Select ariaLabel="Sort" value={sort} onChange={setSort} options={[{ value: "expiry", label: "Ends soonest" }, { value: "newest", label: "Newest" }]} />
        {canAdd && (
          <span ref={(el) => { addRef.current = el?.querySelector("button") ?? null; }}>
            <Button size="sm" icon="plus" expanded={adding} disabled={adding} onClick={() => { setRenewing(undefined); setAdding(true); }}>Add a line</Button>
          </span>
        )}
        <ExportMenu disabled={shown.length === 0} onPick={exportShown} />
      </div>
      {renewing && canAdd && (
        <AddLine key={renewing.id} initial={renewForm(renewing)} title="Renew this line"
          sub="The same line, made again for its usual length. Check it, then type the sentence back."
          onCancel={() => setRenewing(undefined)}
          onMissing={() => { setNoLines(true); setRenewing(undefined); setSaid("This version of Mini can't make lines here yet."); }}
          onMade={(sentence, draft) => void renewed(renewing, sentence, draft)} />
      )}
      {adding && canAdd && (
        <AddLine onCancel={closeAdd}
          onMissing={() => { setNoLines(true); setAdding(false); setSaid("This version of Mini can't make lines here yet."); }}
          onMade={(sentence) => { closeAdd(); setSaid(`Made: ${sentence}.`); toast("Line made"); void trust.reload(); reload(); }} />
      )}
      <div class="tl-summary muted">{view === "yes" ? summary(all, now) : `${shown.length} ${shown.length === 1 ? "block" : "blocks"}. Edit them in Rules below.`}</div>
      {view === "yes" && yeses.some(showsNoEnd) && (
        <div class="tl-banner" role="note">
          <span>{!fromHost
            ? "Some yeses show no end date. They were made before yeses had an end, or Mini can't read the end yet. Still right? Strike any you don't need."
            : legacy.length
              ? `Some yeses were made before yeses had an end date. Still right? Give them ${LEGACY_KEEP_DAYS} days, or strike any you don't need. Nothing changes until you do.`
              : "Some yeses were made before yeses had an end date. Still right? Strike any you don't need."}</span>
          {legacy.length > 0 && <Button size="sm" disabled={act.busy} onClick={() => void keepLegacy(legacy)}>Give them {LEGACY_KEEP_DAYS} days</Button>}
        </div>
      )}
      {view === "yes" && expiringSoon > 0 && (
        <div class="tl-banner" role="note"><span>{expiringSoon === 1 ? "1 yes ends" : `${expiringSoon} yeses end`} within 3 days. Renew any you still need from its menu. Nothing renews on its own.</span></div>
      )}
      {fromHost && (
        <LeashStrip lines={all} surface="ledger" now={now}
          onAnswered={(text) => { setSaid(text); refreshed(); }} onStale={() => void trust.reload()} />
      )}
      {trust.loading && trust.data === undefined && !trust.error ? <Loading rows={2} /> : shown.length === 0 ? (
        view === "yes" && !query
          ? <Empty icon="shield" title="No lasting yeses" sub="Everything that can change something outside Mini asks first." />
          : <div class="muted" style={{ padding: "var(--sp-3) 0" }}>{query ? "Nothing matches." : "No blocks."}</div>
      ) : (
        <div class="tl-groups">
          {groups.map((g) => (
            <section key={g.who} aria-label={g.who}>
              <h4 class="tl-who">{g.who} <span class="muted">{groupCount(g.lines)}</span></h4>
              <ul class="tl-list">
                {g.lines.map((l) => { const lr = leashRow(l, now); return (
                  <li key={l.id} id={ledgerRowId(l.id)} tabIndex={lit === l.id ? -1 : undefined}
                    class={`tl-row ${l.status}${l.locked ? " locked" : ""}${wasShortened(l, now) ? " shortened" : ""}${lit === l.id ? " lit" : ""}`}>
                    <div class="tl-main">
                      <div class="tl-sentence">{l.sentence}</div>
                      {lr && (
                        <div class="tl-leash">
                          <LeashBeads level={lr.level} />
                          <span>{lr.label}</span>
                          {lr.ends && <span class="tl-leash-ends">{lr.ends}</span>}
                        </div>
                      )}
                      {lr?.because && <div class="tl-because">{lr.because}</div>}
                      <div class="tl-chips">
                        <span class="tl-chip">{SOURCE_WORD[l.source]}</span>
                        {isHarnessLine(l) && <span class="tl-chip">{l.scope?.label || "This conversation"}</span>}
                        {l.session && <span class="tl-chip" title={l.session.id}>{l.scope?.label || "This MCP session"}</span>}
                        {l.via === "mcp" && <span class="tl-chip">via MCP</span>}
                        <span class="tl-chip">{l.whereLabel}</span>
                        <span class="tl-chip">Given {new Date(l.givenAt).toLocaleDateString([], { day: "numeric", month: "short" })}</span>
                        <span class={`tl-chip end ${endTone(l)}`}>{endText(l, now)}</span>
                      </div>
                      {details.has(l.id) && (
                        <dl class="tl-details" aria-label={`Details: ${l.sentence}`}>
                          {detailRows(l, now).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                        </dl>
                      )}
                    </div>
                    <div class="tl-act">
                      {l.locked ? <span class="tl-lock" title={`Set by ${l.locked.orgName}`}><Icon name="lock" size={13} /> Set by {l.locked.orgName}</span>
                        : isHarnessLine(l) && l.fromHost ? (
                          l.status === "revoked" ? <span class="muted tl-gone">It will ask again.</span>
                            : ending === l.id ? <EndChoices busy={act.busy} onPick={(when) => void strike(l, when)} onCancel={() => setEnding(undefined)} />
                            : l.decision === "allow" ? <Button size="sm" disabled={act.busy} onClick={() => setEnding(l.id)}>Strike</Button>
                            : null)
                        // A guest's connection (TRUST-HOST.md Part 5): its strike is Disconnect, asked once, and it can't be restored.
                        : isConnectionLine(l) && l.fromHost ? (
                          l.status === "revoked" ? <span class="muted tl-gone">It will ask to connect again.</span>
                            : disconnectTarget(l) ? <Button size="sm" disabled={act.busy} onClick={() => setDisconnecting(disconnectTarget(l))}>Disconnect</Button>
                            : null)
                        : l.revocable !== "now" ? null
                        : confirmRenew === l.id ? (
                          <span class="tl-renew">
                            <Button size="sm" kind="primary" disabled={act.busy} onClick={() => void renewScoped(l)}>Renew for {renewDays(l)} days</Button>
                            <Button size="sm" kind="ghost" disabled={act.busy} onClick={() => setConfirmRenew(undefined)}>Cancel</Button>
                          </span>
                        )
                        : l.status === "revoked" && expiredWhileStruck(l, now)
                          ? (wayOf(l) ? <Button size="sm" disabled={act.busy} onClick={() => startRenew(l)}>Renew</Button> : <span class="muted tl-gone">It will ask again.</span>)
                        : l.status === "revoked" ? <Button size="sm" disabled={act.busy} onClick={() => void restore(l)}>Restore</Button>
                        : l.decision === "allow" && l.status !== "expired" ? <>
                          {canKeepLegacy(l, ruleOf(l)) && <Button size="sm" disabled={act.busy} onClick={() => void keepLegacy([l])}>Keep {LEGACY_KEEP_DAYS} days</Button>}
                          <Button size="sm" disabled={act.busy} onClick={() => void strike(l)}>Strike</Button>
                        </>
                        : null}
                      {!l.locked && <RowMenu label={`More for: ${l.sentence}`} items={menuFor(l)} />}
                    </div>
                  </li>
                ); })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {view === "yes" && fromHost && !query && (
        <section class="tl-static" aria-label="Pi">
          <h4 class="tl-who">Pi</h4>
          <ul class="tl-list"><li class="tl-row static"><div class="tl-main"><div class="tl-sentence">{PI_ROW}</div></div></li></ul>
        </section>
      )}
      <div role="status" class="tl-said" style={{ fontSize: textPx(12.5) }}>{said}</div>
      <div class="muted" style={{ fontSize: textPx(12) }}>A struck yes can be restored for {STRUCK_DAYS} days{fromHost ? "" : " from this Mac"}.</div>
      <ErrorNote error={act.error ?? (trust.data === undefined ? trust.error : undefined)} />
      {disconnecting && (
        <ConfirmDialog title={`Disconnect ${disconnecting.name}?`} sub="Its token stops working at once, and its yeses for panes are struck." confirm="Disconnect" danger busy={act.busy} error={act.error}
          onClose={() => setDisconnecting(undefined)} onConfirm={() => void disconnect(disconnecting)}>
          <div style={{ fontSize: "var(--fs-body)" }}>It can connect again, but it has to ask you first.</div>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}

/** "Export lines" (spec 6.10): the lines on screen saved as a `mini-trust.v1` JSON file or as CSV. */
function ExportMenu({ disabled, onPick }: { disabled: boolean; onPick: (ext: "json" | "csv") => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  const pick = (ext: "json" | "csv") => { setAt(undefined); onPick(ext); };
  return (
    <>
      <Button size="sm" icon="download" haspopup="menu" expanded={!!at} disabled={disabled}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}>Export lines</Button>
      {at && (
        <Popover x={at.x} y={at.y} width={200} label="Export lines" onClose={() => setAt(undefined)}>
          <MenuItem icon="download" onClick={() => pick("json")}>As JSON</MenuItem>
          <MenuItem icon="download" onClick={() => pick("csv")}>As CSV</MenuItem>
        </Popover>
      )}
    </>
  );
}

/**
 * Striking a harness line (TRUST-HOST.md Part 3): Mini ends the agent, after this turn (the default, focused) or now. Esc or
 * Cancel keeps the line.
 */
function EndChoices({ busy, onPick, onCancel }: { busy: boolean; onPick: (when: TrustRevokeBody["when"]) => void; onCancel: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("button")?.focus(); }, []);
  return (
    <div class="tl-end" ref={ref} role="group" aria-label="End the agent" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      {HARNESS_ENDS.map((c, i) => (
        <Button key={c.when} size="sm" kind={i === 0 ? "primary" : undefined} disabled={busy} onClick={() => onPick(c.when)}>{c.label}</Button>
      ))}
      <Button size="sm" kind="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
    </div>
  );
}

const RISK_ITEMS: { value: Risk; label: string }[] = [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }];
type FieldName = "action" | "where" | "amount" | "currency";

/**
 * "Add a line" (spec 6.8): every field typed out, the host's sentence shown (`POST /api/v1/trust/lines/preview`, debounced),
 * and the line made only once the person has typed the sentence back exactly. The confirm button reads the sentence back.
 */
function AddLine({ onCancel, onMade, onMissing, initial, title = "Add a line", sub }: {
  onCancel: () => void; onMade: (sentence: string, draft: TrustLineDraft) => void; onMissing: () => void;
  /** A renewal fills the sheet in with the line it renews. */
  initial?: LineForm; title?: string; sub?: string;
}) {
  const [f, setF] = useState<LineForm>(() => initial ?? emptyLineForm());
  const [kindSet, setKindSet] = useState(!!initial);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [preview, setPreview] = useState<{ key: string; sentence: string; expiresAt: number | null } | undefined>();
  const [previewErr, setPreviewErr] = useState("");
  const [typed, setTyped] = useState("");
  const act = useAction();
  const ref = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("button, input, select")?.focus(); }, []);

  const set = (p: Partial<LineForm>, field?: FieldName) => { setF((x) => ({ ...x, ...p })); if (field) setTouched((t) => ({ ...t, [field]: true })); };
  const risk = lineRisk(f.kind, f.risk);
  const ends = lineEnds(risk);
  const end = lineEnd(f);
  const problems = lineProblems(f);
  const draft = lineDraft(f);
  const key = draft ? JSON.stringify(draft) : "";

  useEffect(() => {
    setPreviewErr("");
    if (!draft) { setPreview(undefined); return; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const p = await api.previewTrustLine(draft);
        if (!live) return;
        if (p === null) { onMissing(); return; }
        setPreview({ key, sentence: p.sentence, expiresAt: p.expiresAt ?? null });
      } catch (e) {
        if (live) { setPreview(undefined); setPreviewErr(lineRefusal(e) ?? humanError(e)); }
      }
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [key]);

  const current = preview && preview.key === key ? preview : undefined;
  const matches = typedBack(typed, current?.sentence);
  const make = async () => {
    if (!draft || !current || !matches) return;
    const got: { sentence?: string } = {};
    const made = await act.run(async () => {
      try { return await api.createTrustLine({ ...draft, confirm: typed.trim() }); }
      catch (e) {
        // The host's own sentence on a mismatch (TRUST-HOST.md Part 2): show it, and let the person type it again.
        got.sentence = mismatchSentence(e);
        const plain = lineRefusal(e); throw plain ? new Error(plain) : e;
      }
    });
    if (made !== undefined) { onMade(current.sentence, draft); return; }
    if (got.sentence) { setPreview({ key, sentence: got.sentence, expiresAt: current.expiresAt }); setTyped(""); }
  };
  const err = (k: FieldName) => (touched[k] ? problems[k] : undefined);
  const endsOn = current?.expiresAt ? new Date(current.expiresAt).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : undefined;

  return (
    <fieldset class="tl-add" ref={ref} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <legend class="tl-add-head">{title}</legend>
      <div class="muted tl-add-sub">{sub ?? "The only way to make a high-risk yes, a capped payment or a low-risk yes with no end. Type it all out."}</div>
      <div class="tl-add-grid">
        <div>
          <div class="lbl">Who</div>
          <Segmented label="Who" value={f.who} onChange={(who) => set({ who })} items={[{ value: "agent", label: "The agent" }, { value: "external", label: "External guests" }]} />
        </div>
        <Field label="Action" mono value={f.action} placeholder="mail.send.v1" error={err("action")}
          onInput={(action) => set({ action, ...(kindSet ? {} : { kind: guessKind(action) }) }, "action")} />
        <Select label="Kind" value={f.kind} options={LINE_KIND_OPTIONS} onChange={(kind: ActionKind) => { setKindSet(true); set({ kind }); }} />
        <Field label="Place" value={f.where} placeholder="northwind.example or ~/Projects" error={err("where")}
          hint={EXACT_KINDS.includes(f.kind) || risk === "high" ? "Required for this kind and risk." : "Leave empty for anywhere."}
          onInput={(where) => set({ where }, "where")} />
        <div>
          <div class="lbl">Risk</div>
          <Segmented label="Risk" value={f.risk} onChange={(r) => set({ risk: r })} items={RISK_ITEMS} />
          {risk !== f.risk && <div class="hint">{KIND_TITLE[f.kind]} is {RISK_WORD[risk].toLowerCase()} at least.</div>}
        </div>
        {f.kind === "pay" && (
          <div class="tl-add-pay">
            <Field label="Most it may pay" value={f.amount} placeholder="50" error={err("amount")} onInput={(amount) => set({ amount }, "amount")} />
            <Field label="Currency" value={f.currency} placeholder="GBP" width={96} error={err("currency")} onInput={(currency) => set({ currency }, "currency")} />
          </div>
        )}
      </div>
      <div>
        <div class="lbl" id="tl-add-end">Ends</div>
        <div class="tl-add-chips" role="radiogroup" aria-labelledby="tl-add-end">
          {ends.choices.map((c) => (
            <button key={String(c)} type="button" role="radio" aria-checked={c === end} class={`tl-pick${c === end ? " on" : ""}`} onClick={() => set({ end: c })}>{endLabel(c)}</button>
          ))}
        </div>
      </div>
      <div class="tl-add-sentence" aria-live="polite">
        {current ? <>{current.sentence}{endsOn ? <span class="muted"> Ends {endsOn}.</span> : current.expiresAt === null ? <span class="muted"> It has no end.</span> : null}</>
          : previewErr ? null : draft ? <span class="muted">Writing the sentence…</span>
          : <span class="muted">{Object.keys(touched).length ? `Still needed: ${Object.values(problems).join(" ")}` : "Fill in the fields to see the line as one sentence."}</span>}
      </div>
      {previewErr && <div class="tl-add-err" role="alert">{previewErr}</div>}
      {current && (
        <Field label="Type the sentence above to confirm" value={typed} onInput={setTyped} invalid={!!typed && !matches}
          hint={typed && !matches ? "It must read exactly like the sentence." : undefined} onEnter={() => void make()} />
      )}
      <div class="tl-add-row">
        <Button onClick={onCancel} disabled={act.busy}>Cancel</Button>
        <Button kind="primary" disabled={!current || !matches || act.busy} onClick={() => void make()}>{current?.sentence ?? "Make this line"}</Button>
      </div>
      <ErrorNote error={act.error} />
    </fieldset>
  );
}

/** The kind an action id reads as, until the person picks one. */
const guessKind = (action: string): ActionKind => {
  const k = kindOf({ kind: "action", action: action.replace(/\*/g, ""), detail: {} } as Parameters<typeof kindOf>[0]);
  return k === "connect" || k === "update" ? "other" : k;
};
