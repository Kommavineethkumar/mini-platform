// "Add to an app" (docs/design/builder-app-surfaces.md, "Adding from anywhere"): a new record for an app made in Builder, written down
// where the person is, without opening the app. First which list, unless it was chosen already: only those they may add to. Then what the
// record is, with the app and the workspace it goes to above the fields.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Banner, Button, Dialog, Empty, ErrorNote, Icon, ListRow, Skeleton } from "@mini/kit";
import type { Answers } from "@mini/types/requestForm";
import { besideList } from "@mini/sdk/madeRecords";
import { api } from "../api/client";
import { addSheet, closeAdd, placesNow, placesTurn, wantPlaces, type AddAt } from "../state/addOpen";
import { addTo, ownPicks, type Added } from "../state/addPlaces";
import { addForm, begun, findPlace, keyOf, placeKey, whereLine, type AddPlace } from "../state/addPlacesModel";
import { dayOf } from "../state/inboxLogic";
import { takesBack } from "../state/launcherUndo";
import { unfitting } from "../state/madeFits";
import { aOne, madeAnswerProblems } from "../state/madeFormsModel";
import { newRecordId } from "../state/madeRecords";
import { openShared } from "../state/sharedItems";
import { toast } from "../state/store";
import { recordAction } from "../state/usage";
import { Ask, toFirstWrong } from "./MadeFormsDialog";
import "./teamSheet.css";
import "./madeForms.css";

export function AddToAppDialog() {
  const it = addSheet.value;
  return it ? <Sheet key={it.n} it={it} /> : null;
}

function Sheet({ it }: { it: AddAt }) {
  const { front } = it, workspace = front.scope?.label.workspace, turn = placesTurn.value, got = placesNow();
  const [at, setAt] = useState<AddPlace | null>(null), [asking, setAsking] = useState(true), [chose, setChose] = useState(!it.app);
  const look = async () => { setAsking(true); await wantPlaces(); if (addSheet.peek()?.n === it.n) setAsking(false); };
  useEffect(() => { void look(); }, [turn]);
  const asked = !chose && it.app && it.table ? got && findPlace(got.places, it.app, it.table) : null;
  // Once it is being filled in it stays, whatever is read meanwhile: nothing typed is lost, and adding it says what is wrong.
  useEffect(() => { if (asked && !at) setAt(asked); }, [asked]);
  if (at) return <Fill key={keyOf(at)} it={it} place={at} name={it.name} onBack={() => { setChose(true); setAt(null); }} many={(got?.places.length ?? 0) > 1} />;
  const places = got?.places ?? [], away = !asking && (!got || got.missed), title = "Add to an app";
  const again = <Button size="sm" onClick={() => void look()}>Try again</Button>;
  const foot = <Button onClick={closeAdd}>Close</Button>;
  if (!chose) {
    const kept = !!got && !!it.app && !!it.table && got.kept.has(placeKey(it.app, it.table));
    if (asking && !kept) return <Dialog title={title} width={520} onClose={closeAdd} footer={foot}><Opening /></Dialog>;
    return (
      <Dialog title={title} width={520} onClose={closeAdd} footer={<>{places.length > 0 && <Button onClick={() => setChose(true)}>See where you can add</Button>}<span class="grow" />{foot}</>}>
        {away && !kept ? <Banner tone="warn" icon="cloudoff" action={again}>Mini could not reach your team, so it does not know yet whether you can add to this.</Banner>
          : <Banner role="note" icon="lock">You can't add to this list{workspace ? ` in ${workspace}` : ""}. Whoever manages the app says who can.</Banner>}
      </Dialog>
    );
  }
  return (
    <Dialog title={title} sub={places.length ? "Pick what to add. The app stays closed." : undefined} width={520} onClose={closeAdd} first=".mf-list .mini-lr button, .mf-list button.mini-lr, .df .btn" footer={foot}>
      <div class="mf">
        {places.length > 0 && <ul class="team-list mf-list">{places.map((p) => (
          <li key={keyOf(p)}><ListRow lead={<AppIcon src={api.iconUrl(p.table.appId)} size={20} />} title={`Add ${aOne(p.table.one)}`} sub={whereLine(p, workspace)} trail={<Icon name="right" size={14} />} onClick={() => setAt(p)} /></li>
        ))}</ul>}
        {asking && !places.length && <Opening />}
        {away && <Banner tone="warn" icon="cloudoff" action={again}>{places.length ? "Some apps could not be reached, so they are not listed." : "Mini could not reach your team, so it does not know yet where you can add something."}</Banner>}
        {!asking && !away && !places.length && <Empty icon="box" title="Nowhere to add yet" sub={front.personal ? "Apps you make in Builder that keep a list show here." : "Apps made in Builder that keep a list show here, once you may add to them."} />}
      </div>
    </Dialog>
  );
}
const Opening = () => <div class="mf" role="status" aria-label="Looking where you can add something"><Skeleton height={40} /><Skeleton height={40} /></div>;

function Fill({ it, place, name, many, onBack }: { it: AddAt; place: AddPlace; name: string | undefined; many: boolean; onBack: () => void }) {
  const { scope } = it.front, t = place.table, workspace = scope?.label.workspace, team = place.home === "team";
  const [all, setAll] = useState(false), { form, more } = useMemo(() => addForm(place, all), [all]);
  const start = useRef(begun(place, name, new Date())), [answers, setAnswers] = useState<Answers>(start.current), [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [away, setAway] = useState(false);
  const box = useRef<HTMLDivElement>(null), live = useRef(true), id = useRef(newRecordId(Date.now()));
  useEffect(() => {
    live.current = true;
    const at = [...(box.current?.querySelectorAll<HTMLInputElement>("input:not([disabled]), textarea:not([disabled]), select:not([disabled])") ?? [])];
    // With the name typed already, the next thing to fill in has the keyboard.
    (name?.trim() ? at[1] ?? at[0] : at[0])?.focus();
    return () => { live.current = false; };
  }, []);
  const says = useRef<HTMLDivElement>(null);
  useEffect(() => { if (away || error) says.current?.scrollIntoView?.({ block: "nearest" }); }, [away, error]);
  const wrong = { ...unfitting(t.fields, answers, new Date()), ...madeAnswerProblems(form, answers, dayOf(Date.now())) };
  const add = async () => {
    if (busy) return;
    setTried(true); setError(""); setAway(false);
    if (Object.keys(wrong).length) { toFirstWrong(box.current); return; }
    setBusy(true);
    const r = await addTo(place, scope, form, answers, id.current);
    if (r.ok) { recordAction(t.appId, besideList(t.list, "add")); tell(it, place, r); if (live.current) closeAdd(); return; }
    if (!live.current) { toast(r.why, { icon: "warn" }); return; }
    setBusy(false);
    if (r.away) setAway(true); else setError(r.why);
  };
  // Return adds it from a line of text, and with Mod held from anywhere: a quick add should not need the mouse.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.isComposing || e.defaultPrevented || !((e.metaKey || e.ctrlKey) || (e.target instanceof HTMLInputElement && ["text", "number", "email", "url", "tel"].includes(e.target.type)))) return;
    e.preventDefault(); if (!e.repeat) void add();
  };
  const typed = Object.values(answers).some((v) => v.trim()) && JSON.stringify(answers) !== JSON.stringify(start.current) ? answers : undefined;
  return (
    <Dialog title={`Add ${aOne(t.one)}`} width={520} onClose={closeAdd} typed={busy ? undefined : typed}
      footer={<>{many && <Button disabled={busy} onClick={onBack}>Back</Button>}<span class="grow" /><Button kind="primary" busy={busy} onClick={() => void add()}>Add to {t.app}</Button></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Return in any of the form's fields adds it */}
      <div ref={box} class="mf" onKeyDown={onKey}>
        <p class="mf-seen" data-tells><Icon name={team ? "users" : "lock"} size={14} /><span>{team ? `Goes to ${t.app} in ${workspace ?? "your workspace"}. Everyone who can see the ${t.many} there sees it, with your name.` : `Goes to ${t.app}${workspace ? ` in ${workspace}` : ""}. Only you see it.`}</span></p>
        {form.asks.map((a) => <div key={a.id} data-wrong={tried && wrong[a.id] ? "" : undefined}><Ask scope={scope} form={form} ask={a} value={answers[a.id] ?? ""} error={tried ? wrong[a.id] : undefined} disabled={busy} onInput={(v) => setAnswers((x) => ({ ...x, [a.id]: v }))} {...(team ? {} : { picks: (q) => ownPicks(place, q) })} /></div>)}
        {more && !all && <div><Button size="sm" kind="ghost" icon="plus" disabled={busy} onClick={() => setAll(true)}>More to fill in</Button></div>}
        {/* The button is under a form that scrolls: what it answers is brought to the eye. */}
        <div ref={says}>{away && <Banner tone="warn" icon="cloudoff" action={<Button size="sm" onClick={() => void add()}>Try again</Button>}>Mini could not reach your team, so nothing was added yet. What you wrote is still here.</Banner>}
        <ErrorNote error={error} /></div>
      </div>
    </Dialog>
  );
}

/** Says where it went, with a way back and, where the workspace keeps it, a way to it. */
function tell(it: AddAt, p: AddPlace, r: Extract<Added, { ok: true }>): void {
  const { appId, app, one } = p.table, { scope } = it.front, { key, back } = r;
  const said = p.home === "team" ? `Added “${r.name}” to ${app} in ${scope?.label.workspace ?? "your workspace"}.` : r.said ?? `Added “${r.name}” to ${app}.`;
  const undo = back && takesBack(said, async () => {
    if (await back()) return true;
    toast(`Somebody has worked on this ${one} since, so it stays in ${app}.`, { icon: "info" });
    return false;
  }, { appId, workspace: it.front.id, done: `Took ${aOne(one)} out of ${app} again.` });
  const open = key ? { label: "Open it", run: () => { openShared(appId, key); } } : undefined;
  toast(said, { icon: "check", private: true, ...(undo ? { action: "Undo", undo: true, onAction: undo, ...(open ? { second: open } : {}) } : open ? { action: open.label, onAction: open.run } : {}) });
}
