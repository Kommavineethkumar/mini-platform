// The Trust ledger (TRUST-SPEC.md 6.11): every lasting yes as one sentence, where it applies, who set it and when it ends.
// Strike is one press with no confirm (it only tightens) and a Restore for 30 days. Org lines come first and are locked.
// Lines come from the host's read model (GET /api/v1/trust); an older host without it gets lines built from its rules.
// "Add a line" (spec 6.8) is offered here and nowhere else, and only by a host that makes lines (TRUST-HOST.md Part 2).
// A harness line (an agent's "Allow for this conversation", TRUST-HOST.md Part 3) is struck by ending the agent, after this turn
// or now, and never comes back. Pi asks nothing, and a static row says so.
import "./trustLedger.css";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionKind, Risk, Rule, TrustRevokeBody } from "@mini/types";
import { Button, Empty, ErrorNote, Field, Icon, Segmented, Select, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { rulesTick } from "../../state";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { humanError } from "../common/errors";
import { Loading } from "../common/ui";
import {
  EXACT_KINDS, HARNESS_ENDS, LINE_KIND_OPTIONS, PI_ROW, STRUCK_DAYS, STRUCK_KEY, emptyLineForm, endLabel, endText, endTone, groupLines, hostLedgerLines, isHarnessLine,
  ledgerLines, lineDraft, lineEnd, lineEnds, lineProblems, lineRefusal, lineRisk, mismatchSentence, parseStruck, restoreBody, restoreRefusal, showsNoEnd, struckMessage,
  summary, typedBack, viewLines,
  type LedgerSort, type LedgerView, type LineForm, type Struck,
} from "./trustLogic";
import { KIND_TITLE, RISK_WORD, kindOf, type TrustLine } from "../../state/trustModel";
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
  const [adding, setAdding] = useState(false);
  const [noLines, setNoLines] = useState(false);
  // The harness line whose two ways to end are showing (TRUST-HOST.md Part 3).
  const [ending, setEnding] = useState<string | undefined>();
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
  const shown = viewLines(all, view, query, sort);
  const groups = groupLines(shown);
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

  const yeses = all.filter((l) => l.decision === "allow");
  return (
    <SettingGroup id="trust" title="Trust" sub="Every lasting yes, where it applies and when it ends. Strike one and the agent asks again next time.">
      <div class="tl-bar">
        <Segmented label="Show" value={view} onChange={setView} items={[{ value: "yes", label: "Yeses" }, { value: "blocks", label: "Blocks" }]} />
        <Field ariaLabel="Search the ledger" value={query} onInput={setQuery} placeholder="Search" icon="search" />
        <Select ariaLabel="Sort" value={sort} onChange={setSort} options={[{ value: "expiry", label: "Ends soonest" }, { value: "newest", label: "Newest" }]} />
        {canAdd && (
          <span ref={(el) => { addRef.current = el?.querySelector("button") ?? null; }}>
            <Button size="sm" icon="plus" expanded={adding} disabled={adding} onClick={() => setAdding(true)}>Add a line</Button>
          </span>
        )}
      </div>
      {adding && canAdd && (
        <AddLine onCancel={closeAdd}
          onMissing={() => { setNoLines(true); setAdding(false); setSaid("This version of Mini can't make lines here yet."); }}
          onMade={(sentence) => { closeAdd(); setSaid(`Made: ${sentence}.`); toast("Line made"); void trust.reload(); reload(); }} />
      )}
      <div class="tl-summary muted">{view === "yes" ? summary(all, now) : `${shown.length} ${shown.length === 1 ? "block" : "blocks"}. Edit them in Rules below.`}</div>
      {view === "yes" && yeses.some(showsNoEnd) && (
        <div class="tl-banner" role="note">{fromHost
          ? "Some yeses were made before yeses had an end date. Still right? Strike any you don't need."
          : "Some yeses show no end date. They were made before yeses had an end, or Mini can't read the end yet. Still right? Strike any you don't need."}</div>
      )}
      {trust.loading && trust.data === undefined && !trust.error ? <Loading rows={2} /> : shown.length === 0 ? (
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
                        {isHarnessLine(l) && <span class="tl-chip">{l.scope?.label || "This conversation"}</span>}
                        <span class="tl-chip">{l.whereLabel}</span>
                        <span class="tl-chip">Given {new Date(l.givenAt).toLocaleDateString([], { day: "numeric", month: "short" })}</span>
                        <span class={`tl-chip end ${endTone(l)}`}>{endText(l, now)}</span>
                      </div>
                    </div>
                    <div class="tl-act">
                      {l.locked ? <span class="tl-lock" title={`Set by ${l.locked.orgName}`}><Icon name="lock" size={13} /> Set by {l.locked.orgName}</span>
                        : isHarnessLine(l) && l.fromHost ? (
                          l.status === "revoked" ? <span class="muted tl-gone">It will ask again.</span>
                            : ending === l.id ? <EndChoices busy={act.busy} onPick={(when) => void strike(l, when)} onCancel={() => setEnding(undefined)} />
                            : l.decision === "allow" ? <Button size="sm" disabled={act.busy} onClick={() => setEnding(l.id)}>Strike</Button>
                            : null)
                        : l.revocable !== "now" ? null
                        : l.status === "revoked" ? <Button size="sm" disabled={act.busy} onClick={() => void restore(l)}>Restore</Button>
                        : l.decision === "allow" && l.status !== "expired" ? <Button size="sm" disabled={act.busy} onClick={() => void strike(l)}>Strike</Button>
                        : null}
                    </div>
                  </li>
                ))}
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
    </SettingGroup>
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
function AddLine({ onCancel, onMade, onMissing }: { onCancel: () => void; onMade: (sentence: string) => void; onMissing: () => void }) {
  const [f, setF] = useState<LineForm>(emptyLineForm);
  const [kindSet, setKindSet] = useState(false);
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
    if (made !== undefined) { onMade(current.sentence); return; }
    if (got.sentence) { setPreview({ key, sentence: got.sentence, expiresAt: current.expiresAt }); setTyped(""); }
  };
  const err = (k: FieldName) => (touched[k] ? problems[k] : undefined);
  const endsOn = current?.expiresAt ? new Date(current.expiresAt).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" }) : undefined;

  return (
    <fieldset class="tl-add" ref={ref} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <legend class="tl-add-head">Add a line</legend>
      <div class="muted tl-add-sub">The only way to make a high-risk yes, a capped payment or a low-risk yes with no end. Type it all out.</div>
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
