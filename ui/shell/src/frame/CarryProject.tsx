// Copy a project to another workspace (Labs, docs/design/projects.md, "Copying a project to another workspace"). The window says what
// goes and what stays, and nothing is written before the press here. The project goes first, with its pages, then its apps one by one,
// each kept by the other workspace's Builder (`builder.app.take.v1`) and put in the project there, so one that fails undoes nothing.
// The person sees it all: it is not up while someone else may be looking.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Radio } from "@mini/kit";
import { api, explain, type ShellApp } from "../api/client";
import { BUILDER_APP } from "../state/builderHook";
import { type CarryParcel, type CarryPlace, carryPlaces, readParcel } from "../state/carryApp";
import { alwaysWords, type CarriedApp, carryPlan, envToCarry, madeId, madeIn, madeSub, madeWords, nothingGoes, pagesWords, partsWords, projectNotes, resultLine, resultWords, staysSentence, worthSaying } from "../state/carryProject";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { ENV_LABEL } from "../state/projectEnv";
import { byId, copyName, MAX_PROJECTS, type Project, type ProjectItem } from "../state/projects";
import { addToProjectOf, carryProjectTo, carrySheet, onlyYou, openProjectIn, projects, projectsThere } from "../state/projectsStore";
import { appName } from "../state/sidebar";
import { activeContext, appById, contexts, sidebarSheet, sidebarShown, toast } from "../state/store";
import { orderedWorkspaces } from "../state/workspaceStepModel";
import { askThere, CarryNotes, CarryWhere, CarryWords, copiesThere, takeThere } from "./carryParts";
import { stayWhy } from "./moveWorkFrames";

const PARCEL = "builder.app.parcel.v1";

/** An app of the project that can be copied. Without a parcel it could not be read yet, and is read again when it is copied. */
interface Made { item: ProjectItem; parcel?: CarryParcel }
/** The app as Builder keeps it here, or null when there is none to copy. */
async function parcelHere(from: CarryPlace["context"], item: ProjectItem): Promise<CarryParcel | null> {
  try {
    const out = await askThere({ context: from }, PARCEL, { app: madeId(item) });
    const parcel = readParcel((out ?? {}) as Record<string, unknown>);
    if (!parcel) throw new Error("This app could not be read.");
    return parcel;
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === "not_found") return null;
    throw e;
  }
}
/** The project's apps made in Builder that can go: none while copying apps is turned off, or Builder is. */
async function madeHere(from: CarryPlace["context"], p: Project): Promise<Made[]> {
  const items = madeIn(p);
  if (!items.length || !appById.peek().get(BUILDER_APP)?.enabled || (await api.settings(BUILDER_APP))?.labsCarry === false) return [];
  const out: Made[] = [];
  // One at a time: an app can be large, and Builder's worker has little memory.
  for (const item of items) {
    const parcel = await parcelHere(from, item).catch(() => undefined);
    if (parcel !== null) out.push({ item, ...(parcel ? { parcel } : {}) });
  }
  return out;
}

/** Copies one app, or brings the copy that is there to this version. One that was changed there is left as it is. */
async function carryOne(place: CarryPlace, from: CarryPlace["context"], made: Made, project: string): Promise<CarriedApp> {
  try {
    const parcel = made.parcel ?? await parcelHere(from, made.item);
    if (!parcel) throw new Error("It is not in Builder any more.");
    const copy = (await copiesThere(place, from.workspace, parcel))[0];
    const how = !copy ? "made" : copy.away ? "raised" : copy.changed ? "kept" : !(copy.news ?? copy.version !== parcel.version) ? "same" : "raised";
    const there = copy && how !== "raised" ? { project: copy.project, title: copy.name || parcel.name, number: copy.number } : await takeThere(place, from.workspace, parcel, copy);
    const { title } = there;
    if (!addToProjectOf(place.context.workspace, project, { appId: BUILDER_APP, id: `app:${there.project}`, kind: "item", title, addedAt: Date.now() })) return { title, how: "loose" };
    return how === "raised" ? { title, how, number: copy?.source ? there.number : parcel.number } : { title, how };
  } catch (e) { return { title: made.parcel?.name ?? made.item.title, how: "failed", why: explain(e) }; }
}

/** What came of it so far, and the apps to try again. */
interface Done { place: CarryPlace; project: { id: string; name: string }; pages: number; full: number; apps: CarriedApp[]; failed: Made[] }

function CarryProject({ p }: { p: Project }) {
  const [from] = useState(() => activeContext.peek());
  const here = orderedWorkspaces(contexts.value).find((w) => w.context.workspace === from?.workspace)?.label.trim() || "this workspace";
  const places = carryPlaces(contexts.value, from?.workspace);
  const [picked, setPicked] = useState("");
  const place = places.find((x) => x.context.workspace === picked) ?? (places.length === 1 ? places[0] : undefined);
  const ws = place?.context.workspace;
  const [made, setMade] = useState<Made[] | null>(null);
  // Why the apps made in Builder may not be taken out of this workspace, asked again at the press. The rest of a project is the person's own.
  const [held, setHeld] = useState<string | null>(null);
  const [there, setThere] = useState<ShellApp[] | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | null>(null);
  const [another, setAnother] = useState(false);
  // What the person unticked. The part that belongs to this computer's work starts unticked for a team's workspace.
  const [off, setOff] = useState<{ pages?: boolean; made?: boolean; guide?: boolean; parts?: boolean }>({});
  const [done, setDone] = useState<Done | null>(null);
  const asked = useRef(0), up = useRef(true);
  const close = () => { if (carrySheet.peek() === p.id) carrySheet.value = null; };

  // The project belongs to this workspace: when the window goes to another one, the question is over.
  const front = activeContext.value?.workspace;
  useEffect(() => { if (front !== from?.workspace) close(); }, [front]);
  useEffect(() => {
    up.current = true;
    if (from) void madeHere(from, p).catch(() => []).then(async (list) => {
      const why = list.length ? await stayWhy(from.workspace) : null;
      if (up.current) { setHeld(why); setMade(list); }
    });
    return () => { up.current = false; close(); };
  }, []);

  const look = async () => {
    const n = ++asked.current;
    setThere(null); setError(undefined); setAnother(false); setOff({});
    if (!place) return;
    await loadOtherApps(place.context);
    const known = otherApps(place.context);
    if (asked.current !== n) return;
    if (known.state === "ready") setThere(known.apps); else setError(`Mini couldn’t look at ${place.name}. Try again in a moment.`);
  };
  useEffect(() => { void look(); return () => { asked.current++; }; }, [ws]);

  const shelf = place && projectsThere(place.context);
  const twin = shelf?.projects.find((x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase());
  const into = another ? undefined : twin;
  const on = new Set(there?.filter((a) => a.enabled).map((a) => a.id));
  const plan = carryPlan(p, { made: (made ?? []).map((m) => m.item), builder: !held && (there === null || on.has(BUILDER_APP)), on: there ? on : new Set(p.apps), ...(into ? { into } : {}) });
  const ticks = { pages: !off.pages, made: !off.made, guide: !off.guide, parts: off.parts === undefined ? !place?.team : !off.parts };
  const goes = { pages: ticks.pages ? plan.pages : [], made: ticks.made ? (made ?? []).filter((m) => plan.made.includes(m.item)) : [], env: plan.guide ? envToCarry(p.env, ticks.guide, plan.parts.length > 0 && ticks.parts) : undefined };
  const cant = !place || !shelf ? "" : shelf.locked ? `The projects in ${place.name} were saved by a newer Mini. Update Mini to copy one there.`
    : shelf.full && !into ? `${place.name} has ${MAX_PROJECTS} projects already. Delete one there to make room.` : "";
  const ready = Boolean(place && there && made && !cant);
  const empty = ready && Boolean(into) && nothingGoes({ ...plan, pages: goes.pages, made: goes.made.map((m) => m.item), guide: Boolean(goes.env) });

  // The button that was pressed is gone: the keyboard goes on from what came of it.
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (done) said.current?.focus({ preventScroll: true }); }, [done]);
  const openThere = (d: Done) => { close(); void openProjectIn(d.place.context, d.project.id).then(() => { if (!sidebarShown.peek()) sidebarSheet.value = true; }); };
  /** Copies the apps one by one, then ends the window, or says in it what did not go as planned. */
  const finish = async (d: Omit<Done, "failed">, list: readonly Made[]) => {
    const apps = [...d.apps], failed: Made[] = [];
    for (const [n, m] of list.entries()) {
      if (up.current) setBusy(`Copying ${n + 1} of ${list.length} ${list.length === 1 ? "app" : "apps"}…`);
      const r = from ? await carryOne(d.place, from, m, d.project.id) : undefined;
      if (r) apps.push(r);
      if (r?.how === "failed") failed.push(m);
    }
    const all: Done = { ...d, apps, failed };
    if (up.current && worthSaying(all)) { setBusy(null); setDone(all); return; }
    if (up.current) close();
    toast(resultLine({ place: d.place.name, project: d.project.name, full: d.full, apps }), { icon: failed.length || d.full ? "warn" : "check", private: true, action: "Open it there", onAction: () => openThere(all) });
  };
  const run = async () => {
    if (busy !== null || !place || !ready || empty) return;
    setBusy("Copying…"); setError(undefined);
    const why = goes.made.length && from ? await stayWhy(from.workspace) : null;
    if (!up.current) return;
    if (why) { setHeld(why); setBusy(null); setError("Nothing was copied yet. Look at what goes now, then press Copy again."); return; }
    const kept = carryProjectTo(place.context, { name: p.name, color: p.color, ...(p.about ? { about: p.about } : {}), ...(goes.env ? { env: goes.env } : {}), apps: plan.apps, pages: goes.pages }, into?.id);
    if (!kept) { setBusy(null); setError(`The project could not be kept in ${place.name}, so nothing was copied. Try again in a moment.`); return; }
    await finish({ place, project: { id: kept.id, name: kept.name }, pages: goes.pages.length - kept.full, full: kept.full, apps: [] }, goes.made);
  };
  const again = async (d: Done) => {
    if (busy !== null) return;
    setBusy("Copying…");
    const why = from ? await stayWhy(from.workspace) : null;
    if (!up.current) return;
    if (why) { setBusy(null); setDone({ ...d, apps: d.apps.map((a) => (a.how === "failed" ? { ...a, why } : a)) }); return; }
    await finish({ ...d, apps: d.apps.filter((a) => a.how !== "failed") }, d.failed);
  };

  const title = `Copy ${p.name} to another workspace`, working = busy !== null;
  const status = (words: string) => <p class="muted" role="status" style={{ margin: 0, marginInlineEnd: "auto", fontSize: "var(--fs-sm)" }}>{words}</p>;
  if (done) {
    const result = resultWords({ place: done.place.name, project: done.project.name, pages: done.pages, full: done.full, apps: done.apps });
    return (
      <Dialog title={title} width={500} onClose={() => { if (!working) close(); }}
        footer={<>
          {working && status(busy)}
          <Button disabled={working} onClick={close}>Close</Button>
          <Button {...(done.failed.length ? {} : { kind: "primary" as const })} disabled={working} onClick={() => openThere(done)}>Open it there</Button>
          {done.failed.length > 0 && <Button kind="primary" disabled={working} busy={working} onClick={() => { void again(done); }}>{working ? "Copying…" : "Try again"}</Button>}
        </>}>
        <div class="cya">
          <p ref={said} tabIndex={-1} style={{ outline: "none" }} role="status">{done.project.name} is in {done.place.name} too.</p>
          <div class="cya-lists">
            {result.there.length > 0 && <CarryWords title="Copied" icon="check" rows={result.there} />}
            {result.not.length > 0 && <CarryWords title="Not copied" icon="warn" rows={result.not} />}
          </div>
          <CarryNotes notes={result.notes} />
        </div>
      </Dialog>
    );
  }

  const always = alwaysWords(plan, Boolean(into), appName);
  const stays = made ? staysSentence(plan.stays, here, appName) : "";
  const notes = place && there && made ? projectNotes({
    project: p.name, place, plan, builderOff: held || on.has(BUILDER_APP) ? 0 : made.length, ...(held ? { held: { count: made.length, why: held } } : {}), appName,
    fromTeam: goes.made.flatMap((m) => (m.parcel?.fromTeam ? [m.parcel.name] : [])),
  }) : [];
  const tick = (key: keyof typeof ticks, label: string, sub?: string) => <Checkbox checked={ticks[key]} disabled={working} label={label} {...(sub ? { sub } : {})} onChange={(v) => setOff({ ...off, [key]: !v })} />;
  return (
    <Dialog title={title} width={500} onClose={() => { if (!working) close(); }}
      footer={<>
        {working ? status(busy) : made === null ? status("Looking at its apps…") : empty ? status(`All of it is in ${place?.name} already.`) : null}
        <Button disabled={working} onClick={close}>Cancel</Button>
        {error && !there
          ? <Button kind="primary" onClick={() => { void look(); }}>Try again</Button>
          : !cant && <Button kind="primary" disabled={!ready || empty || working} busy={working} onClick={() => { void run(); }}>{working ? "Copying…" : place ? `Copy to ${place.name}` : "Copy"}</Button>}
      </>}>
      <div class="cya">
        <CarryWhere places={places} place={place} busy={working} onPick={setPicked} />
        {place && twin && (
          <fieldset class="cya-part" disabled={working}>
            <legend>{place.name} has a project called {twin.name}.</legend>
            <div class="cya-rows">
              <Radio name="carry-into" checked={!another} disabled={working} label="Add to it" sub="Only what is missing goes in." onChange={() => setAnother(false)} />
              <Radio name="carry-into" checked={another} disabled={working} label="Make another" sub={`It is called ${copyName(shelf?.projects ?? [], p.name)}.`} onChange={() => setAnother(true)} />
            </div>
          </fieldset>
        )}
        {(!into || !nothingGoes(plan)) && <fieldset class="cya-part" disabled={working}>
          <legend>What goes</legend>
          <div class="cya-rows">
            {always.map((w) => <p key={w}>{w}</p>)}
            {plan.pages.length > 0 && tick("pages", pagesWords(plan.pages.length))}
            {plan.made.length > 0 && tick("made", madeWords(plan.made.length), madeSub(plan.made.length))}
            {plan.guide && p.env && tick("guide", "How the Agent should work in it", ENV_LABEL[p.env.kind])}
            {plan.parts.length > 0 && tick("parts", partsWords(plan.parts), "They belong to the work on this computer.")}
          </div>
        </fieldset>}
        {stays && <div><h3 class="cya-h">What stays</h3><p>{stays}</p></div>}
        <CarryNotes notes={notes} />
        <ErrorNote error={error ?? (cant || undefined)} />
      </div>
    </Dialog>
  );
}

/** Mounted in FrameOverlays while a project is being copied. */
export function CarryProjectMount() {
  const p = carrySheet.value && onlyYou.value ? byId(projects.value, carrySheet.value) : undefined;
  return p ? <CarryProject key={p.id} p={p} /> : null;
}
