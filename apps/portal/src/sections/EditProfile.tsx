// The reader's own profile, to fill in. Every part is optional and saved together. Hours and the time zone are the same ones
// Schedule and the team's times use (docs/PORTAL_API.md, "Profiles"), so there is one place to keep them right.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, TextArea } from "@mini/kit";
import { fieldOf, minuteOf } from "@mini/types/aboutPeople";
import { toPortalError } from "../host";
import { Async, toast, useNow, useResource } from "../kitx";
import { ABOUT_MAX, HELP_MAX, LANGUAGES_MAX, TITLE_MAX, findChoices, findZones, helpWords, languageNames, myZone, onTopOf, timeThere, withTag, zoneChoice, type Choice, type Profile, type ProfileFields } from "../profile";
import { patchMember } from "../portal";
import * as profileApi from "../profileApi";
import { useSession } from "../session";
import { bare } from "../util";
import { TimePanel } from "./ProfileCard";
import "./profile.css";

let seq = 0;

/** Words picked one after another: typed and entered, or taken from what is offered. Backspace in the empty box takes the last one off. */
export function PickWords({ label, hint, placeholder, values, max, find, free, show, onChange, onTyped, disabled }: {
  label: string; hint?: string; placeholder: string; values: readonly string[]; max: number; disabled?: boolean;
  /** What to offer for these letters. */ find: (typed: string) => Choice[];
  /** Any words will do; otherwise only what is offered. */ free?: boolean;
  /** How a picked one reads. */ show?: (value: string) => string;
  onChange: (next: string[]) => void; /** What stands in the box and is not a word yet. */ onTyped?: (typed: string) => void;
}) {
  const [id] = useState(() => `pt-pick-${++seq}`);
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(-1);
  const [open, setOpen] = useState(false);
  const [told, setTold] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const full = values.length >= max;
  const offers = open && !full ? find(typed).filter((c) => !values.includes(c.value)) : [];
  const type = (v: string) => { setTyped(v); setAt(-1); onTyped?.(v.trim()); };
  const add = (v: string, rest = "") => {
    // A list that was pasted is several words, each one its own.
    const next = (free ? v.split(/[,;\n]/) : [v]).reduce<string[] | null>((all, one) => withTag(all ?? values, one, max) ?? all, null);
    type(rest);
    if (next) { onChange(next); setTold(`Added ${next.slice(values.length).map((x) => show?.(x) ?? x).join(", ")}.`); }
  };
  const drop = (v: string) => { onChange(values.filter((x) => x !== v)); setTold(`Removed ${show?.(v) ?? v}.`); requestAnimationFrame(() => box.current?.focus()); };
  const enter = (): boolean => {
    const pick = offers[at] ?? (free ? undefined : typed.trim() ? offers[0] : undefined);
    if (pick) add(pick.value); else if (free && typed.trim()) add(typed); else return false;
    return true;
  };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); enter(); return; }
    if (e.key === "Backspace" && !typed && values.length) { drop(values[values.length - 1] as string); return; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && offers.length) { e.preventDefault(); setAt((n) => (n + (e.key === "ArrowDown" ? 1 : n < 0 ? 0 : -1) + offers.length) % offers.length); return; }
    // Escape takes back what is being typed before it leaves the dialog.
    if (e.key === "Escape" && (typed || offers.length)) { e.preventDefault(); e.stopPropagation(); type(""); setOpen(false); }
  };
  return (
    <div class="pt-pick">
      <label class="lbl" for={id}>{label}</label>
      {/* A press anywhere in the box writes in it. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the input inside is the control */}
      <div class="pt-pick-box" data-full={full || undefined} onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); box.current?.focus(); } }}>
        {values.map((v) => (
          <span key={v} class="pt-prof-tag pt-pick-tag">{show?.(v) ?? v}
            <button type="button" aria-label={`Remove ${show?.(v) ?? v}`} disabled={disabled} onClick={() => drop(v)}><Icon name="x" size={11} /></button>
          </span>
        ))}
        {!full && <input ref={box} id={id} type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded={offers.length > 0} aria-controls={`${id}-l`}
          aria-activedescendant={offers[at] ? `${id}-${at}` : undefined} aria-describedby={hint ? `${id}-h` : undefined} disabled={disabled} value={typed} placeholder={values.length ? "Add another" : placeholder}
          onInput={(e) => { setOpen(true); const v = e.currentTarget.value, cut = free ? v.lastIndexOf(",") : -1; if (cut >= 0) add(v.slice(0, cut), v.slice(cut + 1).trimStart()); else type(v); }} onFocus={() => setOpen(true)} onKeyDown={key}
          // What was typed and left is kept: nobody should lose a word for want of an Enter.
          onBlur={() => { if (free && typed.trim()) add(typed); setOpen(false); setAt(-1); }} />}
      </div>
      <div id={`${id}-l`} role="listbox" aria-label={`${label}: suggestions`} class="pt-pick-list" hidden={!offers.length}>
        {offers.map((c, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the box above has the keyboard, and Enter takes the marked one
          <div key={c.value} id={`${id}-${i}`} role="option" tabIndex={-1} aria-selected={i === at} class="pt-pick-one" onMouseDown={(e) => e.preventDefault()} onClick={() => { add(c.value); box.current?.focus(); }}>
            {c.label}{c.sub && <span class="muted"> {c.sub}</span>}
          </div>
        ))}
      </div>
      {hint && !offers.length && <div id={`${id}-h`} class="hint">{hint}</div>}
      <span class="sr-only" role="status">{told}</span>
    </div>
  );
}

const NINE = 540, SIX = 1080;

function Form({ first, title: savedTitle, others, onClose, onSaved }: { first: Profile; title: string | undefined; others: ReadonlyMap<string, Profile> | null | undefined; onClose: () => void; onSaved: (p: Profile) => unknown }) {
  const s = useSession();
  const now = useNow(15_000);
  const [base, setBase] = useState(first);
  const [d, setD] = useState<ProfileFields>(() => profileApi.fieldsOf(first));
  const [clock, setClock] = useState(() => ({ from: first.hours ? fieldOf(first.hours.from) : "", to: first.hours ? fieldOf(first.hours.to) : "" }));
  const [zoneTyped, setZoneTyped] = useState("");
  /** Theirs once they wrote in it; until then it follows what is saved. */
  const [title, setTitle] = useState<string | null>(null);
  const titleKept = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const known = useMemo(() => helpWords([...(others?.values() ?? [])].filter((p) => p.userId !== first.userId)), [others, first.userId]);
  const speaks = useMemo(() => languageNames().map((l) => ({ value: l, label: l })), []);
  const put = (next: Partial<ProfileFields>) => { setD((was) => ({ ...was, ...next })); setError(null); };
  const setHours = (from: string, to: string) => {
    setClock({ from, to });
    const a = minuteOf(from), b = minuteOf(to);
    put({ hours: a !== null && b !== null && a !== b ? { from: a, to: b } : null });
  };
  const hoursOn = clock.from !== "" || clock.to !== "" || d.hours !== null;
  const wrong = !hoursOn || d.hours ? undefined : clock.from && clock.from === clock.to ? "Your day needs to end at another time than it begins." : "Choose when your day begins and ends.";
  const setZone = (zone: string | null) => {
    if (!zone) setClock({ from: "", to: "" });
    put({ zone, ...(!zone && { hours: null }) });
  };
  const preview = d.zone ? timeThere({ zone: d.zone, notedZone: null, hours: d.hours }, now, true) : null;

  const titleNow = (title ?? savedTitle ?? "").trim(), titleChanged = title !== null && titleNow !== (titleKept.current ?? savedTitle ?? "").trim();
  const titleWrong = [...titleNow].length > TITLE_MAX ? `A title is at most ${TITLE_MAX} characters.` : undefined;

  const save = async () => {
    if (saving.current || wrong || zoneTyped || titleWrong) return;
    saving.current = true; setBusy(true); setError(null);
    const org = bare(s.org.id);
    // A title is kept with the person's place in the organisation, so it is a request of its own, and goes first: when it is refused
    // nothing else was saved, and when the rest is refused it is not sent again.
    try {
      if (titleChanged) { await patchMember(org, first.userId, { title: titleNow || null }); titleKept.current = titleNow; }
    } catch (e) {
      setError(toPortalError(e).message);
      saving.current = false; setBusy(false);
      return;
    }
    try {
      const kept = await profileApi.saveProfile(s.account, org, { ...d, about: d.about.trim() }, base.updatedAt);
      toast("Saved your profile");
      await onSaved(kept);
      onClose();
    } catch (e) {
      const p = toPortalError(e) as { message: string; detail?: { code?: string } };
      const newer = p.detail?.code === "profile_changed" ? await profileApi.profile(s.account, org, first.userId).catch(() => null) : null;
      if (newer) {
        const next = onTopOf(profileApi.fieldsOf(base), d, profileApi.fieldsOf(newer));
        setBase(newer); setD(next); setClock({ from: next.hours ? fieldOf(next.hours.from) : "", to: next.hours ? fieldOf(next.hours.to) : "" });
        setError("Your profile was changed somewhere else since you opened it. What you wrote is still here with the newer parts, so look it over and save again.");
      } else setError(p.message);
    } finally { saving.current = false; setBusy(false); }
  };

  return (
    <Dialog title="Your profile" sub="All of it is optional. People in your organisation see it, guests do not." width={600} onClose={busy ? undefined : onClose} typed={[title, d.about, d.help, d.languages, d.zone, d.hours]} class="pt-prof-edit"
      footer={<><span style={{ flex: 1 }} /><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !!wrong || !!zoneTyped || !!titleWrong} onClick={() => void save()}>Save profile</Button></>}>
      <div class="pt-prof-form">
        {savedTitle !== undefined && <Field label="Your title" value={title ?? savedTitle} disabled={busy} error={titleWrong} placeholder="For example Staff engineer" onInput={(v) => { setTitle(v); setError(null); }} />}
        <TextArea label="About you" value={d.about} rows={3} maxLength={ABOUT_MAX} disabled={busy} placeholder="What you work on, and what people should know" onInput={(about) => put({ about })} />
        <PickWords label="What you can help with" hint="Press Enter after each one. People find you by these." placeholder="For example Pricing, onboarding or SQL" values={d.help} max={HELP_MAX} free disabled={busy}
          find={(t) => findChoices(known, t, 6)} onChange={(help) => put({ help })} />
        <PickWords label="Languages you speak" placeholder="For example English" values={d.languages} max={LANGUAGES_MAX} free disabled={busy}
          find={(t) => (t.trim() ? findChoices(speaks, t, 6) : [])} onChange={(languages) => put({ languages })} />
        {first.canSetHours ? (
          <div class="pt-prof-when-form">
            <PickWords label="Your time zone" hint={zoneTyped ? "Pick a city from the list, or clear this." : "Colleagues see your local time."} placeholder="Type a city" values={d.zone ? [d.zone] : []} max={1} disabled={busy}
              show={(z) => { const c = zoneChoice(z, now); return `${c.label} (${c.sub})`; }} onTyped={setZoneTyped}
              find={(t) => (t.trim() ? findZones(t, now) : [zoneChoice(first.notedZone ?? myZone(), now)])} onChange={(z) => { setZone(z[0] ?? null); setZoneTyped(""); }} />
            {d.zone && (hoursOn ? (
              // biome-ignore lint/a11y/useSemanticElements: two times of one day, laid out as a row
              <div role="group" aria-label="Your usual working hours">
                <div class="pt-prof-hours-row">
                  <Field label="Usually from" type="time" value={clock.from} disabled={busy} invalid={!!wrong} onInput={(v) => setHours(v, clock.to)} />
                  <Field label="Until" type="time" value={clock.to} disabled={busy} invalid={!!wrong} onInput={(v) => setHours(clock.from, v)} />
                  <Button kind="ghost" disabled={busy} onClick={() => setHours("", "")}>Remove hours</Button>
                </div>
                <div class="hint" role={wrong ? "alert" : undefined}>{wrong ?? "Monday to Friday. Schedule and your team's times use the same hours."}</div>
              </div>
            ) : <div><Button icon="clock" disabled={busy} onClick={() => setHours(fieldOf(NINE), fieldOf(SIX))}>Add your working hours</Button></div>)}
            {preview && <div><div class="lbl">What colleagues see</div><TimePanel t={preview} hours={d.hours} /></div>}
          </div>
        ) : <div class="hint">You can add your time zone and hours once you are in a workspace.</div>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

/** Reads the reader's own profile and opens it to be changed. */
export function EditProfile({ title, others, onClose, onSaved }: { /** Their title as it is saved, empty for none; without it the form does not ask, since nobody told this page what it is. */ title?: string | undefined; /** The profiles already read, for the words others use. */ others?: ReadonlyMap<string, Profile> | null; onClose: () => void; onSaved: (p: Profile) => unknown }) {
  const s = useSession(), org = bare(s.org.id), me = s.me.user.id;
  const own = useResource(() => profileApi.profile(s.account, org, me), [s.account, org, me]);
  // Read once: a reload while it is being written would not reach the form anyway.
  const first = useRef<Profile | null>(null);
  if (!first.current && own.data) first.current = own.data;
  if (first.current) return <Form first={first.current} title={title} others={others} onClose={onClose} onSaved={onSaved} />;
  return (
    <Dialog title="Your profile" width={600} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <Async res={own} rows={4}>{() => <p class="muted">This portal does not have profiles yet. An admin can update it.</p>}</Async>
    </Dialog>
  );
}
