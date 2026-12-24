// Copy an app to another workspace (Labs, docs/design/builder-carry.md). The shell draws this window, because Builder may not know which
// workspaces the person has. It says what goes and what stays, and nothing leaves this workspace before the press here. The other
// workspace's Builder keeps the copy (`builder.app.take.v1`), whether or not it is open.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Radio, Select } from "@mini/kit";
import { explain, type ShellApp } from "../api/client";
import { BUILDER_APP, builderCarryRequest, openAppIn, type CarryRequest } from "../state/builderHook";
import { carryNotes, carryPlaces, comesWords, copyChoices, goesWords, knownTo, missingApps, missingWords, staysWords, type CopyRow, type How } from "../state/carryApp";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { addToProjectOf, projectsOf } from "../state/projectsStore";
import { activeContext, appById, contexts, toast } from "../state/store";
import { tellBuilderToLook } from "./carryBuilder";
import { CarryNotes, CarryWhere, CarryWords, copiesThere, given, takeThere, takeWith } from "./carryParts";

/** What is known of the chosen workspace, read when it is chosen. */
type There = { apps: ShellApp[]; copies: CopyRow[] };

export function CarryApp({ request }: { request: CarryRequest }) {
  const { parcel, from } = request;
  const places = carryPlaces(contexts.value, from);
  const [picked, setPicked] = useState("");
  const place = places.find((p) => p.context.workspace === picked) ?? (places.length === 1 ? places[0] : undefined);
  const ws = place?.context.workspace;
  const [there, setThere] = useState<There | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [picks, setPicks] = useState<How | undefined>();
  const [project, setProject] = useState("");
  const asked = useRef(0);
  const close = () => { if (builderCarryRequest.peek() === request) builderCarryRequest.value = null; };

  // The app belongs to the workspace it was handed over from: when the window goes to another one, the question is over.
  const front = activeContext.value?.workspace;
  useEffect(() => { if (front !== from) close(); }, [front]);

  const look = async () => {
    const n = ++asked.current;
    setThere(null); setError(undefined); setPicks(undefined); setProject("");
    if (!place) return;
    try {
      await loadOtherApps(place.context);
      const known = otherApps(place.context);
      if (known.state !== "ready") throw new Error(`Mini couldn’t look at ${place.name}. Try again in a moment.`);
      const on = known.apps.some((a) => a.id === BUILDER_APP && a.enabled);
      const copies = on ? await copiesThere(place, from, parcel, true) : [];
      if (asked.current === n) setThere({ apps: known.apps, copies });
    } catch (e) { if (asked.current === n) setError(explain(e)); }
  };
  useEffect(() => { void look(); return () => { asked.current++; }; }, [ws]);

  const off = there !== null && !there.apps.some((a) => a.id === BUILDER_APP && a.enabled);
  const { said, choices } = copyChoices(there && !off ? there.copies : [], parcel, place?.name ?? "");
  const choice = choices.find((c) => c.how === picks) ?? choices[0], how = choice?.how ?? "another";
  const row = how === "another" ? undefined : there?.copies[0], newer = how === "fetch" ? row?.newer : undefined;
  const missing = there && !newer ? missingApps(parcel.uses, appById.value.values(), there.apps) : [];
  const notes = newer ? [missingWords(missingApps(newer.uses, there?.apps ?? [], [...appById.value.values()]), "this workspace")].filter(Boolean) : carryNotes(parcel, place, off ? [] : missing, Boolean(row));
  const projects = ws && there && !off && !row ? projectsOf(ws) : [];
  const wait = newer && parcel.busy ? "Builder is still making a change to this app. Come back when that is done." : "";

  const run = async () => {
    if (busy || !place || !there || off || wait) return;
    setBusy(true); setError(undefined);
    try {
      // The same action either way: the other workspace takes this app, or this one takes the app that is there.
      const here = activeContext.peek();
      if (newer && !here) throw new Error("Mini couldn’t read which workspace this is. Try again in a moment.");
      const { project: made, title, number: now } = newer && here
        ? await takeWith({ context: here }, parcel, { ...given(newer, place.context.workspace, knownTo(newer, from)), onto: parcel.project, origin: parcel.project, at: parcel.version })
        : await takeThere(place, from, parcel, row, how === "both");
      const into = projects.find((p) => p.id === project);
      const put = !into || addToProjectOf(place.context.workspace, into.id, { appId: BUILDER_APP, id: `app:${made}`, kind: "item", title, addedAt: Date.now() });
      close();
      if (row) tellBuilderToLook();
      if (newer) { toast(`${title} has what was changed in ${place.name}. It is version ${now} here.`, { icon: "check" }); return; }
      const done = row ? `${title} in ${place.name} has version ${row.source || how === "both" ? now : parcel.number} now.` : `${title} is in ${place.name} too.`;
      toast(put ? done : `${done} It could not be put in ${into?.name}.`, { icon: put ? "check" : "warn", action: "Open it there", onAction: () => { openAppIn(place.context, made); } });
    } catch (e) { setError(explain(e)); setBusy(false); }
  };

  const offWords = off && place ? `Builder is off in ${place.name}. Turn it on there to copy this app.` : "";
  const press = choice ? choice.press : place ? `Copy to ${place.name}` : "Copy";
  return (
    <Dialog title={`Copy ${parcel.name} to another workspace`} width={500} onClose={() => { if (!busy) close(); }}
      footer={<>
        {(off || wait) && <p class="muted" role="status" style={{ margin: 0, marginInlineEnd: "auto", fontSize: "var(--fs-sm)" }}>{offWords || wait}</p>}
        <Button disabled={busy} onClick={close}>Cancel</Button>
        {!off && (error && !there
          ? <Button kind="primary" onClick={() => { void look(); }}>Try again</Button>
          : <Button kind="primary" disabled={!there || busy || Boolean(wait)} busy={busy} onClick={() => { void run(); }}>{busy ? (row ? "Working…" : "Copying…") : press}</Button>)}
      </>}>
      <div class="cya">
        <div class="cya-app">{parcel.picture && <img src={parcel.picture} alt="" />}<span>{parcel.name}</span></div>
        <CarryWhere places={places} place={place} busy={busy} onPick={setPicked} />
        {said && (
          <fieldset class="cya-part" disabled={busy}>
            <legend>{said}</legend>
            {choices.length > 1 && (
              <div class="cya-rows">
                {choices.map((c) => <Radio key={c.how} name="carry-how" checked={c === choice} disabled={busy} label={c.label} {...(c.sub ? { sub: c.sub } : {})} onChange={() => setPicks(c.how)} />)}
              </div>
            )}
          </fieldset>
        )}
        {projects.length > 0 && <Select label="In a project" value={project} disabled={busy} options={[{ value: "", label: "None" }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} onChange={setProject} />}
        <div class="cya-lists">
          <CarryWords title={newer ? "Comes here" : "Goes along"} icon="check" rows={newer ? comesWords(newer, place?.name ?? "") : goesWords(parcel)} />
          <CarryWords title="Stays here" icon="minus" rows={staysWords(parcel)} />
        </div>
        <CarryNotes notes={notes} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
