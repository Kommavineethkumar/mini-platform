// Customise an installed Builder app (`builder-source.json`) into a new editable draft in Builder —
// either in the person's personal workspace or in any team workspace they belong to.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { api, explain } from "../api/client";
import { BUILDER_APP, builderCustomiseRequest, type CustomiseRequest, openAppIn } from "../state/builderHook";
import { TAKE } from "../state/carryApp";
import { sameContext } from "../state/contextSwitch";
import { customisePlaces, parseInstalledSource, sha256Hex, sourceToTakeInput } from "../state/customiseApp";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { activeContext, appById, contexts, toast } from "../state/store";
import { askThere, CarryNotes, CarryWhere } from "./carryParts";

export function CustomiseApp({ request }: { request: CustomiseRequest }) {
  const here = activeContext.value;
  const places = customisePlaces(contexts.value, here);
  const [picked, setPicked] = useState("");
  const place = places.find((p) => p.context.workspace === picked) ?? places[0];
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

  const off = thereOn === false;
  const notes = place?.team && !off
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
      const out = await askThere(place, TAKE, sourceToTakeInput(source, sha)) as { project?: unknown; name?: unknown } | null;
      if (typeof out?.project !== "string" || !out.project) throw new Error("Builder did not create a copy there.");
      const title = typeof out.name === "string" && out.name.trim() ? out.name : source.name;
      close();
      openAppIn(place.context, out.project);
      const where = places.length > 1 ? ` in ${place.name}` : "";
      toast(`${title} is ready to customise${where}.`, { icon: "check" });
    } catch (e) {
      setError(explain(e));
      setBusy(false);
    }
  };

  const offWords = off && place ? `Builder is off in ${place.name}. Turn it on there to customise this app.` : "";
  const primaryLabel = places.length > 1 && place ? `Customise in ${place.name}` : "Customise in Builder";

  return (
    <Dialog
      title={`Customise ${request.name} in Builder`}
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
        <p style={{ margin: 0 }}>Makes a new copy you can edit in Builder. The installed app and its data stay as they are.</p>
        {places.length > 1 && <CarryWhere places={places} place={place} busy={busy} onPick={setPicked} />}
        <CarryNotes notes={notes} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
