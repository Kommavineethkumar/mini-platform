// Share an app a person made (docs/design/builder-share.md). One window, whatever the app's state: who gets it, what they get, and
// what is shared now. The app and its records are different things, and the window says which one goes. Builder asks for it with the
// package; the shell shows it, so an app cannot share itself: nothing leaves before the person's press here.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Avatar, Banner, Button, Checkbox, Dialog, EmptyPanel, ErrorNote, Field, LinkButton, Radio, Select, useMakesRoom, VibeLines } from "@mini/kit";
import { explain } from "../../api/client";
import { openMadeApp, runMadeCommand } from "../../frame/madeCommands";
import { builderInstalled, fixVibeInBuilder, hasLocalHome, renameToShare, tellBuilderSent } from "../../state/builderHook";
import { appById, openView } from "../../state/store";
import { fold } from "../../state/toldApart";
import { focusIsLost, useKeepPlaceInDialog } from "../common/keepPlace";
import { SaidWhenSettled } from "../common/said";
import { Loading } from "../common/ui";
import { audience, canChoosePeople, fileName, fingerprint, keepsRecords, names, nameTaken, ownPlaces, peopleIn, readShare, shareApp, sharePlaces, stopKeeping, stopSharing, takeBack, type Member, type NameTaken, type SharedPackage, type SharePlace, type ShareState } from "./shareModel";
import type { VibeResult } from "@mini/types/vibe";
import { openKeep } from "./KeepLine";
import { keepingOf, type Keeping } from "./keepModel";
import { checkPackage, myWord, type PlaceAsks, placeAsks, whoLooks } from "./vibeModel";
import "./share.css";

/** With more people than this, the list has a search. */
const SEARCH_FROM = 8;

type Shown = { kind: "form" } | { kind: "file" } | { kind: "stop" } | { kind: "mine" } | { kind: "done"; title: string; line: string; all?: boolean };

/** Gives the person the package as a file. */
function save(name: string, base64: string) {
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ShareApp(props: { pkg: SharedPackage; tree: ContextsTree | null | undefined; onClose: () => void; toast: (text: string) => void }) {
  const { pkg, onClose } = props;
  const places = useMemo(() => sharePlaces(props.tree), [props.tree]);
  const [at, setAt] = useState("");
  const place = places.find((p) => p.key === at) ?? places[0];
  const [shown, setShown] = useState<Shown>({ kind: place ? "form" : "file" });
  if (shown.kind === "done") {
    // The page shows what the workspace on screen has.
    return <Dialog title={shown.title} width={460} onClose={onClose} footer={<>{shown.all && <Button onClick={() => { onClose(); runMadeCommand("made.all"); }}>See your team’s apps</Button>}<Button kind="primary" onClick={onClose}>Done</Button></>}><p class="sha-line" role="status">{shown.line}</p></Dialog>;
  }
  const own = ownPlaces(props.tree), mine = own.length ? () => setShown({ kind: "mine" }) : undefined;
  if (shown.kind === "mine" && own.length) return <ForMe pkg={pkg} places={own} onBack={() => setShown({ kind: place ? "form" : "file" })} onClose={onClose} />;
  if (shown.kind === "file" || !place) return <AsFile pkg={pkg} place={place} onMine={place ? undefined : mine} onBack={place ? () => setShown({ kind: "form" }) : undefined} onClose={onClose} />;
  return <InPlace key={place.key} {...props} place={place} places={places} onPlace={setAt} stopping={shown.kind === "stop"} show={setShown} onMine={mine} />;
}

function InPlace({ pkg, tree, place, places, onPlace, stopping, show, onMine, onClose, toast }: {
  pkg: SharedPackage; tree: ContextsTree | null | undefined; place: SharePlace; places: SharePlace[]; onPlace: (key: string) => void;
  stopping: boolean; show: (s: Shown) => void; onMine?: () => void; onClose: () => void; toast: (text: string) => void;
}) {
  const [read, setRead] = useState<{ state: ShareState; people: Member[]; choose: boolean; alone: boolean; asks: PlaceAsks; keeping?: Keeping; taken?: NameTaken } | undefined>();
  // The vibe check, where the place asks for one: what it found, or null while the app is read.
  const [vibe, setVibe] = useState<VibeResult | null | undefined>();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [some, setSome] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [records, setRecords] = useState(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  // "Only people I choose" brings the people under it, and the window grows around them.
  const audienceBox = useRef<HTMLDivElement>(null);
  useMakesRoom(audienceBox, read && some ? "people" : "", ":scope > .sha-people");

  const look = async () => {
    setVibe(null);
    const got = await checkPackage(pkg, place).catch((e): VibeResult => ({ verdict: "unchecked", style: { id: "", name: "" }, items: [], reason: explain(e) }));
    if (live.current) setVibe(got);
  };
  const keptAt = { account: place.account, org: place.org, packageId: pkg.appId };
  const load = async () => {
    setError(undefined);
    try {
      const [state, { people, alone }, choose, asks, keeping, taken] = await Promise.all([readShare(pkg.appId, place), peopleIn(place), canChoosePeople(place), placeAsks(place), keepingOf(keptAt), nameTaken(pkg, place)]);
      if (!live.current) return;
      setRead({ state, people, choose, alone, asks, keeping, taken });
      // A version that people here have already had its check, so it is not read again.
      if (people.length && state.live?.version !== pkg.version && myWord(asks)) void look();
      if (state.live) tellBuilderSent(pkg.appId, state.live.version, "shared");
      if (state.waiting) tellBuilderSent(pkg.appId, state.waiting.version, "asked");
      // The form starts from what is so now: the people it is shared with, or was last asked for.
      const now = (state.waiting ?? state.live ?? state.sentBack)?.people;
      if (now) { setSome(true); setPicked(new Set(now.map((p) => p.id))); }
    } catch (e) { if (live.current) setError(explain(e)); }
  };
  useEffect(() => { void load(); }, []);
  // "Take it back" and "Try again" go with their own press, and every button is off while the Portal answers.
  useKeepPlaceInDialog(".sha-dialog");
  // Try again left the keyboard on Cancel, the one button there was: what it brought starts at the top.
  const again = useRef(false);
  useLayoutEffect(() => {
    if (!read || !again.current) return;
    again.current = false;
    const box = document.querySelector(".sha-dialog:not([data-exit])");
    if (focusIsLost() || document.activeElement?.closest(".sha-dialog .df")) box?.querySelector<HTMLElement>(".db button:not([disabled]), .db select, .db input:checked, .db input")?.focus();
  }, [read]);

  const run = async (act: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { await act(); } catch (e) { if (live.current) setError(explain(e)); } finally { if (live.current) setBusy(false); }
  };

  // The person's own copy, where its records are. Only the workspace that is open can be asked to share them.
  const own = appById.value.get(pkg.appId);
  const canRecords = Boolean(own?.enabled) && keepsRecords(own?.manifest) && tree?.active?.workspace === place.workspace;
  const title = `Share ${pkg.name}`;

  if (!read) {
    return (
      <Dialog class="sha-dialog" title={title} width={500} onClose={onClose} footer={<>
        <Button onClick={onClose}>Cancel</Button>
        {error && <Button kind="primary" onClick={() => { again.current = true; void load(); }}>Try again</Button>}
      </>}>
        {error ? <ErrorNote error={error} /> : <Loading rows={3} />}
      </Dialog>
    );
  }
  const { state, people, choose, asks, keeping } = read;
  // The app changed hands or was retired since: no version of it goes out from here. A copy of it can still be sent as a file.
  if (keeping && (keeping.retired || !keeping.isOwner)) {
    const { retired, owner } = keeping, about = () => { onClose(); openKeep(keptAt, pkg.name); };
    return (
      <Dialog class="sha-dialog" title={retired ? `${pkg.name} is retired` : owner.here ? `${owner.name} looks after ${pkg.name} now` : `${owner.name} looked after ${pkg.name}, and has left`} width={460} onClose={onClose} footer={<>
        <span class="sha-outside"><Button kind="ghost" onClick={() => show({ kind: "file" })}>Send as a file</Button></span>
        <Button onClick={onClose}>Close</Button>
        {(retired ? keeping.can.bringBack : keeping.can.handOver || keeping.can.take) && <Button kind="primary" onClick={about}>{retired ? "Bring it back…" : "Choose who does…"}</Button>}
      </>}>
        <p class="sha-line">{retired ? `${retired.by.name} retired it, so no new versions go out. People who have it keep it, with its records.`
          : owner.here ? `They send the next versions. Tell ${owner.name} what you changed, or ask them to hand it to you.`
          : "Nobody sends its next versions now. An admin chooses who looks after it."}</p>
      </Dialog>
    );
  }
  const { live: out, waiting, sentBack } = state;
  const chosen = people.filter((p) => picked.has(p.id));

  if (stopping) {
    return (
      <Dialog class="sha-dialog" title={`Stop sharing ${pkg.name}?`} width={460} onClose={onClose} footer={<>
        <Button onClick={() => show({ kind: "form" })} disabled={busy}>Back</Button>
        <Button kind="danger" disabled={busy} onClick={() => void run(async () => {
          const others = await stopSharing(pkg.appId, place, state);
          show({ kind: "done", title: "Sharing stopped", line: others.length ? `You no longer share ${pkg.name}. ${others.join(" and ")} still shares it in ${place.name}.` : `Nobody new can add ${pkg.name} in ${place.name}, and no new versions go out.` });
        })}>{busy ? "Stopping…" : "Stop sharing"}</Button>
      </>}>
        <ul class="sha-list mini-settle-sm">
          <li>Nobody new can add it, and new versions are not sent.</li>
          <li>People who added it keep their copy, with their own records.</li>
          {canRecords && <li>Records you share in the app stay shared until you stop that in the app itself.</li>}
        </ul>
        <ErrorNote error={error} />
      </Dialog>
    );
  }

  const same = out?.version === pkg.version;
  // Somebody else looks first where the place wants that, also at an app that the person could share alone.
  const checked = asks.check.mode !== "off" && !same, others = checked && !myWord(asks), alone = read.alone && !others;
  const unlooked = checked && !others && vibe === null, off = checked && Boolean(vibe) && vibe?.verdict !== "clear";
  const wanted = some ? chosen.map((p) => p.id).sort() : null;
  const told = out?.people?.map((p) => p.id).sort() ?? null;
  const audienceSame = Boolean(out) && JSON.stringify(wanted) === JSON.stringify(told);
  // Nothing to press when the people and the version are what is out already.
  const nothingNew = Boolean(out) && same && audienceSame;
  // Where only apps that pass are shared, what the check found is put right first: there is no way past it, for an admin either.
  const must = checked && asks.check.mustPass === true, stuck = must && off && (!others || vibe?.verdict === "look");
  // A bot sent this very version back: it would only do so again.
  const back = must && !waiting && sentBack?.failed && sentBack.version === pkg.version && vibe?.verdict !== "clear";
  const fixes = ((stuck && vibe?.verdict === "look") || back) && builderInstalled();
  const fix = () => { if (fixVibeInBuilder(pkg.appId)) onClose(); };
  const primary = busy ? (alone ? "Sharing…" : "Asking…") : !alone ? (out || waiting ? "Ask again" : "Ask to share") : off && !others && !must ? "Share anyway" : !out ? "Share" : audienceSame ? "Send this version" : "Change who has it";

  // Asked for under this name already: the person knew then.
  const twice = waiting?.version === pkg.version ? undefined : read.taken;
  const minis = !twice && !out && !waiting && [...appById.value.values()].some((a) => a.firstParty && a.id !== pkg.appId && fold(a.manifest.name) === fold(pkg.name));
  const onScreen = tree?.active?.workspace === place.workspace;
  const rename = () => { if (renameToShare(pkg.appId)) onClose(); };
  const seeTaken = () => { onClose(); if (twice?.count === 1) openMadeApp(twice.id); else runMadeCommand("made.all"); };

  const share = () => run(async () => {
    const sha256 = pkg.sha256 ?? await fingerprint(pkg.base64);
    const came = await shareApp({ ...pkg, sha256 }, place, wanted, state, checked && vibe ? { result: vibe, confirmed: true, ...(off && note.trim() ? { note: note.trim() } : {}) } : undefined);
    tellBuilderSent(pkg.appId, pkg.version, came);
    const who = wanted ? chosen : null;
    const line = came === "asked"
      ? others ? `${whoLooks(asks, place)} You hear of it in the inbox.` : `An admin of ${place.workspaceName} says yes or no first. You both see it in the inbox.`
      : out && audienceSame ? "People who added it are offered this version as an update."
      : `${who ? (who.length === 1 ? `${names(who)} finds` : `${audience(who, place)} find`) : `Everyone in ${place.name} finds`} it in the inbox and the Library, and can add it from there.`;
    if (records && canRecords) {
      toast(came === "asked" ? "Asked an admin" : `Shared with ${audience(who, place)}`);
      onClose();
      openView({ appId: pkg.appId, params: { shareRecords: Date.now() } });
      return;
    }
    show({ kind: "done", title: came === "asked" ? (others && asks.check.mode === "bot" ? `Waiting for ${asks.check.botName || "the bot"}` : "Waiting for an admin") : out && audienceSame ? "New version sent" : `Shared with ${audience(who, place)}`, line, all: came !== "asked" && onScreen });
  });

  const q = query.trim().toLowerCase();
  const listed = q ? people.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(q)) : people;
  const toggle = (id: string, on: boolean) => setPicked((all) => { const next = new Set(all); if (on) next.add(id); else next.delete(id); return next; });

  return (
    <Dialog class="sha-dialog" title={title} width={500} onClose={onClose} footer={<>
      <span class="sha-outside"><Button kind="ghost" onClick={() => show({ kind: "file" })} disabled={busy}>Send as a file</Button></span>
      {out ? <Button onClick={() => show({ kind: "stop" })} disabled={busy}>Stop sharing</Button> : <Button onClick={onClose} disabled={busy}>Cancel</Button>}
      {people.length > 0 && (nothingNew && !records ? <Button kind="primary" onClick={onClose}>Done</Button>
        : nothingNew ? <Button kind="primary" onClick={() => { onClose(); openView({ appId: pkg.appId, params: { shareRecords: Date.now() } }); }}>Share its records</Button>
        : fixes ? <Button kind="primary" onClick={fix} disabled={busy}>Fix it in Builder</Button>
        : stuck && vibe?.verdict === "unchecked" ? <Button kind="primary" onClick={() => void look()} disabled={busy}>Check again</Button>
        : <Button kind="primary" onClick={() => void share()} disabled={busy || unlooked || stuck || (some && !chosen.length)}>{primary}</Button>)}
    </>}>
      {out && <div class="sha-now" role="status">
        <div><b>Shared with {audience(out.people, place)}</b><span class="muted">{same ? "They can get this version." : "They have an earlier version. This one is not sent yet."}</span></div>
        {keeping && <Button size="sm" disabled={busy} onClick={() => { onClose(); openKeep(keptAt, pkg.name); }}>Hand over or retire</Button>}
      </div>}
      {waiting && <Banner tone="warn" icon="clock" role="status" title="Waiting for an admin"
        action={<Button size="sm" disabled={busy} onClick={() => void run(async () => { await takeBack(place, waiting.id); await load(); })}>Take it back</Button>}>
        You asked to share it with {audience(waiting.people, place)}.
      </Banner>}
      {sentBack && !waiting && <Banner tone="warn" role="status" title={sentBack.failed ? `${sentBack.botName || "The vibe check"} sent it back` : "An admin said no"}>{sentBack.note ? `“${sentBack.note}”` : "They gave no reason."} You can change the app and ask again.</Banner>}
      {places.length > 1 && <Select label="Where" value={place.key} onChange={onPlace}
        options={places.map((p) => ({ value: p.key, label: p.kind === "project" ? `${p.name} (project in ${p.workspaceName})` : `${p.name} (${p.orgName})` }))} />}
      {(twice || minis) && people.length > 0 && <Banner tone="warn" role="status" class="sha-taken"
        title={!twice ? `Mini has its own app called ${pkg.name}` : twice.count > 1 ? `${twice.count} apps here are already called ${pkg.name}` : twice.mine ? `You already share another app called ${pkg.name} here` : `${twice.by} already shares an app called ${pkg.name} here`}
        action={<>
          {builderInstalled() && hasLocalHome(pkg.appId) && <Button size="sm" disabled={busy} onClick={rename}>Change the name</Button>}
          {twice && onScreen && <Button size="sm" kind="ghost" disabled={busy} onClick={seeTaken}>{twice.count > 1 ? "See them" : "See that app"}</Button>}
        </>}>
        {twice?.count === 1 && twice.about ? `“${twice.about}” ` : ""}You can still share yours, but people may mix them up.
      </Banner>}
      {people.length === 0 ? <EmptyPanel size="compact" icon="users" title={`You are the only one in ${place.name}`} body="Invite people to the workspace first, or send the app as a file." /> : <>
        {/* No fieldset: WebKit counts a legend twice when it first measures one in a dialog, which left a gap above the buttons that went at the first press and moved them from under the pointer. */}
        <div ref={audienceBox} class="sha-part" role="radiogroup" aria-labelledby="sha-who"><div class="sha-ask" id="sha-who">Who gets it</div>
          <Radio name="sha-who" checked={!some} onChange={() => setSome(false)} label={`Everyone in ${place.name}`} sub={`${people.length} ${people.length === 1 ? "person" : "people"} besides you, and anyone who joins later.`} />
          {(choose || some) && <Radio name="sha-who" checked={some} onChange={() => setSome(true)} label="Only people I choose" />}
          {some && <div class="sha-people">
            {people.length > SEARCH_FROM && <Field icon="search" value={query} onInput={setQuery} placeholder="Search people" ariaLabel="Search people" />}
            {people.length > SEARCH_FROM && <SaidWhenSettled text={!query.trim() ? "" : listed.length ? `${listed.length} found` : "Nobody here matches that."} />}
            {/* biome-ignore lint/a11y/useSemanticElements: the group around it is the question; this names the list inside it */}
            <div class="sha-rows" role="group" aria-label="People">
              {listed.map((p) => <Checkbox key={p.id} checked={picked.has(p.id)} onChange={(on) => toggle(p.id, on)} label={<span class="sha-who"><Avatar name={p.name} size={16} />{p.name}</span>} />)}
              {!listed.length && <span class="muted">Nobody here matches that.</span>}
            </div>
          </div>}
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset's legend is what is measured twice, see above */}
        <div class="sha-part" role="group" aria-labelledby="sha-what"><div class="sha-ask" id="sha-what">What they get</div>
          {canRecords ? <>
            <Radio name="sha-what" checked={!records} onChange={() => setRecords(false)} label="The app only"
              sub={out ? "Records you already share in the app stay shared." : "This does not share your records. Everyone starts with their own."} />
            <Radio name="sha-what" checked={records} onChange={() => setRecords(true)} label="The app and its records"
              sub={`Next, the app asks which records to share. Everyone in ${place.workspaceName} who has the app then sees and changes the same ones${some || place.kind === "project" ? ", not only the people you chose" : ""}.`} />
          </> : <p class="sha-line">The app only. This does not share your records, and everyone starts with their own.{pkg.records && !own ? " To share records too, add the app to your Mini first." : ""}</p>}
          <p class="sha-line muted">Words and examples written into the app itself go along, so look it over first.</p>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset's legend is what is measured twice, see above */}
        {checked && <div class="sha-part" role="group" aria-labelledby="sha-vibe"><div class="sha-ask" id="sha-vibe">Vibe check</div>
          {others && <p class="sha-line">{whoLooks(asks, place)}</p>}
          {must && !others && vibe?.verdict !== "clear" && <p class="sha-line">Only apps that pass can be shared in {place.name}.</p>}
          {vibe === null ? <p class="sha-line muted" role="status">Reading the app against the style here…</p>
            : vibe ? <><VibeLines result={vibe} by={vibe.style.name ? `Checked against ${vibe.style.name}.` : undefined} />
              {!(stuck && !fixes && vibe.verdict === "unchecked") && <div class="sha-again"><Button size="sm" kind="ghost" disabled={busy} onClick={() => void look()}>Check again</Button></div>}
              {off && !must && <Field label={others ? "Tell them why it is different (optional)" : "Why it is different (optional)"} value={note} onInput={(v) => setNote(v.slice(0, 500))} placeholder="Two main buttons on purpose: people do both" />}</>
            : others && <div class="sha-again"><Button size="sm" disabled={busy} onClick={() => void look()}>Check it yourself first</Button></div>}
        </div>}
        {!alone && !others && <p class="sha-line muted">An admin of {place.workspaceName} says yes before anyone gets it.</p>}
      </>}
      {/* What is shared here is on the person's other computers already. */}
      {onMine && !out && !waiting && <OnlyMe onMine={onMine} />}
      <ErrorNote error={error} />
    </Dialog>
  );
}

const OnlyMe = ({ onMine }: { onMine: () => void }) => <p class="sha-line muted">Only for yourself? <LinkButton size="inline" onClick={onMine}>Put it on your other computers</LinkButton></p>;

/** An app nobody else should see, on the other computers of the person who made it: their own account keeps it, and their Library there has it on top. */
function ForMe({ pkg, places, onBack, onClose }: { pkg: SharedPackage; places: SharePlace[]; onBack: () => void; onClose: () => void }) {
  const [at, setAt] = useState(places[0]!.key), place = places.find((p) => p.key === at) ?? places[0]!;
  const [state, setState] = useState<ShareState | undefined>();
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useKeepPlaceInDialog(".sha-dialog");
  const run = async (act: () => Promise<unknown>, then: string) => {
    if (busy) return;
    setBusy(true); setError(undefined); setSaid("");
    try {
      await act();
      const now = await readShare(pkg.appId, place);
      if (live.current) { setState(now); setSaid(then); }
    } catch (e) { if (live.current) setError(explain(e)); } finally { if (live.current) setBusy(false); }
  };
  useEffect(() => { setState(undefined); void run(async () => undefined, ""); }, [place.key]);
  const there = state?.live, same = there?.version === pkg.version;
  const put = () => run(async () => shareApp({ ...pkg, sha256: pkg.sha256 ?? await fingerprint(pkg.base64) }, place, null, state!), there ? "Your other computers are offered this version as an update." : "On your other computer, open the Library. It is at the top.");
  return (
    <Dialog class="sha-dialog" title={`${pkg.name} on your other computers`} width={460} onClose={onClose} footer={<>
      <span class="sha-outside"><Button kind="ghost" onClick={onBack} disabled={busy}>Back</Button></span>
      {there && <Button onClick={() => void run(() => stopKeeping(place, state!), "Your other computers no longer find it. A copy you added there stays.")} disabled={busy}>Take it off</Button>}
      {!state ? (error ? <Button kind="primary" onClick={() => void run(async () => undefined, "")}>Try again</Button> : <Button onClick={onClose}>Cancel</Button>)
        : same ? <Button kind="primary" onClick={onClose}>Done</Button>
        : <Button kind="primary" onClick={() => void put()} disabled={busy}>{busy ? "Sending…" : there ? "Send this version" : "Put it there"}</Button>}
    </>}>
      {there && <div class="sha-now" role="status"><div><b>On your other computers</b><span class="muted">{same ? "They can get this version." : "They have an earlier version. This one is not sent yet."}</span></div></div>}
      {places.length > 1 && <Select label="Account" value={place.key} onChange={setAt} disabled={busy} options={places.map((p) => ({ value: p.key, label: p.name }))} />}
      <p class="sha-line">Sign in to Mini there as {place.name}, and the Library has it at the top. Nobody else finds it.</p>
      <p class="sha-line muted">{pkg.records ? <>This sends the app only. To have your records there too, press <b>Use on my other computers</b> in the app.</> : "Words and examples written into the app itself go along."}</p>
      {!state && !error && <Loading rows={1} />}
      <p class="sha-line" role="status">{said}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

/** For anyone who is not in the person's workspaces, and for a person with no team: the app as a file, and how the other person adds it. */
function AsFile({ pkg, place, onMine, onBack, onClose }: { pkg: SharedPackage; place?: SharePlace; onMine?: () => void; onBack?: () => void; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  const name = fileName(pkg.name);
  return (
    <Dialog title={`Share ${pkg.name} as a file`} width={500} onClose={onClose} footer={<>
      {onBack ? <Button onClick={onBack}>Back</Button> : <Button onClick={onClose}>{saved ? "Close" : "Cancel"}</Button>}
      <Button kind={saved ? undefined : "primary"} icon="download" onClick={() => { save(name, pkg.base64); setSaved(true); tellBuilderSent(pkg.appId, pkg.version, "file"); }}>{saved ? "Save again" : "Save the file"}</Button>
      {saved && onBack && <Button kind="primary" onClick={onClose}>Done</Button>}
    </>}>
      <p class="sha-line">{place ? `For someone who is not in ${place.workspaceName}. ` : ""}Anyone who has Mini can add the app from a file.</p>
      <ol class="sha-list">
        <li>Press <b>Save the file</b>. You get <b>{name}</b> in your downloads.</li>
        <li>Send that file to the person, for example by mail or chat.</li>
        <li>In their Mini, they open Library, press <b>More</b>, then <b>Install from file</b>, and choose it.</li>
      </ol>
      <p class="sha-line">Your records are not in the file{place ? `, and nothing else from ${place.workspaceName} is` : ""}. Words written into the app itself are, so look the app over first.</p>
      <p class="sha-line muted">If you change the app later, send a new file. A file you have sent cannot be taken back.</p>
      <p class="sha-line" role="status">{saved ? `${name} is in your downloads. Now send it to the person.` : ""}</p>
      {onMine && !saved && <OnlyMe onMine={onMine} />}
    </Dialog>
  );
}
