// Copy an app to another workspace (Labs, docs/design/builder-carry.md). The shell draws this window, because Builder may not know which
// workspaces the person has. It says what goes and what stays, and nothing leaves this workspace before the press here. The other
// workspace's Builder keeps the copy (`builder.app.take.v1`), whether or not it is open.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, Radio, Select } from "@mini/kit";
import { api, explain, type ShellApp } from "../api/client";
import { BUILDER_APP, builderCarryRequest, openAppIn, type CarryRequest } from "../state/builderHook";
import { carryNotes, carryPlaces, COPIES, copyWords, goesWords, missingApps, readCopies, staysWords, TAKE, type CarryPlace, type CopyRow } from "../state/carryApp";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { addToProjectOf, projectsOf } from "../state/projectsStore";
import { activeContext, appById, contexts, toast } from "../state/store";
import "./carryApp.css";

/** With more workspaces than this, the list scrolls. */
const SCROLL_FROM = 6;

/** Asks the Builder of `place`. Throws what the host or Builder says. */
async function ask(place: CarryPlace, action: string, input: Record<string, unknown>): Promise<unknown> {
  const r = await api.invoke({ action, input, context: place.context });
  if (r.status === "pending") throw new Error("Mini asks you about this first. Answer it under Requests, then look there before you copy it again.");
  if (r.status !== "ok") throw new Error(r.error?.message ?? "Builder did not answer there.");
  return r.output;
}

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
  const [another, setAnother] = useState(false);
  const [project, setProject] = useState("");
  const asked = useRef(0);
  const close = () => { if (builderCarryRequest.peek() === request) builderCarryRequest.value = null; };

  // The app belongs to the workspace it was handed over from: when the window goes to another one, the question is over.
  const front = activeContext.value?.workspace;
  useEffect(() => { if (front !== from) close(); }, [front]);

  const look = async () => {
    const n = ++asked.current;
    setThere(null); setError(undefined); setAnother(false); setProject("");
    if (!place) return;
    try {
      await loadOtherApps(place.context);
      const known = otherApps(place.context);
      if (known.state !== "ready") throw new Error(`Mini couldn’t look at ${place.name}. Try again in a moment.`);
      const on = known.apps.some((a) => a.id === BUILDER_APP && a.enabled);
      const copies = on ? readCopies(await ask(place, COPIES, { workspace: from, app: parcel.project })) : [];
      if (asked.current === n) setThere({ apps: known.apps, copies });
    } catch (e) { if (asked.current === n) setError(explain(e)); }
  };
  useEffect(() => { void look(); return () => { asked.current++; }; }, [ws]);

  const off = there !== null && !there.apps.some((a) => a.id === BUILDER_APP && a.enabled);
  const copy = place && there ? copyWords(there.copies, parcel, place.name) : undefined;
  const onto = there && !copy?.same && !another ? there.copies[0] : undefined;
  const missing = there ? missingApps(parcel.uses, appById.value.values(), there.apps) : [];
  const notes = carryNotes(parcel, place, off ? [] : missing, Boolean(onto));
  const projects = ws && there && !off && !onto ? projectsOf(ws) : [];

  const run = async () => {
    if (busy || !place || !there || off) return;
    setBusy(true); setError(undefined);
    try {
      const { name, about, icon, header, html, number, version } = parcel;
      const out = await ask(place, TAKE, { from: { workspace: from, app: parcel.project, number, version }, name, about, ...(icon ? { icon } : {}), header, html, ...(onto ? { onto: onto.project } : {}) }) as { project?: unknown; name?: unknown } | null;
      if (typeof out?.project !== "string") throw new Error("Builder did not answer there.");
      const made = out.project, title = typeof out.name === "string" && out.name ? out.name : name;
      const into = projects.find((p) => p.id === project);
      const put = !into || addToProjectOf(place.context.workspace, into.id, { appId: BUILDER_APP, id: `app:${made}`, kind: "item", title, addedAt: Date.now() });
      close();
      const said = onto ? `${title} in ${place.name} has version ${number} now.` : `${title} is in ${place.name} too.`;
      toast(put ? said : `${said} It could not be put in ${into?.name}.`, { icon: put ? "check" : "warn", action: "Open it there", onAction: () => { openAppIn(place.context, made); } });
    } catch (e) { setError(explain(e)); setBusy(false); }
  };

  const offWords = place ? `Builder is off in ${place.name}. Turn it on there to copy this app.` : "";
  const press = onto ? `Bring it to version ${parcel.number}` : copy?.same ? "Make another copy" : place ? `Copy to ${place.name}` : "Copy";
  return (
    <Dialog title={`Copy ${parcel.name} to another workspace`} width={500} onClose={() => { if (!busy) close(); }}
      footer={<>
        {off && <p class="muted" role="status" style={{ margin: 0, marginInlineEnd: "auto", fontSize: "var(--fs-sm)" }}>{offWords}</p>}
        <Button disabled={busy} onClick={close}>Cancel</Button>
        {!off && (error && !there
          ? <Button kind="primary" onClick={() => { void look(); }}>Try again</Button>
          : <Button kind="primary" disabled={!there || busy} busy={busy} onClick={() => { void run(); }}>{busy ? "Copying…" : press}</Button>)}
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
        {!off && copy?.said && (
          <fieldset class="cya-part" disabled={busy}>
            <legend>{copy.said}</legend>
            {!copy.same && (
              <div class="cya-rows">
                <Radio name="carry-how" checked={!another} disabled={busy} label={`Bring that copy to version ${parcel.number}`} {...(copy.changed ? { sub: copy.changed } : {})} onChange={() => setAnother(false)} />
                <Radio name="carry-how" checked={another} disabled={busy} label="Make another copy" onChange={() => setAnother(true)} />
              </div>
            )}
          </fieldset>
        )}
        {projects.length > 0 && <Select label="In a project" value={project} disabled={busy} options={[{ value: "", label: "None" }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} onChange={setProject} />}
        <div class="cya-lists">
          <Words title="Goes along" icon="check" rows={goesWords(parcel)} />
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
