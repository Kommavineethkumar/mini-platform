import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Checkbox, Dialog, Field, Icon, IconButton, NumberField, Select, TextArea, Toggle } from "@mini/kit";
import { newerValues } from "@mini/types/newerValues";
import * as api from "../portal";
import { Async, Note, Page, confirmDialog, problemsSaid, run, toast, useBusy, useResource, useSaidWith, PageHead } from "../kitx";
import type { PageHeadMoreItem } from "../kitx";
import { Fold, ShowMore } from "../fold";
import { AREAS, AREA_GROUPS, DEFAULT_RULE, FIELDS, enforcementNote, enforcerOf, RULE_DECISIONS, ROUTES, STAIN_SLA_MAX, STAIN_SLA_MIN, asStain, diffPolicy, draftWaits, formToJson, jsonToForm, namedProblems, policyDelta, splitPolicyRows, validate, type FieldSpec, type PolicyArea, type PolicyDelta, type PolicyRow, type RiskRule, type StainValue, type Values } from "../policy";
import { can } from "../perms";
import { useSession } from "../session";
import { PolicyImpact } from "./PolicyImpact";
import { unreadSites } from "../policyRead";
import { PolicyReadsAs, usePolicyReadSwitch } from "./PolicyRead";
import { bare, fmtTime, plural } from "../util";
import { fmtBytes } from "../collab";
import { List, Panel, Rows } from "../moves";
import { COMMON_ACTIONS, actionWords, audienceOptions, audienceValue, nobodyWords, ruleChange, ruleErrors, ruleWords } from "../ruleWords";

export function Policies() {
  const s = useSession();
  const org = bare(s.org.id);
  const [area, setArea] = useState<PolicyArea>((AREAS.find((a) => a.id === s.nav.params.area)?.id) ?? "agent");
  const res = useResource(() => api.policies(org), [org]);
  const editable = can(s.role, "policies.edit");
  // Only someone who can publish a draft is told where one waits.
  const waits = useMemo(() => new Set(editable && res.data ? AREAS.filter((x) => draftWaits(x.id, res.data ?? [])).map((x) => x.id) : []), [editable, res.data]);
  const a = AREAS.find((x) => x.id === area)!;
  // Less used editor actions (discard, restore, preview) live behind the head's "More actions"; the editor fills this in.
  const [more, setMore] = useState<PageHeadMoreItem[]>([]);
  // What is not saved in an area stands there again after a look at another one.
  const unsaved = useRef<Unsaved>(new Map()).current;

  return (
    <Page>
      <PageHead more={more} title="Policies" sub="Rules for organisation workspaces. A change stays a draft until you publish it." />
      {/* The areas are a list beside the editor (a labelled select in a narrow pane), never a second row of tabs under the page's own. */}
      <div class="portal-policy">
        <nav class="portal-policy-nav" aria-label="Policy areas">
          {AREA_GROUPS.map((g) => (
            <section key={g.id} aria-labelledby={`policy-group-${g.id}`}>
              <div class="cap" id={`policy-group-${g.id}`}>{g.label}</div>
              <List class="portal-list">
                {g.areas.map((x) => <li key={x.id}><button type="button" class="portal-policy-area" data-area={x.id} aria-current={x.id === area ? "page" : undefined} onClick={() => setArea(x.id)}><span class="portal-policy-name">{x.label}</span>{waits.has(x.id) && <span class="portal-policy-draft" title="A saved draft waits to be published"><span class="sr-only">, </span>Draft</span>}</button></li>)}
              </List>
            </section>
          ))}
        </nav>
        <Panel shows={area} class="portal-policy-main">
          <label class="portal-policy-pick">
            <span class="lbl">Policy area</span>
            <select class="inp" value={area} onChange={(e) => setArea((e.target as HTMLSelectElement).value as PolicyArea)}>
              {AREA_GROUPS.map((g) => <optgroup key={g.id} label={g.label}>{g.areas.map((x) => <option key={x.id} value={x.id} selected={x.id === area}>{x.label}{waits.has(x.id) ? " (draft)" : ""}</option>)}</optgroup>)}
            </select>
          </label>
          <div>
            <h2 class="portal-policy-title">{a.label}</h2>
            <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{a.blurb}</div>
            <div class="portal-policy-affects"><span class="muted">Who it affects:</span> {a.affects}</div>
          </div>
          {editable && area === "data" && <SnapshotStorage key={org} org={org} />}
          {!editable && <Note icon="lock">Only owners and admins can edit policies. You are seeing what is in force.</Note>}
          <Async res={res} rows={5}>
            {(rows) => {
              const mine = rows.filter((r) => r.area === area).map<PolicyRow & { id?: string }>((r) => ({ version: r.version, isDraft: r.isDraft, json: r.json, publishedAt: r.publishedAt, publishedBy: r.publishedBy }));
              return <PolicyEditor key={JSON.stringify([s.account, s.me.user.id, org, area])} area={area} rows={mine} editable={editable} unsaved={unsaved} onMore={setMore} onChanged={async () => { await res.reload(); }} />;
            }}
          </Async>
        </Panel>
      </div>
    </Page>
  );
}

function SnapshotStorage({ org }: { org: string }) {
  const storage = useResource(() => api.snapshotStorage(org), [org]);
  if (storage.error) return <Note icon="warn">How much space shared items take could not be checked. Try again later.</Note>;
  if (!storage.data) return <Note icon="info">Checking how much space shared items take…</Note>;
  const { usedBytes, limitBytes, remainingBytes } = storage.data;
  return <Note icon="info">Shared items take {fmtBytes(usedBytes)}. {limitBytes === null ? "There is no limit." : `${fmtBytes(remainingBytes ?? 0)} of ${fmtBytes(limitBytes)} is left.`} Expired ones and ones taken back count while they are kept. A new limit deletes nothing.</Note>;
}

type Unsaved = Map<PolicyArea, { held: { key: string; rows: PolicyRow[] }; values: Values }>;
function PolicyEditor({ area, rows: given, editable, unsaved, onChanged, onMore }: { area: PolicyArea; rows: PolicyRow[]; editable: boolean; unsaved: Unsaved; onChanged: () => Promise<void>; onMore: (items: PageHeadMoreItem[]) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  // The policies are read again whenever something in the organisation changes. What is written here goes on from the rows it was begun
  // from, until it is saved, taken back or the same as what is there now.
  const now = JSON.stringify(given);
  const [held, setHeld] = useState(() => unsaved.get(area)?.held ?? { key: now, rows: given });
  const { published, draft } = splitPolicyRows(held.rows);
  const startJson = draft?.json ?? published?.json;
  const initial = useMemo(() => jsonToForm(area, startJson), [area, startJson]);
  const [values, paintValues] = useState<Values>(() => unsaved.get(area)?.values ?? initial.values);
  const currentValues = useRef(values);
  const savingDraft = useRef(false);
  const setValues = (next: Values) => { currentValues.current = next; paintValues(next); };
  const [showErrors, setShowErrors] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [impact, setImpact] = useState(false);
  const [busy, wrap] = useBusy();
  const readable = usePolicyReadSwitch();
  // Before the page can be pressed: a passive effect could run after the first change and take it back.
  const begun = useRef(initial);
  useLayoutEffect(() => { if (begun.current !== initial) { begun.current = initial; setValues(initial.values); } }, [initial]);

  // The version the edits are made from: the draft as read (else the published one), or a teammate's newer one once it was shown.
  const readAt = (draft ?? published)?.publishedAt ?? (draft || published ? undefined : 0);
  const [met, setMet] = useState<{ at: number; json: unknown }>();
  useLayoutEffect(() => setMet(undefined), [readAt]);
  const savedFirst = (e: unknown) => {
    const now = newerValues(e)?.policy as { publishedAt?: number; json?: unknown } | null | undefined;
    if (!now || typeof now.publishedAt !== "number") return undefined;
    setMet({ at: now.publishedAt, json: now.json });
    return "Not done: a teammate saved a draft of this first. Look at it, then try again.";
  };
  const seen = met?.at ?? readAt;
  const savedAs = useRef("");

  const errors = validate(area, values);
  const current = formToJson(area, values, initial.extra);
  const baseline = formToJson(area, initial.values, initial.extra);
  const dirty = JSON.stringify(current) !== JSON.stringify(baseline);
  useLayoutEffect(() => {
    if (held.key !== now && (!dirty || JSON.stringify(current) === savedAs.current)) { setHeld({ key: now, rows: given }); setShowErrors(false); }
    if (dirty) unsaved.set(area, { held, values }); else unsaved.delete(area);
  });
  const changes = policyDelta(area, published?.json, current);
  const set = (key: string, v: Values[string]) => {
    if (!savingDraft.current) setValues({ ...currentValues.current, [key]: v });
  };
  const nextVersion = (published?.version ?? 0) + 1;
  // A saved draft that differs from what is in force can be rolled back to the published version in one step (PO6).
  const draftDiffers = !!published && !!draft && diffPolicy(area, published.json, draft.json).length > 0;

  const restorePublished = async () => {
    if (!published || busy) return;
    const n = diffPolicy(area, published.json, draft?.json ?? current).length;
    if (!(await confirmDialog({
      title: `Restore published v${published.version} to the draft?`,
      body: `The draft goes back to the rules in force now${n ? `, dropping ${plural(n, "change")}` : ""}${dirty ? " and your unsaved edits" : ""}. Nothing changes for members until someone publishes again.`,
      confirmLabel: "Restore published version",
    }))) return;
    await wrap(() => run({ done: `Draft reset to published v${published.version}`, fail: savedFirst }, () => api.saveDraftPolicy(org, area, published.json, seen), async () => { setValues(jsonToForm(area, published.json).values); savedAs.current = JSON.stringify(formToJson(area, currentValues.current, initial.extra)); setShowErrors(false); await onChanged(); }));
  };

  // Said once, here: the fields themselves only carry their error, so editing one is not talked over.
  const sayWhat = (latest: Values) => toast("Fix the highlighted fields first.", "error", undefined, problemsSaid(namedProblems(area, latest)));

  const saveDraft = async () => {
    if (savingDraft.current) return;
    const latest = currentValues.current;
    setShowErrors(true);
    if (Object.keys(validate(area, latest)).length) { sayWhat(latest); return; }
    const json = formToJson(area, latest, initial.extra);
    if (JSON.stringify(json) === JSON.stringify(baseline)) return;
    savingDraft.current = true;
    try {
      await wrap(() => run({ done: "Draft saved", fail: savedFirst }, () => api.saveDraftPolicy(org, area, json, seen), () => { savedAs.current = JSON.stringify(json); return onChanged(); }));
    } finally { savingDraft.current = false; }
  };

  const discard = () => { if (busy) return; setValues(initial.values); setShowErrors(false); };
  const previewImpact = () => {
    if (busy) return;
    if (dirty) { toast("Save the draft first.", "error"); return; }
    if (!draft) { toast("Save a draft first.", "error"); return; }
    setImpact(true);
  };
  const acts = useRef({ discard, restorePublished, previewImpact });
  acts.current = { discard, restorePublished, previewImpact };
  const canRestore = draftDiffers || (dirty && !!published);
  useEffect(() => {
    if (!editable) { onMore([]); return; }
    const items: PageHeadMoreItem[] = [];
    if (dirty) items.push({ label: "Discard changes", icon: "x", onClick: () => acts.current.discard() });
    if (canRestore) items.push({ label: "Restore published to draft", icon: "history", onClick: () => void acts.current.restorePublished() });
    if (area === "agent") items.push({ label: "Preview impact…", icon: "eye", onClick: () => acts.current.previewImpact() });
    onMore(items);
  }, [editable, dirty, canRestore, area]);
  useEffect(() => () => onMore([]), []);

  const fieldRows = FIELDS[area].map((f, i) => <FieldRow key={f.key} area={area} f={f} first={i === 0} value={values[f.key]} onChange={(v) => set(f.key, v)} error={showErrors ? errors[f.key] : undefined} disabled={!editable || busy} hideNote changes={changes.filter((c) => c.key === f.key)} />);
  // Only the long Data list is shortened, and never while a field needs fixing.
  const fieldsShort = area === "data" && !(showErrors && Object.keys(errors).length > 0);
  const pending = (dirty || !!draft) && changes.length > 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <span class="muted" role="status" style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-sm)" }}>
          <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: "var(--r-round)", flex: "none", background: pending ? "var(--warn)" : published ? "var(--ok)" : "var(--faint)" }} />
          {published ? `Published v${published.version}${published.publishedAt ? ` · ${fmtTime(published.publishedAt)}` : ""}` : "Not published · defaults apply"}
          {pending ? ` · Draft: ${plural(changes.length, "change")}` : ""}
          {dirty ? " · Unsaved edits" : ""}
        </span>
        {editable && <span class="pt-headacts">
          <Button disabled={busy || !dirty} onClick={saveDraft}>Save draft</Button>
          <Button kind="primary" disabled={busy || (!!published && changes.length === 0)} onClick={() => { setShowErrors(true); if (Object.keys(errors).length) { sayWhat(values); return; } setPublishing(true); }}>Publish…</Button>
        </span>}
      </div>
      {draftDiffers && !dirty && <Note icon="info">A saved draft differs from published v{published.version}. Publish it, or restore the published version to start again.</Note>}
      {met && <Note icon="warn" tone="warn">
        A teammate saved a draft of this while you had it open. What you see below is still yours. Saving or publishing again uses yours instead of theirs, which has:
        <ChangeList changes={policyDelta(area, startJson, met.json)} />
      </Note>}
      {initial.warnings.length > 0 && <Note icon="warn">{initial.warnings.join(" ")} Saving writes clean values.</Note>}
      {readable && <PolicyReadsAs area={area} publishedJson={published?.json} published={!!published} values={values} orgName={s.org.name} />}

      <div style={{ display: "flex", flexDirection: "column" }}>
        {fieldsShort ? <ShowMore items={fieldRows} limit={5} /> : fieldRows}
      </div>

      {/* After the settings, so that it never pushes the one being changed. Each changed setting says the same beside itself. */}
      {editable && pending && <section class="portal-policy-changes" aria-label="What will change">
        <h3>What will change</h3>
        <ChangeList changes={changes} />
        <p class="muted">{dirty ? "Not saved yet. " : ""}People keep the rules in force now until you publish.</p>
      </section>}

      <Fold id={`policies.enforced.${area}`} title="How this is enforced" sub="Who applies each setting.">
        {FIELDS[area].map((f) => <div key={f.key} style={{ padding: "var(--sp-1) 0" }}><div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)" }}>{f.title}</div>{enforceNote(area, f.key)}</div>)}
      </Fold>

      {impact && draft && <PolicyImpact account={s.account} person={s.me.user.id} org={org} draftKey={JSON.stringify(draft.json)} onClose={() => setImpact(false)} onPublished={onChanged} />}

      {publishing && (
        <PublishDialog area={area} version={nextVersion} changes={changes} first={!published} members={s.badges.members || s.people.length} onClose={() => setPublishing(false)}
          onPublish={async (note) => {
            const ok = await run({ done: `${AREAS.find((a) => a.id === area)!.label} policy v${nextVersion} published`, fail: e => { const said = savedFirst(e); if (said) setPublishing(false); return said; } }, async () => {
              const at = dirty || !draft || met ? (await api.saveDraftPolicy(org, area, current, seen))?.policy?.publishedAt : seen;
              return api.publishPolicy(org, area, note, at);
            }, () => { savedAs.current = JSON.stringify(current); return onChanged(); });
            if (ok) setPublishing(false);
          }} />
      )}
    </div>
  );
}

function PublishDialog({ area, version, changes, first, members, onClose, onPublish }: { area: PolicyArea; version: number; changes: PolicyDelta[]; first: boolean; members: number; onClose: () => void; onPublish: (note: string) => Promise<void> }) {
  const [note, paintNote] = useState("");
  const currentNote = useRef("");
  const closed = useRef(false);
  const publishing = useRef(false);
  useLayoutEffect(() => () => { closed.current = true; }, []);
  const [busy, wrap] = useBusy();
  const close = () => {
    if (closed.current || publishing.current) return;
    closed.current = true;
    onClose();
  };
  const publish = async () => {
    if (closed.current || publishing.current) return;
    publishing.current = true;
    try { await wrap(() => onPublish(currentNote.current.trim())); }
    finally { publishing.current = false; }
  };
  const label = AREAS.find((a) => a.id === area)!.label;
  return (
    <Dialog title={`Publish ${label} policy v${version}`} sub={first ? "This is the first published version." : "Replaces the version now in force."} width={540} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void publish()}>Publish v{version}</Button></>}>
      <div>
        <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>Impact</div>
        <div style={{ fontSize: "var(--fs-body)" }}>Applies to {members > 0 ? plural(members, "member") : "all members"} on their next sync. Members see the change in the island and under Settings › Accounts. Agent work already running keeps the rules it started with.</div>
      </div>
      <div>
        <div class="cap" style={{ marginBottom: "var(--sp-15)" }}>{changes.length ? plural(changes.length, "change") : "Changes"}</div>
        {changes.length ? <ChangeList changes={changes} /> : <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>No differences from the defaults.</div>}
      </div>
      <TextArea label="Note for the activity log (optional)" rows={2} value={note} disabled={busy} onInput={(v) => { if (!publishing.current && !closed.current) { currentNote.current = v; paintNote(v); } }} placeholder="Why this changes" />
    </Dialog>
  );
}

/** "Off, was on": what a setting becomes, then what it is now. */
const changeWords = (c: PolicyDelta) => <>{c.next}{c.was && <span class="muted">, was {c.was}</span>}</>;

function ChangeList({ changes }: { changes: PolicyDelta[] }) {
  return <List class="portal-list portal-policy-delta">{changes.map((c) => {
    const rule = c.rule && ruleChange(c.rule.was, c.rule.now);
    return <li key={`${c.key} ${c.title}`}><span class="portal-policy-delta-what">{rule ? rule.what : c.title}</span>
      <span class="portal-policy-delta-how">{rule ? <>{rule.next}{rule.was && <span class="muted portal-policy-delta-was">Now: {rule.was}</span>}</> : changeWords(c)}</span></li>;
  })}</List>;
}

function enforceNote(area: PolicyArea, key: string) {
  return <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", marginTop: "var(--sp-05)" }} data-enforcement={enforcerOf(area, key)}>{enforcementNote(area, key)}</div>;
}

/** One setting. The "who enforces this" line shows under it unless `hideNote` moves it to the editor's "How this is enforced" fold. */
export function FieldRow({ area, f, first, value, onChange, error, disabled, hideNote = false, changes = [] }: { area: PolicyArea; f: FieldSpec; first: boolean; value: Values[string] | undefined; onChange: (v: Values[string]) => void; error?: string; disabled: boolean; hideNote?: boolean; /** What this setting will be once published, where that differs from now. */ changes?: PolicyDelta[] }) {
  // A setting that nothing applies yet says so beside itself: turning it on would look like it worked.
  const idle = hideNote && enforcerOf(area, f.key) === "none";
  // A list published another way than with this form may hold what Mini can't read.
  const unread = area === "agent" && f.key === "domains" ? unreadSites((value as string[]) ?? []) : "";
  const note = <>{!hideNote && enforceNote(area, f.key)}{unread && <div class="portal-policy-change">{unread} Write a site as example.com, or *.example.com for the sites under it.</div>}{idle && <div>Saved, but not in effect yet.</div>}{changes.length > 0 && f.kind !== "rules" && <div class="portal-policy-change">Will change: {changes.map(changeWords)}</div>}</>;
  const id = useId(), subId = `${id}-s`, errId = `${id}-e`;
  const sub = <><div id={subId}>{f.sub}{note}</div>{error && <div id={errId} style={{ color: "var(--danger-ink)", marginTop: 3 }}>{error}</div>}</>;
  if (f.kind === "rules") return <RulesEditor note={note} f={f} rules={(value as RiskRule[]) ?? []} onChange={onChange} error={error} disabled={disabled} />;
  if (f.kind === "tags") return <TagsEditor note={note} f={f} tags={(value as string[]) ?? []} onChange={onChange} error={error} disabled={disabled} first={first} />;
  let control: any = null;
  if (f.kind === "toggle") control = <Toggle on={!!value} label={f.title} onChange={onChange} disabled={disabled} />;
  else if (f.kind === "select") control = <Select ariaLabel={f.title} width={230} value={String(value)} options={f.options} onChange={onChange} disabled={disabled} />;
  else if (f.kind === "stain") control = <StainControl title={f.title} value={value} onChange={onChange} error={error} errId={errId} disabled={disabled} />;
  else if (f.kind === "number") control = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)" }}>
      <NumberField ariaLabel={f.title} min={f.min} max={f.max} disabled={disabled} invalid={!!error} width={110} value={typeof value === "number" && Number.isFinite(value) ? value : null}
        onInput={(v) => onChange(v === null ? NaN : v)} />
      {f.unit && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{f.unit}</span>}
    </span>
  );
  else if (f.kind === "text") control = <input class="inp" aria-label={f.title} aria-invalid={error ? true : undefined} disabled={disabled} value={String(value ?? "")} placeholder={f.placeholder} style={{ width: 230, boxShadow: error ? "0 0 0 var(--bw-md) var(--danger)" : undefined }} onInput={(e) => onChange((e.target as HTMLInputElement).value)} />;
  else if (f.kind === "multi") control = (
    <fieldset aria-label={f.title} style={{ border: 0, margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-15)", minWidth: 200 }}>
      {f.options.map((o) => <Checkbox key={o.value} checked={((value as string[]) ?? []).includes(o.value)} label={o.label} disabled={disabled} onChange={(on) => { const cur = (value as string[]) ?? []; onChange(on ? [...cur, o.value] : cur.filter((x) => x !== o.value)); }} />)}
    </fieldset>
  );
  return <WrappingRow first={first} title={f.title} sub={sub} saidWith={error ? `${errId} ${subId}` : subId} control={control} />;
}

/** A SettingRow whose control drops under the text when the pane is narrow, instead of squeezing the title and its
 *  description to a word per line: the text asks for about 16 characters' room before it shares the row. `saidWith`: the ids of the
 *  words that are read out with the control. */
function WrappingRow({ title, sub, saidWith, control, first }: { title: string; sub?: ComponentChildren; saidWith: string; control?: ComponentChildren; first: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useSaidWith(box, saidWith);
  return (
    <div data-policy-row style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--sp-2) var(--sp-4)", padding: "var(--sp-3) 0", borderTop: first ? "none" : "1px solid var(--hair)" }}>
      <div style={{ flex: "1 1 16em", minWidth: 0 }}>
        <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)" }}>{title}</div>
        {sub && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{sub}</div>}
      </div>
      <div ref={box} style={{ maxWidth: "100%", minWidth: 0 }}>{control}</div>
    </div>
  );
}

/** Text from web pages: the decision, and for Admin approves who gets it and how fast, like an admin rule in the high-risk table. */
function StainControl({ title, value, onChange, error, errId, disabled }: { title: string; value: Values[string] | undefined; onChange: (v: StainValue) => void; error?: string; errId: string; disabled: boolean }) {
  const r = asStain(value);
  const upd = (patch: Partial<StainValue>) => onChange({ ...r, ...patch });
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
      <Select label="" ariaLabel={title} width={170} value={r.decision} options={RULE_DECISIONS} onChange={(v) => upd({ decision: v })} disabled={disabled} />
      {r.decision === "admin" && <>
        <Select label="" ariaLabel="Goes to" width={120} value={r.routeTo} options={ROUTES} onChange={(v) => upd({ routeTo: v })} disabled={disabled} />
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>answer within</span>
        <NumberField ariaLabel="Answer within, in minutes" min={STAIN_SLA_MIN} max={STAIN_SLA_MAX} width={90} invalid={!!error} describedBy={errId} disabled={disabled} value={Number.isFinite(r.slaMinutes) ? r.slaMinutes : null} onInput={(v) => upd({ slaMinutes: v ?? Number.NaN })} />
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>min, {STAIN_SLA_MIN} to {STAIN_SLA_MAX}</span>
      </>}
    </span>
  );
}

function TagsEditor({ note, f, tags, onChange, error, disabled, first }: { note?: any; f: Extract<FieldSpec, { kind: "tags" }>; tags: string[]; onChange: (v: string[]) => void; error?: string; disabled: boolean; first: boolean }) {
  const [draft, setDraft] = useState("");
  const id = useId(), subId = `${id}-s`, errId = `${id}-e`;
  const add = () => { const v = draft.trim().toLowerCase(); if (v && !tags.includes(v)) onChange([...tags, v]); setDraft(""); };
  return (
    <div style={{ padding: "var(--sp-3) 0", borderTop: first ? "none" : "1px solid var(--hair)" }}>
      <div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)" }}>{f.title}</div>
      {f.sub && <div id={subId} class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{f.sub}</div>}
      {note}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)", marginTop: "var(--sp-2)", alignItems: "center" }}>
        {tags.map((t) => <span key={t} class="chip mono">{t}{!disabled && <button type="button" class="portal-chip-x" aria-label={`Remove ${t}`} title={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}><Icon name="x" size={12} /></button>}</span>)}
        {!disabled && <input class="inp mono" aria-label={`Add to ${f.title}`} aria-invalid={error ? true : undefined} aria-describedby={error ? `${errId} ${subId}` : subId} placeholder={f.placeholder ?? "Add"} value={draft} style={{ width: 190, height: 26, fontSize: "var(--fs-sm)" }} onInput={(e) => setDraft((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }} onBlur={add} />}
        {tags.length === 0 && disabled && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>None</span>}
      </div>
      {error && <div id={errId} class="hint" style={{ color: "var(--danger-ink)" }}>{error}</div>}
    </div>
  );
}

function RulesEditor({ note, f, rules, onChange, error, disabled }: { note?: any; f: Extract<FieldSpec, { kind: "rules" }>; rules: RiskRule[]; onChange: (v: RiskRule[]) => void; error?: string; disabled: boolean }) {
  /** The rule open in the dialog: its place in the list, or the length of the list for a new one. */
  const [editing, setEditing] = useState<number | null>(null);
  const save = (r: RiskRule) => { onChange(editing === null || editing >= rules.length ? [...rules, r] : rules.map((x, i) => (i === editing ? r : x))); setEditing(null); };
  return (
    <div style={{ padding: "var(--sp-3) 0", borderTop: "1px solid var(--hair)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <div style={{ flex: 1 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: "var(--fw-medium)" }}>{f.title}</div><div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{f.sub}</div>{note}</div>
        {!disabled && <Button size="sm" icon="plus" onClick={() => setEditing(rules.length)}>Add rule</Button>}
      </div>
      {rules.length === 0 ? <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", marginTop: "var(--sp-2)" }}>No rules. Agents follow each person's own settings.</div> : (
        <Rows keys={rules.map((r) => r.action)} class="portal-list portal-rules" aria-label="High-risk action rules">
          {rules.map((r, i) => (
            <li key={r.action || i} class="portal-row">
              <span class="portal-rule-words" title={r.action}>{ruleWords(r)}{nobodyWords(r) && <span class="portal-rule-nobody">{nobodyWords(r)}</span>}</span>
              {!disabled && <>
                <IconButton icon="edit" label={`Edit rule ${r.action || i + 1}`} onClick={() => setEditing(i)} />
                <IconButton icon="trash" label={`Remove rule ${r.action || i + 1}`} onClick={() => onChange(rules.filter((_, j) => j !== i))} />
              </>}
            </li>
          ))}
        </Rows>
      )}
      {error && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
      {editing !== null && !disabled && <RuleDialog key={editing} rule={rules[editing]} others={rules.filter((_, i) => i !== editing).map((r) => r.action)} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}

/** One rule in a small dialog, with the sentence it makes above the button that keeps it. Nothing applies before Publish. */
function RuleDialog({ rule, others, onClose, onSave }: { rule?: RiskRule; others: string[]; onClose: () => void; onSave: (r: RiskRule) => void }) {
  const [r, setR] = useState<RiskRule>(() => ({ ...(rule ?? DEFAULT_RULE) }));
  const [tried, setTried] = useState(false);
  // The common actions are picked by what they do; the exact name is typed only for another one.
  const offered = COMMON_ACTIONS.filter((x) => x === rule?.action || !others.includes(x));
  const [own, setOwn] = useState(!!rule && !offered.includes(rule.action));
  const upd = (patch: Partial<RiskRule>) => setR((was) => ({ ...was, ...patch }));
  const errors = ruleErrors(r, others);
  const save = () => {
    setTried(true);
    if (!Object.keys(errors).length) onSave({ ...r, action: r.action.trim(), appliesTo: r.appliesTo.trim() || "Everyone" });
  };
  return (
    <Dialog title={rule ? "Edit rule" : "Add a rule"} sub="It joins the draft. Nothing changes for people until you publish." width={460} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save}>{rule ? "Keep changes" : "Add rule"}</Button></>}>
      <Select label="What the agent does" value={own ? "own" : r.action} invalid={tried && !own && !!errors.action} hint={tried && !own && errors.action ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{errors.action}</span> : undefined}
        options={[...(r.action || own ? [] : [{ value: "", label: "Choose an action" }]), ...offered.map((x) => ({ value: x, label: actionWords(x) })), { value: "own", label: "Something else…" }]}
        onChange={(v) => { setOwn(v === "own"); setTried(false); upd({ action: v === "own" ? "" : v }); }} />
      {own && <Field label="Action" mono autoFocus value={r.action} placeholder="terminal.run git push" onInput={(action) => upd({ action })} onEnter={save} error={tried ? errors.action : undefined}
        hint="The action’s name. Words after it must also be in what the agent does. End with .* for everything in an app." />}
      <Select label="Applies to" value={audienceValue(r.appliesTo)} options={audienceOptions(rule?.appliesTo ?? r.appliesTo)} onChange={(appliesTo) => upd({ appliesTo })} hint={nobodyWords(r) ? "Nobody has it. Choose who the rule is for." : undefined} />
      <Select label="Decision" value={r.decision} options={RULE_DECISIONS} onChange={(v) => upd({ decision: v as RiskRule["decision"] })} />
      {r.decision === "admin" && <div class="portal-rule-pair">
        <Select label="Goes to" value={r.routeTo} options={ROUTES} onChange={(v) => upd({ routeTo: v as RiskRule["routeTo"] })} />
        <NumberField label="Answer within (minutes)" min={1} max={10_080} value={Number.isFinite(r.slaMinutes) ? r.slaMinutes : null} onInput={(v) => upd({ slaMinutes: v ?? Number.NaN })} error={tried ? errors.slaMinutes : undefined} />
      </div>}
      {r.action.trim() && <p class="portal-rule-says" aria-live="polite">{ruleWords(r)}</p>}
    </Dialog>
  );
}
