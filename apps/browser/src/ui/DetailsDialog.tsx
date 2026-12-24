// Fill in your details (Labs, `labsDetails`; docs/design/fill-details.md): the person's own sets of details, to add, change or
// delete. A few fields first, the rest under More details. Kept in the Browser's sealed storage on this device (details.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Dialog, EmptyPanel, Field, IconButton, Select } from "@mini/kit";
import { MAX_SETS, emptySet, fullName, holdsAny, readSet, setProblems, wholeAddress, type DetailField, type DetailSet } from "../core/details";
import { COUNTRIES, countryName, isCountry, needsRegion } from "../core/detailsPlaces";
import { detailsDialog, detailsPanel } from "../detailsGate";
import { keptDetails, removeSet, saveSet, useKept } from "../details";
import { uid } from "../state";
import { useOcclusion } from "../tabActions";
import { focusFell } from "./focusFell";
import "./Details.css";

const NOT_SAVED = "Mini couldn't save that. Try again.";
const language = (): string => (typeof navigator === "undefined" ? "en" : navigator.language || "en");
/** The country this device is set to, as a first guess. */
export function homeCountry(): string {
  try { const r = new Intl.Locale(language()).region ?? ""; return isCountry(r) ? r : ""; } catch { return ""; }
}
const newSet = (first: boolean): DetailSet => emptySet(uid("d"), first ? "Home" : "", homeCountry());

export function DetailsDialog() {
  const asked = detailsDialog.value;
  return asked ? <Inside asked={asked} /> : null;
}

function Inside({ asked }: { asked: NonNullable<typeof detailsDialog.value> }) {
  useOcclusion(true, "your-details");
  const [failed, setFailed] = useState(false), [said, setSaid] = useState<{ text: string; undo?: () => Promise<boolean> } | null>(null);
  const [form, setForm] = useState<DetailSet | null>(null);
  const opened = useRef(false);
  useEffect(() => { const kept = useKept(); void kept.ready.then((ok) => { if (!ok) setFailed(true); }); return kept.done; }, []);
  const sets = keptDetails.value?.sets;
  useEffect(() => { if (!sets || opened.current) return; opened.current = true; if (asked.add) setForm(readSet(asked.typed) ?? newSet(!sets.length)); }, [sets]);
  /** Done: back to the form the person came from, when there was one. */
  const close = (set?: string) => { const from = asked.from; detailsDialog.value = null; if (from && (set || !asked.add)) detailsPanel.value = { ...from, ...(set ? { set } : {}) }; };

  if (form) {
    const at = sets?.findIndex((s) => s.id === form.id) ?? -1;
    return <SetForm key={form.id} set={form} fresh={at < 0} first={!sets?.length} typed={!!asked.typed && at < 0} names={(sets ?? []).filter((s) => s.id !== form.id).map((s) => s.label)}
      onCancel={() => { if (asked.add) close(); else setForm(null); }}
      onSaved={(s) => { if (asked.add) close(s.id); else { setForm(null); setSaid({ text: `Saved ${s.label}.` }); } }} />;
  }
  return <SetList sets={sets} failed={failed} said={said} onSaid={setSaid} onForm={setForm} onClose={() => close()} />;
}

function SetList({ sets, failed, said, onSaid, onForm, onClose }: { sets?: readonly DetailSet[]; failed: boolean; said: { text: string; undo?: () => Promise<boolean> } | null; onSaid(s: { text: string; undo?: () => Promise<boolean> } | null): void; onForm(s: DetailSet): void; onClose(): void }) {
  const [problem, setProblem] = useState(""), add = useRef<HTMLSpanElement>(null), full = (sets?.length ?? 0) >= MAX_SETS;
  // A row that goes takes its button with it.
  useLayoutEffect(() => { if (focusFell()) add.current?.querySelector("button")?.focus({ preventScroll: true }); }, [sets]);
  const remove = async (s: DetailSet, at: number) => {
    setProblem("");
    if (await removeSet(s.id)) onSaid({ text: `Deleted ${s.label}.`, undo: () => saveSet(s, at) }); else setProblem("Mini couldn't delete that. Try again.");
  };
  const undo = async () => { if (await said?.undo?.()) onSaid(null); else setProblem(NOT_SAVED); };
  return (
    <Dialog title="Your details" width={520} onClose={onClose} class="dt-dialog" sub="Kept on this device, sealed. No Agent or other app can read them here."
      footer={<>
        <span class="dt-said" role="status">{said && <><span>{said.text}</span>{said.undo && <Button size="sm" kind="ghost" onClick={() => void undo()}>Undo</Button>}</>}</span>
        <Button onClick={onClose}>Done</Button>
        <span ref={add}><Button kind="primary" disabled={!sets || full} onClick={() => onForm(newSet(!sets?.length))}>Add details</Button></span>
      </>}>
      {problem && <p class="dt-problem" role="alert">{problem}</p>}
      {failed ? <EmptyPanel size="compact" kind="empty" icon={null} announce title="Mini couldn't open your details" body="Close this and try again in a moment." />
        : !sets ? <EmptyPanel size="compact" kind="loading" title="Opening your details…" />
          : !sets.length ? <EmptyPanel size="compact" kind="empty" icon="user" title="No details yet" body="Add your name, address, phone and email once. Then fill in a form in one press." />
            : <ul class="dt-list" aria-label="Your sets of details">
                {sets.map((s, i) => (
                  <li key={s.id} class="dt-set">
                    <span class="dt-card"><b dir="auto">{s.label}</b><span dir="auto">{[fullName(s), s.company].filter(Boolean).join(" · ")}</span><span dir="auto">{wholeAddress(s, language())}</span><span dir="auto">{[s.email, s.phone].filter(Boolean).join(" · ")}</span></span>
                    <IconButton icon="edit" label={`Change ${s.label}`} size={14} onClick={() => onForm(s)} />
                    <IconButton icon="trash" label={`Delete ${s.label}`} size={14} onClick={() => void remove(s, i)} />
                  </li>
                ))}
              </ul>}
      {full && <p class="dt-small">You can keep {MAX_SETS} sets. Delete one to add another.</p>}
    </Dialog>
  );
}

const MORE: readonly DetailField[] = ["middle", "company", "district", "givenReading", "familyReading"];

function SetForm({ set, fresh, first, typed, names, onCancel, onSaved }: { set: DetailSet; fresh: boolean; first: boolean; typed: boolean; names: readonly string[]; onCancel(): void; onSaved(s: DetailSet): void }) {
  const [s, setS] = useState(set), [tried, setTried] = useState(false), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null), sending = useRef(false);
  useLayoutEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  // Names and streets are not prose: no red lines under them.
  useLayoutEffect(() => { for (const i of box.current?.querySelectorAll("input") ?? []) i.spellcheck = false; });
  const lang = language();
  const countries = useMemo(() => {
    const names = COUNTRIES.map((c) => ({ value: c, label: countryName(c, lang) })).sort((a, b) => a.label.localeCompare(b.label, lang)), here = homeCountry();
    return [{ value: "", label: "Choose a country" }, ...names.filter((c) => c.value === here), ...names.filter((c) => c.value !== here)];
  }, [lang]);
  const problems = setProblems(s), show = tried ? problems : {};
  const put = (k: DetailField) => (v: string) => { setS((x) => ({ ...x, [k]: v })); setError(""); };
  const f = (k: DetailField, label: string, x: { type?: string; hint?: string; placeholder?: string } = {}) => <Field label={label} value={s[k]} onInput={put(k)} onEnter={() => void save()} error={show[k]} {...x} />;
  const save = async () => {
    if (sending.current) return;
    setTried(true);
    if (Object.keys(problems).length) { requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    const label = s.label.trim() || (s.company && !names.includes("Work") ? "Work" : first ? "Home" : `Details ${names.length + 1}`), clean = readSet({ ...s, label });
    if (!clean || !holdsAny(clean)) { setError("Type at least your name, email or address first."); return; }
    sending.current = true;
    const ok = await saveSet(clean);
    sending.current = false;
    if (ok) onSaved(clean); else setError(NOT_SAVED);
  };
  const reading = s.country === "JP" || !!s.givenReading || !!s.familyReading;
  const region = needsRegion(s.country) || !!s.region;
  const pair = (a: ComponentChildren, b: ComponentChildren) => <div class="dt-pair">{a}{b}</div>;
  // One stray Escape doesn't throw away what was typed; Cancel does.
  // More details open by themselves when one of them already has something in it.
  const [open] = useState(() => MORE.some((k) => !!set[k]));
  return (
    <Dialog title={fresh ? "Add your details" : `Change ${set.label}`} width={520} onClose={onCancel} canEscape={() => JSON.stringify(s) === JSON.stringify(set)} class="dt-dialog"
      sub={typed ? "Started from what you typed in the form. Check it before you save." : "Kept on this device, sealed. Leave out what you don't want used."}
      footer={<><span class="dt-gap" /><Button onClick={onCancel}>Cancel</Button><Button kind="primary" onClick={() => void save()}>Save details</Button></>}>
      <div ref={box} class="dt-form">
        {pair(f("given", "First name"), f("family", "Last name"))}
        {pair(f("email", "Email", { type: "email" }), f("phone", "Phone", { type: "tel" }))}
        <Select label="Country" value={s.country} onChange={put("country")} options={countries} />
        {f("street", "Street and house number")}
        {f("more", "Flat, floor or building (if any)")}
        {pair(f("postcode", "Postcode"), f("city", "City"))}
        {region && f("region", "State or province")}
        {(!first || !fresh) && f("label", "Name for this set", { placeholder: "Work" })}
        <details class="dt-det" open={open}>
          <summary>More details</summary>
          <div class="dt-form">
            {pair(f("middle", "Middle name"), f("company", "Company"))}
            {f("district", "District or neighbourhood")}
            {!region && f("region", "State or province")}
            {reading && pair(f("familyReading", "Last name reading (furigana)"), f("givenReading", "First name reading (furigana)"))}
            {first && fresh && f("label", "Name for this set")}
          </div>
        </details>
        {error && <p class="dt-problem" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
