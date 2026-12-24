// "Put a PDF where it belongs" (Labs: `labsPaperTag`), fetched when the switch is on and a short PDF is open: what this paper
// is, whether an app here can take it, and what is remembered of it. It draws nothing itself but the back of the tag; the
// front is handed to App.tsx, which hangs it on the first page.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { activeContext } from "../api";
import { todayNumber } from "../labs/facts";
import { read, useActionsHere } from "../neighbours/client";
import { add, kvNow, mark as keep, passing, watchMarks } from "./desk";
import { type Paper, readPaper } from "./kinds";
import { PageTag, type TagFace } from "./PageTag";
import { ACTIONS, dayWords, frontOf, PLACES, placesFor, type PlaceId, readTrips, type Trip, TRIPS_LIST, viewOfThing } from "./places";
import { fingerprint } from "../filePlace";
import { docOf, type Mark, markOf } from "./store";
import { TagBack } from "./TagBack";
import type { PaperDeps, TagFront } from "./usePaperTag";
import "./paper.css";

/** The page is drawn first; the rules read it after. */
const REST_MS = 60;
/** The swing and the stamp, with room to spare (paper.css). */
const SWING_MS = 1300, STAMP_MS = 500;
const NO_TRIPS: readonly Trip[] = [];

export function PaperDesk({ deps, workspace, onFront }: { deps: PaperDeps; workspace: string; onFront(front: TagFront | null): void }) {
  const { session, s, quiet } = deps, today = todayNumber(new Date());
  const now = useRef({ deps, onFront });
  now.current = { deps, onFront };
  const [doc, setDoc] = useState("");
  /** Undefined until storage has said what is kept; it stays so when storage refuses, and then there is no tag. */
  const [kept, setKept] = useState<Mark | null | undefined>(undefined);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [trips, setTrips] = useState<readonly Trip[]>(NO_TRIPS);
  const [chosen, setChosen] = useState<PlaceId | null>(null);
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState(true);
  const [inked, setInked] = useState(false);
  const [saving, setSaving] = useState<{ said: string } | null>(null);
  const [problem, setProblem] = useState("");
  const button = useRef<HTMLButtonElement>(null);

  // Which PDF this is. A file that is neither from this workspace nor from the computer (a review) has a tag only while it is open.
  useEffect(() => {
    let live = true;
    void (async () => {
      const path = session.inThisWorkspace() ? s.path : "", print = s.path ? "" : await (session.filePrint() ?? Promise.resolve(""));
      if (s.path && !path) return; // the person went to another workspace while it stayed open
      const id = docOf(path, print), kv = kvNow();
      const was = id && kv ? await markOf(kv, workspace, id) : null;
      if (live) { setDoc(id || passing(s.generation)); setKept(was); }
    })().catch(() => { /* nothing is known of it, so nothing is offered */ });
    return () => { live = false; };
  }, []);
  useEffect(() => watchMarks((w, d, to) => { if (w === workspace && d === doc) { setKept(to); if (to && to !== "no") { setOpen(false); setInked(true); setTimeout(() => setInked(false), STAMP_MS); } } }), [doc]);

  // Read once, on this device, and only while nothing was decided about it.
  const { model } = s, asks = kept === null;
  useEffect(() => {
    if (!asks || !model) return;
    const t = setTimeout(() => { try { setPaper(readPaper(model, today, (n) => session.itemsOf(n))); } catch { /* a paper the rules cannot read is none */ } }, REST_MS);
    return () => clearTimeout(t);
  }, [asks, model]);
  const here = useActionsHere(asks && !!paper, ACTIONS);
  // A booking needs a trip of the person's own to go to.
  const travels = asks && paper?.kind === "travel" && here.has(TRIPS_LIST) && here.has(PLACES.trips.add);
  useEffect(() => {
    if (!travels) return;
    let turn = 0;
    const look = () => { const mine = ++turn; void read(TRIPS_LIST, { filter: "ahead" }).then((a) => { if (mine === turn && a !== null) setTrips(readTrips(a)); }); };
    look();
    // Back from Trips, where the trip for this booking may have been made meanwhile.
    const off = mini.on("visibility", (visible) => { if (visible) look(); });
    return () => { turn++; off(); };
  }, [travels]);

  const places = useMemo(() => (paper && asks ? placesFor(paper, here, trips) : []), [paper, asks, here, trips]);
  const place = chosen && places.includes(chosen) ? chosen : places[0] ?? null;
  const stamp = kept && kept !== "no" ? kept : null;

  const shut = useCallback(() => { setOpen(false); setProblem(""); now.current.deps.labs.unlight(); }, []);
  // The app went, or the PDF is being presented: the back does not stay up without its front.
  const lost = open && (!place || quiet);
  useEffect(() => { if (lost) shut(); }, [lost]);

  const front = stamp ? { word: stamp.title || "Added", facts: [] } : paper && place ? frontOf(paper, today) : null;
  const to = stamp ? PLACES[stamp.place].name : place ? PLACES[place].name : "";
  const face: TagFace | null = front && {
    kind: stamp?.place ?? place ?? "", front, to, open, fresh: fresh && !stamp, inked, button,
    stamped: stamp && dayWords(todayNumber(new Date(stamp.at)), today),
    press: () => {
      if (!stamp) { if (open) shut(); else setOpen(true); return; }
      try { mini.ui.openView(viewOfThing(stamp.place, stamp.thing, stamp.within) as Parameters<typeof mini.ui.openView>[0]); } catch { deps.tell(`${to} could not be opened. Try again.`); }
    },
    close: () => {
      shut();
      // Taken off a stamped PDF, only the stamp goes: what was added stays in its app.
      const next = stamp ? null : "no";
      void keep(workspace, doc, next).then((ok) => { if (!ok) deps.tell("Reader could not remember this. The tag may come back."); });
      deps.root.current?.querySelector<HTMLElement>(".stage")?.focus({ preventScroll: true });
      deps.say(stamp ? `The stamp is off. It is still in ${to}.` : "The tag is put away for this PDF.");
    },
  };
  const faceNow = useRef(face);
  faceNow.current = face;
  // One component for as long as there is a tag, so the page and the reading view do not hang it anew each time it changes.
  const Front = useMemo<TagFront>(() => ({ drawn }) => (faceNow.current ? <PageTag face={faceNow.current} drawn={drawn} /> : null), []);
  const has = !!face;
  // App.tsx is told when it comes, changes or goes: the front is drawn by its views.
  const look = face && [face.kind, face.front.word, ...face.front.facts, to, face.stamped, open, face.fresh, inked, doc, saving?.said, chosen].join("\n");
  useLayoutEffect(() => { now.current.onFront(has ? Front : null); }, [look, has]);
  useLayoutEffect(() => () => { now.current.onFront(null); now.current.deps.labs.unlight(); }, []);
  useEffect(() => {
    if (!has) return;
    if (paper && !stamp) deps.say(`This looks like a ${paper.kind === "travel" ? "booking" : paper.kind}. The tag at the top of page 1 can add it to ${to}.`);
    const t = setTimeout(() => setFresh(false), SWING_MS);
    return () => clearTimeout(t);
  }, [has]);

  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const send = async (input: Record<string, unknown>) => {
    if (!place || saving) return;
    setProblem("");
    setSaving({ said: "" });
    const out = await add({ place, input, doc, workspace, context: activeContext(), undoHere: here.has(PLACES[place].undo), onWait: (said) => setSaving({ said }) });
    // The PDF or the workspace changed while it waited: what became of it is still said.
    if (!alive.current) { if (!out.ok) deps.tell(out.text); return; }
    setSaving(null);
    if (!out.ok) { setProblem(out.text); return; }
    shut();
    button.current?.focus({ preventScroll: true });
  };
  const [entryKey, setEntryKey] = useState("");
  // Spending's name for the entry says nothing of the PDF: it is made from it, and cannot be read back.
  useEffect(() => { if (doc && !doc.startsWith("x:")) void fingerprint(new TextEncoder().encode(`${workspace}\n${doc}`)).then((k) => setEntryKey(k && `reader.paper:${k}`)); }, [doc]);

  if (!open || !paper || !place || !asks || quiet) return null;
  return <TagBack key={place} deps={deps} paper={paper} place={place} places={places} onPlace={(p) => { setProblem(""); setChosen(p); }} trips={trips} here={here} today={today} entryKey={entryKey}
    saving={saving} problem={problem} button={button} onSend={(input) => void send(input)} onClose={() => { shut(); button.current?.focus({ preventScroll: true }); }} />;
}
