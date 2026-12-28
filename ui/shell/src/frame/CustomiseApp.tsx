// Customise an installed Builder app (`builder-source.json`) into a new editable draft in Builder —
// either in the person's personal workspace or in any team workspace they belong to. Whoever looks after a shared app now brings that
// very app into their Builder the same way (`carryOn`): not a copy, the same app with the same shared records.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { api, explain } from "../api/client";
import { BUILDER_APP, builderCustomiseRequest, type CustomiseRequest, noteHome, openAppIn } from "../state/builderHook";
import { TAKE } from "../state/carryApp";
import { sameContext } from "../state/contextSwitch";
import { customisePlaces, olderThan, parseInstalledSource, sha256Hex, sourceToTakeInput } from "../state/customiseApp";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { activeContext, appById, contexts, openCore, toast } from "../state/store";
import { askThere, CarryNotes, CarryWhere } from "./carryParts";

export function CustomiseApp({ request }: { request: CustomiseRequest }) {
  const here = activeContext.value;
  const places = customisePlaces(contexts.value, here);
  const [picked, setPicked] = useState("");
  // The same app goes on where the team is, unless somebody says otherwise: that is where they are looking at it.
  const first = request.carryOn && here ? places.find((p) => sameContext(p.context, here)) : undefined;
  const place = places.find((p) => p.context.workspace === picked) ?? first ?? places[0];
  const ws = place?.context.workspace;
  const isHere = Boolean(place && here && sameContext(place.context, here));
  const [thereOn, setThereOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const close = () => { if (builderCustomiseRequest.peek() === request) builderCustomiseRequest.value = null; };

  const look = async () => {
    const n = ++asked.current;
    setError(undefined);
    if (!place) { setThereOn(false); return; }
    if (isHere) {
      setThereOn(appById.peek().get(BUILDER_APP)?.enabled === true);
      return;
    }
    setThereOn(null);
    try {
      await loadOtherApps(place.context);
      const known = otherApps(place.context);
      if (known.state !== "ready") throw new Error(`Mini couldn’t look at ${place.name}. Try again in a moment.`);
      if (asked.current === n) setThereOn(known.apps.some((a) => a.id === BUILDER_APP && a.enabled));
    } catch (e) {
      if (asked.current === n) setError(explain(e));
    }
  };
  useEffect(() => { void look(); return () => { asked.current++; }; }, [ws, isHere]);

  const same = request.carryOn, have = appById.value.get(request.appId)?.version;
  // Going on from an older copy would undo what the newest version brought.
  const behind = Boolean(same?.newest && have && olderThan(have, same.newest));
  const off = thereOn === false;
  const notes = place?.team && !off && !same
    ? [`Only you see the new copy in ${place.name}, until you show it to the team.`]
    : [];

  const run = async () => {
    if (busy || !place || thereOn !== true) return;
    setBusy(true);
    setError(undefined);
    try {
      const raw = await api.appSource(request.appId);
      const source = parseInstalledSource(raw?.source);
      if (!source) throw new Error("This app’s editable source could not be read.");
      const sha = await sha256Hex(source.html);
      const out = await askThere(place, TAKE, sourceToTakeInput(source, sha, same ? { teamKey: raw.teamKey } : undefined)) as { project?: unknown; name?: unknown } | null;
      if (typeof out?.project !== "string" || !out.project) throw new Error(same ? "Builder did not open the app there." : "Builder did not create a copy there.");
      const title = typeof out.name === "string" && out.name.trim() ? out.name : source.name;
      close();
      if (same) noteHome(request.appId, place.context);
      openAppIn(place.context, out.project);
      const where = places.length > 1 ? ` in ${place.name}` : "";
      toast(same ? `${title} is in Builder${where}. What you send next reaches everyone who has it.` : `${title} is ready to customise${where}.`, { icon: "check" });
    } catch (e) {
      setError(explain(e));
      setBusy(false);
    }
  };

  const offWords = off && place ? `Builder is off in ${place.name}. Turn it on there ${same ? "first" : "to customise this app"}.` : "";
  const primaryLabel = same ? "Open in Builder" : places.length > 1 && place ? `Customise in ${place.name}` : "Customise in Builder";

  if (behind) {
    return (
      <Dialog title={`Update ${request.name} first`} width={460} onClose={close} footer={<>
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" onClick={() => { close(); openCore("library", "", { tab: "updates" }); }}>See the update</Button>
      </>}>
        <p style={{ margin: 0 }}>You have version {have}, and version {same?.newest} is out. Update your copy, then open it in Builder, so nothing in the newest version is lost.</p>
      </Dialog>
    );
  }

  return (
    <Dialog
      title={same ? `Open ${request.name} in Builder` : `Customise ${request.name} in Builder`}
      width={460}
      onClose={() => { if (!busy) close(); }}
      footer={<>
        {off && <p class="muted" role="status" style={{ margin: 0, marginInlineEnd: "auto", fontSize: "var(--fs-sm)" }}>{offWords}</p>}
        <Button disabled={busy} onClick={close}>Cancel</Button>
        {!off && (error && thereOn === null
          ? <Button kind="primary" onClick={() => { void look(); }}>Try again</Button>
          : <Button kind="primary" disabled={thereOn !== true || busy} busy={busy} onClick={() => { void run(); }}>{busy ? "Opening…" : primaryLabel}</Button>)}
      </>}>
      <div class="cya">
        <p style={{ margin: 0 }}>{same ? "You go on with the same app. Everyone keeps it, with the records they share, and gets what you send next as an update." : "Makes a new copy you can edit in Builder. The installed app and its data stay as they are."}</p>
        {places.length > 1 && <CarryWhere places={places} place={place} busy={busy} onPick={setPicked} />}
        <CarryNotes notes={notes} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
