// Make a copy of an installed Builder app (`builder-source.json`): an app of its own in Builder, in any workspace the person has, to
// change or to give to another team, with or without its records (state/copyRecords.ts, docs/design/builder-carry.md). Whoever looks
// after a shared app now brings that very app into their Builder the same way (`carryOn`): not a copy, the same app with the same shared
// records.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Radio } from "@mini/kit";
import { api, explain } from "../api/client";
import { BUILDER_APP, builderCustomiseRequest, type CustomiseRequest, noteHome, openAppIn } from "../state/builderHook";
import { listed, TAKE } from "../state/carryApp";
import { sameContext } from "../state/contextSwitch";
import { customisePlaces, olderThan, parseInstalledSource, sha256Hex, sourceToTakeInput } from "../state/customiseApp";
import { keepsRecords, filesIn, namedIn, recordCount, recordsInput, recordsStay, recordWords } from "../state/copyRecords";
import { loadOtherApps, otherApps } from "../state/otherWorkspace";
import { activeContext, appById, contexts, openCore, toast } from "../state/store";
import { askThere, CarryNotes, CarryWhere, CarryWords } from "./carryParts";
import { useCopyRecords } from "./useCopyRecords";

export function CustomiseApp({ request }: { request: CustomiseRequest }) {
  const here = activeContext.value;
  const places = customisePlaces(contexts.value, here);
  const [picked, setPicked] = useState("");
  // The same app goes on where the team is, unless somebody says otherwise: that is where they are looking at it.
  // A copy is most often for another team: one of the same organisation, else the first place that is not this one.
  const elsewhere = here ? places.filter((p) => !sameContext(p.context, here)) : [];
  const first = request.carryOn
    ? places.find((p) => here && sameContext(p.context, here))
    : elsewhere.find((p) => here?.org && p.context.org === here.org && p.context.account === here.account) ?? elsewhere[0];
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
  const keeps = !same && keepsRecords(appById.value.get(request.appId)?.manifest.actions);
  const { records, names, exportOff, read } = useCopyRecords(same ? null : request.appId, keeps);
  const [wanted, setWanted] = useState(false);
  const stay = keeps ? recordsStay(records, here ?? null, place, exportOff) : "";
  const taking = wanted && !stay && records?.state === "ready" ? records : undefined;
  const files = taking ? filesIn(taking) : 0;
  const teamHere = Boolean(here?.org);
  const notes = same || off || !place ? [] : [
    ...(place.team && !isHere ? [`Only you see the copy${taking ? " and its records" : ""} in ${place.name}, until you share it there.`] : []),
    ...(taking ? ["The records go into the copy when you add it to Mini from Builder."] : []),
    ...(names.length ? [`The app itself names ${listed(names.slice(0, 3))}${names.length > 3 ? " and others" : ""}. You can change that in Builder.`] : []),
  ];

  const run = async () => {
    if (busy || !place || thereOn !== true) return;
    setBusy(true);
    setError(undefined);
    try {
      const raw = await api.appSource(request.appId);
      const source = parseInstalledSource(raw?.source);
      if (!source) throw new Error("This app’s editable source could not be read.");
      const sha = await sha256Hex(source.html), input = sourceToTakeInput(source, sha, same ? { teamKey: raw.teamKey } : undefined);
      // Beside the app it was made from, the copy has a name of its own.
      if (!same && isHere) input.name = `${source.name} copy`;
      if (taking && here) {
        // What was counted when the window opened may have changed, and so may what this person sees.
        const now = await read(), no = now.records.state === "ready" && !recordCount(now.records) ? "" : recordsStay(now.records, here, place, now.exportOff);
        if (no || now.records.state !== "ready") throw new Error(`Nothing was copied. ${no}`);
        input.records = recordsInput(now.records, here);
      }
      const out = await askThere(place, TAKE, input) as { project?: unknown; name?: unknown; records?: { odd?: unknown } } | null;
      if (typeof out?.project !== "string" || !out.project) throw new Error(same ? "Builder did not open the app there." : "Builder did not create a copy there.");
      const title = typeof out.name === "string" && out.name.trim() ? out.name : source.name;
      close();
      if (same) noteHome(request.appId, place.context);
      openAppIn(place.context, out.project);
      const where = places.length > 1 ? ` in ${place.name}` : "";
      toast(same ? `${title} is in Builder${where}. What you send next reaches everyone who has it.` : `${title} is in Builder${where}, ready to change.${taking && out.records?.odd ? " Some values that no longer fit it were left out." : ""}`, { icon: "check" });
    } catch (e) {
      setError(explain(e));
      setBusy(false);
    }
  };

  const offWords = off && place ? `Builder is off in ${place.name}. Turn it on there ${same ? "first" : "to customise this app"}.` : "";
  const primaryLabel = same ? "Open in Builder" : places.length > 1 && place && !isHere ? `Copy to ${place.name}` : "Make a copy";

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
      title={same ? `Open ${request.name} in Builder` : `Make a copy of ${request.name}`}
      width={same ? 460 : 500}
      onClose={() => { if (!busy) close(); }}
      footer={<>
        {off && <p class="muted" role="status" style={{ margin: 0, marginInlineEnd: "auto", fontSize: "var(--fs-sm)" }}>{offWords}</p>}
        <Button disabled={busy} onClick={close}>Cancel</Button>
        {!off && (error && thereOn === null
          ? <Button kind="primary" onClick={() => { void look(); }}>Try again</Button>
          : <Button kind="primary" disabled={thereOn !== true || busy} busy={busy} onClick={() => { void run(); }}>{busy ? (same ? "Opening…" : "Copying…") : primaryLabel}</Button>)}
      </>}>
      <div class="cya">
        <p style={{ margin: 0 }}>{same ? "You go on with the same app. Everyone keeps it, with the records they share, and gets what you send next as an update." : "The copy is an app of its own. Changes in one never reach the other."}</p>
        {places.length > 1 && <CarryWhere places={places} place={place} busy={busy} onPick={setPicked} />}
        {keeps && (
          <fieldset class="cya-part" disabled={busy}>
            <legend>Records</legend>
            <div class="cya-rows">
              <Radio name="copy-records" checked={!taking} disabled={busy} label="Without its records" onChange={() => setWanted(false)} />
              <Radio name="copy-records" checked={Boolean(taking)} disabled={busy || !records || Boolean(stay)} label="With its records" sub={!records ? "Looking…" : stay || (records.state === "ready" ? recordCount(records) : "")} onChange={() => setWanted(true)} />
              {records?.state === "failed" && <div><Button size="sm" disabled={busy} onClick={() => { void read(); }}>Look again</Button></div>}
            </div>
          </fieldset>
        )}
        {!same && (
          <div class="cya-lists">
            <CarryWords title="Goes along" icon="check" rows={[`The app as it is now${have ? `, version ${have}` : ""}, with its name, icon and words`, ...(taking ? recordWords(taking) : [])]} />
            <CarryWords title="Stays here" icon="minus" rows={[
              ...(keeps && !taking ? ["All its records"] : []), ...(taking ? ["Who added each record, and when"] : []),
              ...(files ? [`${files.toLocaleString()} ${files === 1 ? "file" : "files"} in the records`] : []),
              ...(keeps ? ["Comments, reports and saved lists"] : []), ...(teamHere ? ["Who has the app, and who can do what"] : ["The app you copy, as it is"]),
            ]} />
          </div>
        )}
        <CarryNotes notes={notes} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
