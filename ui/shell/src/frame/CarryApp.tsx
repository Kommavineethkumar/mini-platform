// Move or copy an app to another workspace (docs/design/builder-carry.md). The shell draws this window, because Builder may not know which
// workspaces the person has. It says who will see it, what goes and what stays, and nothing leaves this workspace before the press here.
// The other workspace's Builder keeps the app (`builder.app.take.v1`), whether or not it is open. The steps and Undo are carryMove.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Radio, Select } from "@mini/kit";
import { newMoveToken } from "@mini/types/moveWork";
import { explain, type ShellApp } from "../api/client";
import { BUILDER_APP, builderCarryRequest, openAppIn, type CarryRequest } from "../state/builderHook";
import { carryNotes, carryPlaces, comesWords, copyChoices, copyOnly, goesWords, knownTo, missingApps, missingWords, moveWords, sameThere, staysWords, type CopyRow, type How } from "../state/carryApp";
import { sameContext } from "../state/contextSwitch";
import { audienceWords, bothWords, doneWords } from "../state/moveWork";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { addToProjectOf, projectsOf, takeFromProjectOf } from "../state/projectsStore";
import { activeContext, appById, contexts, toast } from "../state/store";
import { tellBuilderToLook } from "./carryBuilder";
import { carryApp, undoCarry } from "./carryMove";
import { CarryNotes, CarryWhere, CarryWords, copiesThere, given, takeWith } from "./carryParts";
import { mayMove, stayNow, stayWhy } from "./moveWorkFrames";

/** What is known of the chosen workspace, read when it is chosen. */
type There = { apps: ShellApp[]; copies: CopyRow[]; /** Why what is new there can't come here. */ held?: string };

export function CarryApp({ request }: { request: CarryRequest }) {
  const { parcel, from } = request;
  const places = carryPlaces(contexts.value, from);
  const [picked, setPicked] = useState("");
  const place = places.find((p) => p.context.workspace === picked) ?? (places.length === 1 ? places[0] : undefined);
  const ws = place?.context.workspace;
  const [there, setThere] = useState<There | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<"copy" | "move" | null>(null);
  const [may] = useState(() => mayMove(from));
  // Why nothing may leave this workspace: null when it may, undefined while Mini looks at what the organisation allows.
  const [no, setNo] = useState<string | null | undefined>(() => stayNow(may));
  useEffect(() => { if (no === undefined) void stayWhy(from).then(setNo); }, []);
  const [picks, setPicks] = useState<How | undefined>();
  const [project, setProject] = useState("");
  const asked = useRef(0), pressed = useRef<Record<string, string>>({});
  const close = () => { if (builderCarryRequest.peek() === request) builderCarryRequest.value = null; };

  // The app belongs to the workspace it was handed over from: when the window goes to another one, the question is over.
  const front = activeContext.value?.workspace;
  useEffect(() => { if (front !== from) close(); }, [front]);

  const look = async () => {
    const n = ++asked.current;
    setThere(null); setError(undefined); setPicks(undefined); setProject(""); pressed.current = {};
    if (!place) return;
    try {
      await loadOtherApps(place.context);
      const known = otherApps(place.context);
      if (known.state !== "ready") throw new Error(`Mini couldn’t look at ${place.name}. Try again in a moment.`);
      const on = known.apps.some((a) => a.id === BUILDER_APP && a.enabled);
      const copies = on ? await copiesThere(place, from, parcel, true) : [];
      // What is new there comes here only as an app may be taken out of that workspace.
      const held = copies[0]?.newer ? await stayWhy(place.context.workspace, place.name) : null;
      if (asked.current === n) setThere({ apps: known.apps, copies, ...(held ? { held } : {}) });
    } catch (e) { if (asked.current === n) setError(explain(e)); }
  };
  useEffect(() => { void look(); return () => { asked.current++; }; }, [ws]);

  const off = there !== null && !there.apps.some((a) => a.id === BUILDER_APP && a.enabled);
  const { said, choices: every } = copyChoices(there && !off ? there.copies : [], parcel, place?.name ?? ""), choices = there?.held ? every.filter((c) => c.how !== "fetch") : every;
  // Where only the other one is newer and stays there, Mini would not put this one over it.
  const choice = choices.find((c) => c.how === picks) ?? (there?.held ? choices.at(-1) : choices[0]), how = choice?.how ?? "another";
  const row = how === "another" ? undefined : there?.copies[0], newer = how === "fetch" ? row?.newer : undefined;
  const missing = there && !newer ? missingApps(parcel.uses, appById.value.values(), there.apps) : [];
  const notes = newer ? [missingWords(missingApps(newer.uses, there?.apps ?? [], [...appById.value.values()]), "this workspace")].filter(Boolean) : carryNotes(parcel, place, off ? [] : missing, Boolean(row));
  const projects = ws && there && !off && !row ? projectsOf(ws) : [];
  const wait = newer && parcel.busy ? "Builder is still making a change to this app. Come back when that is done." : "";

  // Said of the app itself first: the title and the button do not come and go with the workspace that is picked.
  const onto = how === "another" ? undefined : row, goesTo = (w: string | undefined) => !w || Boolean(may?.to.some((p) => p.context.workspace === w));
  const still = parcel.busy ? "Builder is still making a change to this app, so it can only be copied now. Come back when that is done to move it." : "";
  const reason = (name: string, mayMove: boolean, there?: CopyRow) => (may ? still || copyOnly(parcel, may.from, { name, mayMove }, there) : "");
  const never = reason("another workspace", Boolean(may?.to.length)), only = place ? reason(place.name, goesTo(ws), onto) : never;
  // The one there that has this version takes this one's place, so that a move makes no second copy of it.
  const twin = sameThere(there?.copies ?? [], parcel), same = twin && !(twin.inMini && parcel.inMini) ? twin : undefined;

  const run = async (move: boolean) => {
    if (busy || no !== null || !place || !there || off || wait || (move && only)) return;
    const now = mayMove(from), to = now?.to.find((p) => sameContext(p.context, place.context));
    if (!now || (move && !to)) { setError(`${place.name} can’t take it now. Choose another workspace.`); return; }
    setBusy(move ? "move" : "copy"); setError(undefined);
    try {
      if (newer) {
        const here = activeContext.peek();
        if (!here) throw new Error("Mini couldn’t read which workspace this is. Try again in a moment.");
        const held = await stayWhy(place.context.workspace, place.name);
        if (builderCarryRequest.peek() !== request) return;
        if (held) { setThere({ ...there, held }); setPicks(undefined); setBusy(null); return; }
        const { title, number } = await takeWith({ context: here }, parcel, { ...given(newer, place.context.workspace, knownTo(newer, from)), onto: parcel.project, origin: parcel.project, at: parcel.version });
        close();
        tellBuilderToLook();
        toast(`${title} has what was changed in ${place.name}. It is version ${number} here.`, { icon: "check" });
        return;
      }
      const uses = move && how === "another" ? same : undefined, way = `${how}${uses ? "=" : ""}`, token = pressed.current[way] ?? newMoveToken();
      pressed.current[way] = token;
      const went = await carryApp(place, now.from.context, parcel, { move, token, both: how === "both", ...(onto ? { row: onto } : uses ? { there: uses } : { another: Boolean(row) }) });
      const { made, title } = went, into = projects.find((p) => p.id === project), item = { appId: BUILDER_APP, id: `app:${made}` };
      const put = !into || addToProjectOf(place.context.workspace, into.id, { ...item, kind: "item", title, addedAt: Date.now() });
      close();
      if (onto) tellBuilderToLook();
      const half = move && !went.left;
      const done = half ? bothWords(title, place.name, went.why ?? "") : move ? doneWords(title, place.name, true)
        : onto ? `${title} in ${place.name} has version ${onto.source || onto.away || how === "both" ? went.number : parcel.number} now.` : `${title} is in ${place.name} too.`;
      toast(put ? done : `${done} It could not be put in ${into?.name}.`, {
        icon: half || !put ? "warn" : move ? "move" : "check", private: true, ttl: 12_000, action: "Undo", undo: true,
        onAction: () => { void undoCarry(place, now.from.context, parcel, went, place.name).then((words) => {
          if (words) toast(words, { icon: "warn", private: true }); else if (into && put) takeFromProjectOf(place.context.workspace, into.id, item);
        }); },
        second: { label: "Open it there", run: () => { openAppIn(place.context, made); } },
      });
    } catch (e) { setError(explain(e)); setBusy(null); }
  };

  const offWords = off && place ? `Builder is off in ${place.name}. Turn it on there to ${never ? "copy" : "move or copy"} this app.` : "";
  const press = choice ? choice.press : place ? `Copy to ${place.name}` : "Copy";
  const title = `${never || !may ? "Copy" : "Move or copy"} ${parcel.name} to another workspace`;
  if (no) return <Dialog title={title} width={500} onClose={close} footer={<Button kind="primary" onClick={close}>Close</Button>}><p style={{ margin: 0 }}>{no}</p></Dialog>;
  const ready = Boolean(there) && no === null && !busy && !wait, mayPress = !only && !newer;
  return (
    <Dialog title={title} width={500} onClose={() => { if (!busy) close(); }}
      footer={<>
        {(off || wait) && <p class="muted" role="status" style={{ margin: 0, marginInlineEnd: "auto", fontSize: "var(--fs-sm)" }}>{offWords || wait}</p>}
        <Button disabled={Boolean(busy)} onClick={close}>Cancel</Button>
        {!off && (error && !there
          ? <Button kind="primary" onClick={() => { void look(); }}>Try again</Button>
          : <>
            <Button kind={mayPress ? undefined : "primary"} disabled={!ready} busy={busy === "copy"} onClick={() => { void run(false); }}>{busy === "copy" ? (onto || newer ? "Working…" : "Copying…") : press}</Button>
            {mayPress && <Button kind="primary" disabled={!ready} busy={busy === "move"} onClick={() => { void run(true); }}>{busy === "move" ? "Moving…" : "Move"}</Button>}
          </>)}
      </>}>
      <div class="cya">
        <div class="cya-app">{parcel.picture && <img src={parcel.picture} alt="" />}<span>{parcel.name}</span></div>
        <CarryWhere places={places} place={place} busy={Boolean(busy)} onPick={setPicked} />
        {said && (
          <fieldset class="cya-part" disabled={Boolean(busy)}>
            <legend>{said}</legend>
            {there?.held && <p style={{ margin: 0 }}>{there.held}</p>}
            {choices.length > 1 && (
              <div class="cya-rows">
                {choices.map((c) => <Radio key={c.how} name="carry-how" checked={c === choice} disabled={Boolean(busy)} label={c.label} {...(c.sub ? { sub: c.sub } : {})} onChange={() => setPicks(c.how)} />)}
              </div>
            )}
          </fieldset>
        )}
        {place && !newer && !onto && !off && <div><h3 class="cya-h">Who can see it there</h3><p>{audienceWords(place).me}</p></div>}
        {projects.length > 0 && <Select label="In a project" value={project} disabled={Boolean(busy)} options={[{ value: "", label: "None" }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} onChange={setProject} />}
        <div class="cya-lists">
          <CarryWords title={newer ? "Comes here" : "Goes along"} icon="check" rows={newer ? comesWords(newer, place?.name ?? "") : goesWords(parcel)} />
          <CarryWords title="Stays here" icon="minus" rows={staysWords(parcel)} />
        </div>
        <CarryNotes notes={[...notes, ...(newer || off ? [] : only ? [only] : place && there ? moveWords(parcel, how === "another" && Boolean(same), place.name) : [])]} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
