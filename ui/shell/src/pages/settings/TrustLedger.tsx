// The Trust ledger (TRUST-SPEC.md 6.11): every lasting yes as one sentence, where it applies, who set it and when it ends.
// Strike is one press with no confirm (it only tightens) and a Restore for 30 days. Org lines come first and are locked.
import "./trustLedger.css";
import { useMemo, useState } from "preact/hooks";
import type { Rule } from "@mini/types";
import { Button, Empty, ErrorNote, Field, Icon, Segmented, Select, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { useAction } from "../common/hooks";
import { STRUCK_DAYS, STRUCK_KEY, endText, groupLines, ledgerLines, parseStruck, restoreBody, struckMessage, summary, viewLines, type LedgerSort, type LedgerView, type Struck } from "./trustLogic";
import type { TrustLine } from "../../state/trustModel";
import { SettingGroup } from "./SettingsUi";

const kvGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const kvSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage full or off: the strike still happened */ } };

const SOURCE_WORD: Record<TrustLine["source"], string> = { you: "You", task: "Task", harness: "Agent", guest: "Guest", org: "Organisation", app: "App" };

export function TrustLedger({ rules, orgNameOf, reload, toast }: { rules: Rule[]; orgNameOf: (id: string) => string | undefined; reload: () => void; toast: (t: string) => void }) {
  const [struck, setStruck] = useState<Struck[]>(() => parseStruck(kvGet(STRUCK_KEY), Date.now()));
  const [view, setView] = useState<LedgerView>("yes");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<LedgerSort>("expiry");
  const [said, setSaid] = useState("");
  const act = useAction();
  const now = Date.now();
  const all = useMemo(() => ledgerLines(rules, struck, now, orgNameOf), [rules, struck]);
  const shown = viewLines(all, view, query, sort);
  const groups = groupLines(shown);
  const keep = (next: Struck[]) => { setStruck(next); kvSet(STRUCK_KEY, JSON.stringify(next)); };

  const strike = async (l: TrustLine) => {
    const rule = rules.find((r) => r.id === l.ref.id);
    if (!rule || l.locked) return;
    const ok = await act.run(() => api.deleteRule(rule.id));
    if (ok === undefined) return;
    keep([{ rule, struckAt: Date.now() }, ...struck.filter((s) => s.rule.id !== rule.id)]);
    setSaid(struckMessage(l));
    reload();
  };
  const restore = async (l: TrustLine) => {
    const s = struck.find((x) => x.rule.id === l.ref.id);
    if (!s) return;
    const ok = await act.run(() => api.createRule(restoreBody(s.rule)));
    if (ok === undefined) return;
    keep(struck.filter((x) => x !== s));
    setSaid(`Restored: ${l.sentence}.`);
    toast("Restored");
    reload();
  };

  const yeses = all.filter((l) => l.decision === "allow");
  return (
    <SettingGroup id="trust" title="Trust" sub="Every lasting yes, where it applies and when it ends. Strike one and the agent asks again next time.">
      <div class="tl-bar">
        <Segmented label="Show" value={view} onChange={setView} items={[{ value: "yes", label: "Yeses" }, { value: "blocks", label: "Blocks" }]} />
        <Field ariaLabel="Search the ledger" value={query} onInput={setQuery} placeholder="Search" icon="search" />
        <Select ariaLabel="Sort" value={sort} onChange={setSort} options={[{ value: "expiry", label: "Ends soonest" }, { value: "newest", label: "Newest" }]} />
      </div>
      <div class="tl-summary muted">{view === "yes" ? summary(all, now) : `${shown.length} ${shown.length === 1 ? "block" : "blocks"}. Edit them in Rules below.`}</div>
      {view === "yes" && yeses.some((l) => l.expiresAt === null && !l.locked && l.status !== "revoked") && (
        <div class="tl-banner" role="note">Some yeses show no end date. They were made before yeses had an end, or Mini can't read the end yet. Still right? Strike any you don't need.</div>
      )}
      {shown.length === 0 ? (
        view === "yes" && !query
          ? <Empty icon="shield" title="No lasting yeses" sub="Everything that can change something outside Mini asks first." />
          : <div class="muted" style={{ padding: "var(--sp-3) 0" }}>{query ? "Nothing matches." : "No blocks."}</div>
      ) : (
        <div class="tl-groups">
          {groups.map((g) => (
            <section key={g.who} aria-label={g.who}>
              <h4 class="tl-who">{g.who} <span class="muted">{g.lines.length}</span></h4>
              <ul class="tl-list">
                {g.lines.map((l) => (
                  <li key={l.id} class={`tl-row ${l.status}${l.locked ? " locked" : ""}`}>
                    <div class="tl-main">
                      <div class="tl-sentence">{l.sentence}</div>
                      <div class="tl-chips">
                        <span class="tl-chip">{SOURCE_WORD[l.source]}</span>
                        <span class="tl-chip">{l.whereLabel}</span>
                        <span class="tl-chip">Given {new Date(l.givenAt).toLocaleDateString([], { day: "numeric", month: "short" })}</span>
                        <span class={`tl-chip end ${l.expiresAt === null && !l.locked && l.status !== "revoked" ? "never" : l.status}`}>{endText(l, now)}</span>
                      </div>
                    </div>
                    <div class="tl-act">
                      {l.locked ? <span class="tl-lock" title={`Set by ${l.locked.orgName}`}><Icon name="lock" size={13} /> Set by {l.locked.orgName}</span>
                        : l.status === "revoked" ? <Button size="sm" disabled={act.busy} onClick={() => void restore(l)}>Restore</Button>
                        : l.decision === "allow" ? <Button size="sm" disabled={act.busy} onClick={() => void strike(l)}>Strike</Button>
                        : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <div role="status" class="tl-said" style={{ fontSize: textPx(12.5) }}>{said}</div>
      <div class="muted" style={{ fontSize: textPx(12) }}>A struck yes can be restored for {STRUCK_DAYS} days from this Mac.</div>
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}
