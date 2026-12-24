// "Fill in with my details": the fields a page asks for, each with what would go into it and a tick, and one press to fill them in; and
// the small form where the details are saved. The first use opens on that form. The dialog is about the page as it was read: when that
// page changes or closes it says so. Everything drawn from the page is its own words as text.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, EmptyPanel, Field, Segmented, Select } from "@mini/kit";
import { DETAIL_LIMITS, detailProblems, isEmptySet, newSet, type DetailKey, type DetailSet, type MyDetails } from "../core/formDetails";
import { planFill, type PlanRow } from "../core/formFields";
import { countryChoices } from "../core/formPlaces";
import { hostOf } from "../core/url";
import { detailsDialog } from "../detailsDialog";
import { capturePageActionSource, isCurrentPageActionSource } from "../integrations";
import { createLinkNotice, type LinkNoticeAction } from "../linkNotice";
import { mini } from "../mini";
import { fillRows, lastFillOn, loadDetails, preferSet, preferredSet, readForm, saveDetails, undoFill, type FormRead, type LastFill } from "../myDetails";
import { activeTab, uid } from "../state";
import { useOcclusion } from "../tabActions";
import "./MyDetailsDialog.css";

const TITLE = "Fill in with my details";
/** Mini's own toast: a page drawn over this view would hide one of the Browser's. Only the newest one's step can run. */
const notice = createLinkNotice({ toast: (text, action) => mini.ui.toast(text, action), on: (fn) => mini.on("command", fn) });
const say = (text: string, action?: LinkNoticeAction) => notice.say(text, action);
/** Said once the page itself is back in sight: a toast is drawn over a picture of the page, which must be of the fields as they are now. */
const PAGE_BACK_MS = 500;
const sayAboutPage = (text: string, action?: LinkNoticeAction) => { setTimeout(() => say(text, action), PAGE_BACK_MS); };
const close = () => { detailsDialog.value = null; };
const fields = (n: number) => `${n} field${n === 1 ? "" : "s"}`;

const SAYS = {
  reading: { kind: "loading", title: "Looking at the form on this page…" },
  loading: { kind: "empty", title: "This page is still loading", body: "Wait until it has finished, then try again.", again: "Try again" },
  failed: { kind: "empty", title: "Mini couldn't read this page", body: "Try again in a moment. Some pages can't be read.", again: "Try again" },
  changed: { kind: "empty", title: "This page has changed", body: "Nothing was filled in. Look at the page again to see what it asks for now.", again: "Look again" },
  gone: { kind: "empty", title: "This page is closed", body: "There is nothing to fill in any more." },
  insecure: { kind: "empty", title: "Mini doesn't fill in this page", body: "Its connection is not secure, so others on the network could read your details as they are sent. Mini fills in details only on pages that start with https." },
  none: { kind: "empty", title: "Nothing to fill in", body: "Mini found no empty field here that matches what you saved.", again: "Look again" },
} as const;

export function MyDetailsDialog() {
  const open = detailsDialog.value;
  return open ? <Panel key={open.tabId ?? ""} tabId={open.tabId} /> : null;
}

function Panel({ tabId }: { tabId: string | null }) {
  useOcclusion(true, "my-details");
  const [details, setDetails] = useState<MyDetails | null>(null);
  const [problem, setProblem] = useState(false);
  const [read, setRead] = useState<FormRead | { state: "reading" }>({ state: "reading" });
  const [editing, setEditing] = useState(tabId === null);
  const asked = useRef(0);
  const look = () => {
    if (tabId === null) return;
    const mine = ++asked.current;
    setRead({ state: "reading" });
    void readForm(tabId).then((r) => { if (asked.current === mine) setRead(r); });
  };
  const load = () => {
    setProblem(false);
    void loadDetails().then(setDetails, () => setProblem(true));
  };
  useEffect(() => { load(); look(); return () => { asked.current++; }; }, []);

  // Read while drawing, so a page that moves on takes its fields off the dialog at once; the effect makes that final.
  const now: FormRead | { state: "reading" } = read.state !== "ready" || isCurrentPageActionSource(read.source) ? read : { state: tabId && capturePageActionSource(tabId) ? "changed" : "gone" };
  useEffect(() => { if (now !== read) setRead(now); }, [now.state]);
  const front = tabId === null || activeTab.value?.id === tabId;
  useEffect(() => { if (!front) close(); }, [front]);

  if (problem) return (
    <Dialog title={TITLE} width={480} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <EmptyPanel size="compact" kind="empty" announce title="Mini couldn't open your saved details" body="They are still there. Try again in a moment." icon={null} action={{ label: "Try again", onClick: load }} />
    </Dialog>
  );
  if (details && (editing || (!details.sets.length && now.state !== "insecure"))) return (
    <Edit saved={details} first={!details.sets.length}
      onSaved={(next, id) => {
        setDetails(next); preferSet(id);
        if (tabId === null) { say("Your details are saved."); close(); return; }
        setEditing(false);
      }}
      onBack={tabId === null || !details.sets.length ? close : () => setEditing(false)} />
  );
  if (now.state === "ready" && details) return <Fill read={now} details={details} onEdit={() => setEditing(true)} onLook={look} />;
  return <Says state={now.state === "ready" ? "reading" : now.state} onLook={look} onEdit={details ? () => setEditing(true) : undefined} />;
}

function Says({ state, onLook, onEdit, undo }: { state: keyof typeof SAYS; onLook(): void; onEdit?: () => void; undo?: preact.ComponentChildren }) {
  const says = SAYS[state];
  return (
    <Dialog title={TITLE} width={480} onClose={close} footer={<>{onEdit && <><Button kind="ghost" onClick={onEdit}>My details…</Button><span class="md-gap" /></>}<Button onClick={close}>Close</Button></>}>
      {undo}
      <EmptyPanel key={state} size="compact" kind={says.kind} announce title={says.title} icon={null} body={"body" in says ? says.body : undefined}
        action={"again" in says ? { label: says.again, onClick: onLook } : undefined} />
    </Dialog>
  );
}

// ---------------------------------------------------------------- the page's fields

async function undo(fill: LastFill) {
  const r = await undoFill(fill);
  sayAboutPage(r.state === "changed" ? "The page has changed, so there is nothing to undo on it."
    : r.left ? `Emptied ${fields(r.emptied)}. ${r.left === 1 ? "One was" : `${r.left} were`} changed since, so ${r.left === 1 ? "it stays" : "they stay"}.` : `Emptied ${fields(r.emptied)}.`);
}

/** What the page asks for that is not filled in, and why, one line each. */
const LIST_MAX = 6;
const named = (all: readonly string[]) => { const u = [...new Set(all)]; return u.slice(0, LIST_MAX).join(", ") + (u.length > LIST_MAX ? ` and ${u.length - LIST_MAX} more` : ""); };

function Fill({ read, details, onEdit, onLook }: { read: Extract<FormRead, { state: "ready" }>; details: MyDetails; onEdit(): void; onLook(): void }) {
  const [setId, setSetId] = useState(() => preferredSet(details)?.id ?? "");
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const set = details.sets.find((s) => s.id === setId) ?? (details.sets[0] as DetailSet);
  const plan = useMemo(() => planFill(read.form, set), [read.form, set]);
  const ticked = (r: PlanRow) => ticks[r.key] ?? r.main;
  const chosen = plan.rows.filter(ticked);
  const before = lastFillOn(read.source);
  const again = before && (
    <div class="md-done">
      <span>{`Mini filled in ${fields(before.items.length)} here.`}</span>
      <Button size="sm" onClick={() => { close(); void undo(before); }}>Empty {before.items.length === 1 ? "it" : "them"}</Button>
    </div>
  );
  const fill = async () => {
    if (busy || !chosen.length) return;
    setBusy(true); setSaid("");
    const r = await fillRows(read, chosen, set);
    if (r.state !== "filled" || !r.count) {
      setBusy(false);
      setSaid("Nothing was filled in, because the page has changed.");
      onLook();
      return;
    }
    preferSet(set.id);
    close();
    const done = r.fill;
    sayAboutPage(`${r.missed ? `Filled in ${r.count} of ${fields(r.count + r.missed)}` : `Filled in ${fields(r.count)}`}. ${r.held ? "The page tried to send the form, and Mini stopped it." : "Mini didn't send the form."}`,
      done ? { label: "Undo filling in", run: () => void undo(done) } : undefined);
  };
  const picker = details.sets.length > 1 && <div class="md-sets"><SetPicker sets={details.sets} value={set.id} onChange={(id) => { setSetId(id); preferSet(id); }} /></div>;
  const notes = [
    plan.kept.length ? `Already filled in, so left as they are: ${named(plan.kept)}.` : "",
    plan.missing.length ? `Not in your details, or not offered by the page: ${named(plan.missing)}.` : "",
    plan.never.length ? `Mini never fills in: ${named(plan.never)}.` : "",
    plan.unseen ? `${plan.unseen === 1 ? "One field" : `${plan.unseen} fields`} on this page can't be seen. Mini leaves ${plan.unseen === 1 ? "it" : "them"} empty.` : "",
  ].filter(Boolean);
  const noted = notes.length > 0 && <ul class="md-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>;
  if (!plan.rows.length) return <Says state="none" onLook={onLook} onEdit={onEdit} undo={<>{again}{picker}{noted}</>} />;
  const row = (r: PlanRow) => (
    <div key={r.key} class="md-row">
      <Checkbox checked={ticked(r)} disabled={busy} onChange={(on) => setTicks((t) => ({ ...t, [r.key]: on }))} label={r.label} sub={`${r.shown.replace(/\n/g, ", ")}${r.now ? ` (now ${r.now})` : ""}`} />
    </div>
  );
  const main = plan.rows.filter((r) => r.main), other = plan.rows.filter((r) => !r.main);
  return (
    <Dialog title={TITLE} sub={`On ${hostOf(read.source.url)}, which can read what you fill in here. Mini doesn't send the form for you.`} width={480} onClose={close} class="md-dialog"
      footer={<>
        {said && <p class="md-said" role="alert">{said}</p>}
        <Button kind="ghost" onClick={onEdit} disabled={busy}>My details…</Button>
        <span class="md-gap" />
        <Button kind="primary" onClick={() => void fill()} disabled={!chosen.length} busy={busy}>{chosen.length ? `Fill in ${fields(chosen.length)}` : "Fill in"}</Button>
      </>}>
      {again}
      {picker}
      {main.length > 0 && <fieldset class="md-rows" aria-label="Fields to fill in">{main.map(row)}</fieldset>}
      {other.length > 0 && <fieldset class="md-rows" aria-label="Elsewhere on this page"><span class="md-head" aria-hidden="true">Elsewhere on this page</span>{other.map(row)}</fieldset>}
      {noted}
    </Dialog>
  );
}

function SetPicker({ sets, value, onChange }: { sets: readonly DetailSet[]; value: string; onChange(id: string): void }) {
  const items = sets.map((s) => ({ value: s.id, label: s.label }));
  // Long names side by side do not fit a narrow dialog; a list does.
  return items.length <= 3 && items.reduce((n, i) => n + i.label.length, 0) <= 30
    ? <Segmented kind="choice" label="Details to use" items={items} value={value} onChange={onChange} />
    : <Select ariaLabel="Details to use" options={items} value={value} onChange={onChange} />;
}

// ---------------------------------------------------------------- the details themselves

const LABELS: Record<DetailKey, string> = {
  given: "First name", family: "Last name", email: "Email", phone: "Phone", line1: "Address", line2: "Address line 2", city: "City", region: "State, county or region",
  postcode: "Postcode", country: "Country", organization: "Organisation",
};
const TYPES: Partial<Record<DetailKey, string>> = { email: "email", phone: "tel" };
const MAIN_KEYS: DetailKey[] = ["given", "family", "email", "phone", "line1", "city", "postcode", "region"];
const MORE_KEYS: DetailKey[] = ["line2", "organization"];

function Edit({ saved, first, onSaved, onBack }: { saved: MyDetails; first: boolean; onSaved(next: MyDetails, id: string): void; onBack(): void }) {
  const [sets, setSets] = useState<DetailSet[]>(() => (saved.sets.length ? saved.sets : [newSet(uid("set"), "My details")]));
  const [id, setId] = useState(() => preferredSet(saved)?.id ?? (sets[0] as DetailSet).id);
  const [changed, setChanged] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [checked, setChecked] = useState(false);
  const set = sets.find((s) => s.id === id) ?? (sets[0] as DetailSet);
  // Names and places are not in a dictionary: no red lines under them.
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => { for (const el of form.current?.querySelectorAll("input") ?? []) el.spellcheck = false; }, [set.id, sets.length]);
  const more = useRef(MORE_KEYS.some((k) => set[k]));
  const countries = useMemo(() => [{ value: "", label: "Choose a country" }, ...countryChoices()], []);
  const problems = checked ? detailProblems(set) : {};
  const change = (patch: Partial<DetailSet>) => { setSets((all) => all.map((s) => (s.id === set.id ? { ...s, ...patch } : s))); setChanged(true); setSaid(""); setAsking(false); };
  const leave = () => { if (changed && !asking) setAsking(true); else onBack(); };

  const save = async () => {
    if (busy) return;
    setChecked(true);
    const wrong = sets.find((s) => Object.keys(detailProblems(s)).length);
    if (wrong) { setId(wrong.id); return; }
    if (sets.every(isEmptySet)) { setSaid("Type at least one detail to save."); return; }
    setBusy(true);
    try { onSaved(await saveDetails(sets), set.id); } catch { setBusy(false); setSaid("Mini couldn't save your details. Try again."); }
  };
  const add = () => {
    const next = newSet(uid("set"), sets.length === 1 ? "Work" : `Set ${sets.length + 1}`);
    setSets((all) => [...all.map((s) => (all.length === 1 && s.label === "My details" ? { ...s, label: "Home" } : s)), next]);
    setId(next.id); setChanged(true); setChecked(false);
  };
  const remove = async (left: readonly DetailSet[], text: string) => {
    setBusy(true);
    try { await saveDetails(left); } catch { setBusy(false); setSaid("Mini couldn't delete them. Try again."); return; }
    close();
    say(text, { label: "Undo deleting", run: () => void saveDetails(saved.sets).then(() => say("Your details are back."), () => say("Mini couldn't bring them back.")) });
  };
  const stored = saved.sets.some((s) => s.id === set.id);
  const field = (k: DetailKey) => <Field key={k} label={LABELS[k]} type={TYPES[k]} value={set[k]} error={problems[k]} disabled={busy} onInput={(v) => change({ [k]: v.slice(0, DETAIL_LIMITS.text) })} onEnter={() => void save()} />;

  return (
    <Dialog title="My details" width={520} onClose={leave} class="md-dialog"
      sub={first ? "Save your details once, and Mini can put them into forms on web pages when you ask." : "What Mini puts into forms on web pages when you ask."}
      footer={asking ? <>
        <p class="md-said" role="alert">Your changes are not saved.</p>
        <Button kind="ghost" onClick={onBack}>Discard changes</Button><span class="md-gap" /><Button kind="primary" onClick={() => setAsking(false)}>Keep editing</Button>
      </> : <>
        {said && <p class="md-said" role="alert">{said}</p>}
        {stored && sets.length > 1 && <Button kind="ghost" disabled={busy} onClick={() => void remove(saved.sets.filter((s) => s.id !== set.id), `Deleted “${set.label}”.`)}>{`Delete “${set.label}”`}</Button>}
        {saved.sets.length > 0 && <Button kind="ghost" disabled={busy} onClick={() => void remove([], "Your details are deleted.")}>{sets.length > 1 ? "Delete all" : "Delete my details"}</Button>}
        <span class="md-gap" />
        <Button kind="primary" onClick={() => void save()} busy={busy}>Save details</Button>
      </>}>
      {!first && <div class="md-bar">
        {sets.length > 1 ? <SetPicker sets={sets} value={set.id} onChange={(next) => { setId(next); setChecked(false); }} /> : <span />}
        {sets.length < DETAIL_LIMITS.sets && <Button size="sm" kind="ghost" icon="plus" disabled={busy} onClick={add}>Add another set</Button>}
      </div>}
      <div ref={form} class="md-form" key={set.id}>
        {sets.length > 1 && <div class="wide"><Field label="Name of this set" value={set.label} disabled={busy} hint="For you to tell them apart. It is never filled in." onInput={(v) => change({ label: v.slice(0, DETAIL_LIMITS.label) })} /></div>}
        {MAIN_KEYS.map(field)}
        <Select label={LABELS.country} value={set.country} options={countries} disabled={busy} onChange={(v) => change({ country: v })} />
        <details open={more.current}>
          <summary>More details</summary>
          <div class="md-form">{MORE_KEYS.map(field)}</div>
        </details>
      </div>
      <p class="md-about">Kept encrypted on this device, with Mini's other data, and in backups you make of it. Not synced. Agents and other apps can't fill in a page with them.</p>
    </Dialog>
  );
}
