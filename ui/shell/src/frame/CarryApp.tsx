// Copy an app to another workspace (Labs, docs/design/builder-carry.md). The shell draws this window, because Builder may not know which
// workspaces the person has. It says what goes and what stays, and nothing leaves this workspace before the press here. The other
// workspace's Builder keeps the copy (`builder.app.take.v1`), whether or not it is open.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Context } from "@mini/types";
import { Button, Dialog, ErrorNote, Icon, Radio, Select } from "@mini/kit";
import { api, explain, type ShellApp } from "../api/client";
import { BUILDER_APP, builderCarryRequest, openAppIn, type CarryRequest } from "../state/builderHook";
import { carryNotes, carryPlaces, comesWords, COPIES, copyChoices, goesWords, knownTo, missingApps, missingWords, readCopies, staysWords, TAKE, type CarryParcel, type CopyRow, type How } from "../state/carryApp";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { addToProjectOf, projectsOf } from "../state/projectsStore";
import { activeContext, appById, contexts, toast } from "../state/store";
import { tellBuilderToLook } from "./carryBuilder";
import "./carryApp.css";

/** With more workspaces than this, the list scrolls. */
const SCROLL_FROM = 6;

/** Asks the Builder of a workspace. Throws what the host or Builder says. */
async function ask(context: Context, action: string, input: Record<string, unknown>): Promise<unknown> {
  const r = await api.invoke({ action, input, context });
  if (r.status === "pending") throw new Error("Mini asks you about this first. Answer it under Requests, then look at the app before you try again.");
  if (r.status !== "ok") throw new Error(r.error?.message ?? "Builder did not answer there.");
  return r.output;
}

/** The app, as the Builder that takes it wants it: `from` says where it comes from, and `known` what it has of the other one. */
const given = ({ project, name, about, icon, header, html, number, version }: CarryParcel, workspace: string, known: object): Record<string, unknown> =>
  ({ from: { workspace, app: project, number, version }, name, about, ...(icon ? { icon } : {}), header, html, ...known });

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
      const copies = on ? readCopies(await ask(place.context, COPIES, {
        workspace: from, app: parcel.project, version: parcel.version, header: parcel.header, html: parcel.html, ...knownTo(parcel, place.context.workspace), ...(parcel.origin?.workspace === place.context.workspace ? { origin: parcel.origin.app } : {}),
      })) : [];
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
      const out = await (newer && here
        ? ask(here, TAKE, { ...given(newer, place.context.workspace, knownTo(newer, from)), onto: parcel.project, origin: parcel.project, at: parcel.version })
        : ask(place.context, TAKE, {
          ...given(parcel, from, knownTo(parcel, place.context.workspace)),
          ...(row ? { onto: row.project, ...(row.source ? { origin: row.project } : {}), ...(row.at ? { at: row.at } : {}), ...(how === "both" ? { both: true } : {}) } : {}),
        })) as { project?: unknown; name?: unknown; number?: unknown } | null;
      if (typeof out?.project !== "string") throw new Error("Builder did not answer there.");
      const made = out.project, title = typeof out.name === "string" && out.name ? out.name : parcel.name, now = typeof out.number === "number" ? out.number : parcel.number;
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
        {places.length > 1 ? (
          <fieldset class="cya-part" disabled={busy}>
            <legend>Where</legend>
            <div class={`cya-rows${places.length > SCROLL_FROM ? " long" : ""}`}>
              {places.map((p) => <Radio key={p.context.workspace} name="carry-where" checked={p === place} disabled={busy} label={p.name} sub={p.whose} onChange={() => setPicked(p.context.workspace)} />)}
            </div>
          </fieldset>
        ) : place ? (
          <div><h3 class="cya-h">Where</h3><p>{place.name}<span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{place.whose}</span></p></div>
        ) : <p>You have no other workspace now.</p>}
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
          <Words title={newer ? "Comes here" : "Goes along"} icon="check" rows={newer ? comesWords(newer, place?.name ?? "") : goesWords(parcel)} />
          <Words title="Stays here" icon="minus" rows={staysWords(parcel)} />
        </div>
        {notes.length > 0 && <div class="cya-notes">{notes.map((n) => <p key={n}>{n}</p>)}</div>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

function Words({ title, icon, rows }: { title: string; icon: string; rows: readonly string[] }) {
  return <div><h3 class="cya-h">{title}</h3><ul>{rows.map((r) => <li key={r}><Icon name={icon} size={14} /><span>{r}</span></li>)}</ul></div>;
}
