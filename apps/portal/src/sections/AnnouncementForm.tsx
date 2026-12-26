// Writing an announcement, or correcting one. A person fills in a title and the words and presses Post; whom it is for says itself
// under the choice, and the rest (asking for a confirmation, keeping it on Home, a later time) is off until it is wanted.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BusyButton, Button, Checkbox, DateField, DateTimeField, Dialog, ErrorNote, Field, Icon, IconButton, LinkButton, Segmented, Select, TextArea } from "@mini/kit";
import { announcement, audienceOf, changeAnnouncement, changedMeanwhile, createAnnouncement, tellAnnouncements } from "../announcementsApi";
import { BODY_MAX, TITLE_MAX, dayOf, draftOf, emptyDraft, fromStamp, isBlank, momentWords, problemsOf, reachWords, readDraft, stampOf, toChange, toCreate, type Announcement, type Draft, type MayPost, type PinFor } from "../announcements";
import { mini, toPortalError } from "../host";
import { problemsSaid, toast, useDebounced, useResource } from "../kitx";
import { PageText } from "../pageText";
import { Reveal } from "../moves";
import { useSession } from "../session";
import { bare, plural } from "../util";
import { formatWith, type Format } from "../writeFormat";
import "./announcements.css";

const PINS: { value: PinFor; label: string }[] = [{ value: "1", label: "Until tomorrow" }, { value: "7", label: "For a week" }, { value: "14", label: "For two weeks" }, { value: "day", label: "Until a day I pick" }];
const TOOLS: { format: Format; icon: "bold" | "italic" | "list" | "link"; label: string }[] = [
  { format: "bold", icon: "bold", label: "Bold" }, { format: "italic", icon: "italic", label: "Italic" }, { format: "list", icon: "list", label: "List" }, { format: "link", icon: "link", label: "Link" },
];
const newKey = () => `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
/** Tomorrow morning, which is when most planned ones go out. */
const tomorrow = (now: number) => { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return stampOf(d.getTime()); };

export function AnnouncementForm({ mayPost, was, onClose, onDone }: { mayPost: MayPost; /** The one to correct. */ was?: Announcement; onClose: () => void; onDone: (a: Announcement) => void }) {
  const s = useSession(), org = bare(s.org.id), kept = `announcement-draft/${s.account}/${org}/${bare(s.me.user.id)}`;
  const [base, setBase] = useState(was);
  const [d, setD] = useState<Draft>(() => (was ? draftOf(was) : emptyDraft(mayPost)));
  const [back, setBack] = useState(false);
  const [tried, setTried] = useState(false);
  const [preview, setPreview] = useState(false);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Somebody else changed it while it was open here: what they made of it. */
  const [theirs, setTheirs] = useState<Announcement>();
  const key = useRef(newKey()), posted = useRef(false), box = useRef<HTMLDivElement>(null), now = Date.now();
  const put = (patch: Partial<Draft>) => { setD((x) => ({ ...x, ...patch })); setError(""); };

  // A new one is kept on this device until it is posted or emptied, so closing the window loses nothing.
  useEffect(() => {
    if (was) return;
    let live = true;
    void mini.kv.get<unknown>(kept).then((raw) => { const old = readDraft(raw, mayPost); if (live && old) { setD((x) => (isBlank(x) ? old : x)); setBack(true); } }, () => { /* nothing kept, or nowhere to keep it */ });
    return () => { live = false; };
  }, []);
  const rested = useDebounced(d, 500), newest = useRef(d);
  newest.current = d;
  const keep = (x: Draft) => { if (!was && !posted.current) void (isBlank(x) ? mini.kv.delete(kept) : mini.kv.set(kept, x)).catch(() => { /* it stands while the window is open */ }); };
  const started = useRef(false);
  useEffect(() => { if (started.current) keep(rested); else started.current = true; }, [rested]);
  const close = () => { if (!was && !isBlank(newest.current)) { keep(newest.current); toast("Your draft is kept on this device."); } onClose(); };
  const startOver = () => { setD(emptyDraft(mayPost)); setBack(false); void mini.kv.delete(kept).catch(() => {}); };

  const places = [...(mayPost.org ? [{ value: "", label: `Everyone in ${s.org.name}` }] : []), ...mayPost.workspaces.map((w) => ({ value: w.id, label: w.name }))];
  const reach = useResource(() => audienceOf(s.account, org, d.workspace, d.guests), [s.account, org, d.workspace, d.guests], !!base && !base.canManage, []);
  const problems = problemsOf(d, now, base), shown = tried ? problems : {};
  const planned = base && base.state !== "live", later = !!d.at, at = d.at ? fromStamp(d.at) : null;
  const confirmed = base?.state === "live" ? base.counts?.confirmed ?? 0 : 0;
  const changedWords = !!base && (d.title.trim() !== base.title || d.body.trim() !== base.body);
  const people = reach.data?.people;
  const label = base?.state === "live" ? "Save changes" : later ? (planned ? "Save" : "Plan it") : people && !reach.loading ? `Post to ${plural(people, "person", "people")}` : "Post";

  const save = async (over?: Announcement) => {
    if (busy) return;
    setTried(true);
    const bad = Object.entries(problems) as [string, string][];
    if (bad.length) {
      setPreview(false);
      toast(bad[0]?.[1] ?? "", "error", undefined, problemsSaid(bad.slice(1).map(([k, v]) => [k === "title" ? "Title" : k === "body" ? "Text" : "Day", v])));
      requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    const on = over ?? base;
    const change = on ? toChange(on, d, { askAgain: again && changedWords, now }) : null;
    if (on && !change) { onClose(); return; }
    setBusy(true); setError("");
    try {
      const a = on && change ? await changeAnnouncement(s.account, org, on.id, change) : await createAnnouncement(s.account, org, toCreate(d, key.current, now));
      posted.current = true;
      if (!was) void mini.kv.delete(kept).catch(() => {});
      toast(on?.state === "live" ? "Announcement changed" : a.state === "live" ? "Posted. It is on their Home now." : `Planned. It goes out ${a.publishAt ? momentWords(a.publishAt, now) : "later"}.`);
      tellAnnouncements();
      onDone(a);
    } catch (e) {
      if (on && changedMeanwhile(e)) {
        try { setTheirs(await announcement(s.account, org, on.id)); } catch { setError("It was changed or taken down in the meantime. Close this and open it again."); }
      } else setError(toPortalError(e).message);
    } finally { setBusy(false); }
  };
  const area = () => box.current?.querySelector<HTMLTextAreaElement>("textarea") ?? null;
  const format = (f: Format) => {
    const el = area();
    const next = formatWith(d.body, el?.selectionStart ?? d.body.length, el?.selectionEnd ?? d.body.length, f);
    put({ body: next.text });
    requestAnimationFrame(() => { const at = area(); at?.focus(); at?.setSelectionRange(next.from, next.to); });
  };
  const keys = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); void save(); return; }
    const f = e.target === area() && !e.shiftKey ? ({ b: "bold", i: "italic", k: "link" } as const)[e.key.toLowerCase() as "b" | "i" | "k"] : undefined;
    if (f) { e.preventDefault(); e.stopPropagation(); format(f); }
  };
  const blank = useMemo(() => JSON.stringify(was ? draftOf(was) : null), []);
  return (
    <Dialog title={base ? (planned ? "Edit planned announcement" : "Edit announcement") : "New announcement"} width={640} first={base ? undefined : "input"}
      typed={was ? (JSON.stringify(d) === blank ? undefined : d) : undefined} onClose={busy ? undefined : close}
      footer={<><Button disabled={busy} onClick={close}>{was ? "Cancel" : "Close"}</Button>
        <BusyButton kind="primary" busy={busy} busyLabel={later ? "Saving…" : "Posting…"} disabled={!!theirs} onClick={() => void save()}>{label}</BusyButton></>}>
      <div class="ann-form" ref={box} onKeyDown={keys}>
        {back && !isBlank(d) && <div class="ann-said" data-tone="info"><Icon name="note" size={16} /><span>This is the draft you left here.</span><LinkButton size="inline" onClick={startOver}>Start over</LinkButton></div>}
        {theirs && <div class="ann-said" data-tone="warn" role="alert"><Icon name="warn" size={16} /><span>{theirs.editedBy ?? "Somebody"} changed this announcement while you were writing.</span>
          <Button size="sm" onClick={() => { setBase(theirs); setD(draftOf(theirs)); setTheirs(undefined); }}>Use theirs</Button>
          <Button size="sm" onClick={() => { const t = theirs; setBase(t); setTheirs(undefined); void save(t); }}>Save mine over it</Button></div>}
        <Field label="Title" value={d.title} onInput={(title) => put({ title: title.slice(0, TITLE_MAX) })} placeholder="What is it about?" error={shown.title} required />
        <div>
          <div class="ann-bar-tools">
            <span class="lbl" aria-hidden="true">Text</span>
            {!preview && TOOLS.map((t) => <IconButton key={t.format} icon={t.icon} label={t.label} onClick={() => format(t.format)} />)}
            {d.body.trim() !== "" && <Segmented<"write" | "look"> label="Text view" value={preview ? "look" : "write"} onChange={(v) => setPreview(v === "look")} items={[{ value: "write", label: "Write" }, { value: "look", label: "Preview" }]} />}
          </div>
          {preview ? <div class="ann-preview" tabIndex={0} role="group" aria-label="Preview"><PageText text={d.body} title={d.title} /></div>
            : <TextArea ariaLabel="Text" rows={8} value={d.body} maxLength={BODY_MAX} onInput={(body) => put({ body })} placeholder="What people need to know, and what to do" error={shown.body} />}
        </div>
        <div>
          {/* Whom it went to does not change afterwards: those people have it. */}
          {base ? <div class="ann-reach"><Icon name="users" size={14} />{base.workspaceId ? base.workspaceName : `Everyone in ${s.org.name}`}</div>
            : places.length > 1 ? <Select label="For" value={d.workspace} options={places} onChange={(workspace) => put({ workspace, guests: false })} /> : null}
          <div class="ann-reach" role="status">{!base && places.length < 2 && <Icon name="users" size={14} />}{!base && places.length < 2 && `${places[0]?.label ?? ""}. `}{reach.data && !reach.loading ? reachWords(reach.data.people, reach.data.guests, d.guests) : reach.error ? "Could not count who gets it." : "Counting who gets it…"}</div>
        </div>
        <div class="ann-choices">
          <Checkbox checked={d.askConfirm} onChange={(askConfirm) => put({ askConfirm })} label="Ask people to confirm that they read it" sub="You see who has, and can remind the others." />
          <Reveal shows={d.askConfirm ? "by" : ""}>{d.askConfirm && <div class="ann-under"><DateField label="Confirm by (optional)" value={d.confirmBy} min={dayOf(at ?? now)} onInput={(confirmBy) => put({ confirmBy })} error={shown.confirmBy} /></div>}</Reveal>
          <Checkbox checked={d.pin !== "none"} onChange={(on) => put({ pin: on ? "7" : "none" })} label="Keep it at the top of Home" />
          <Reveal shows={d.pin === "none" ? "" : d.pin === "day" ? "day" : "for"}>{d.pin !== "none" && <div class="ann-under">
            <Select ariaLabel="How long" value={d.pin} options={PINS} onChange={(pin) => put({ pin, ...(pin === "day" && !d.pinDay ? { pinDay: dayOf(now + 7 * 86_400_000) } : {}) })} width={200} />
            {d.pin === "day" && <DateField ariaLabel="Last day at the top" value={d.pinDay} min={dayOf(at ?? now)} onInput={(pinDay) => put({ pinDay })} error={shown.pinDay} />}
          </div>}</Reveal>
          {base?.state !== "live" && <>
            <Checkbox checked={later} onChange={(on) => put({ at: on ? tomorrow(now) : "" })} label="Post it later" />
            <Reveal shows={later ? "at" : ""}>{later && <div class="ann-under"><DateTimeField ariaLabel="When to post it" value={d.at} min={stampOf(now)} onInput={(stamp) => put({ at: stamp })} error={shown.at} /></div>}</Reveal>
          </>}
          {((reach.data?.guests ?? 0) > 0 || d.guests) && <Checkbox checked={d.guests} onChange={(guests) => put({ guests })} label="Guests can read it too" sub="Guests are people from outside your organisation." />}
        </div>
        {confirmed > 0 && changedWords && d.askConfirm && <Checkbox checked={again} onChange={setAgain} label="Ask everyone to confirm again" sub={`${plural(confirmed, "person", "people")} confirmed the words from before.`} />}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
