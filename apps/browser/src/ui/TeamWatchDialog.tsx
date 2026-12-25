// "Watch with the team": what is watched, how anybody would see it, and what happens when it changes. The page is looked at once before
// anything is shared, signed in nowhere, so one that needs a sign-in is said here and is not watched. The same dialog changes a watch:
// anybody who may write here can, and what somebody else saved meanwhile is shown before it is written over.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, Select } from "@mini/kit";
import { EVERY, askWords, askable, everyLabel, toldWords, troubleWords } from "../core/teamWatches";
import { teamPageName } from "../core/teamPages";
import { useOcclusion } from "../tabActions";
import { teamPlace } from "../teamPages";
import { Meanwhile, boardTakesTasks, followTeamWatch, meanwhileWords, removeTeamWatch, saveTeamWatch, teamWatchAsk, tryTeamWatch } from "../teamWatches";
import type { FirstLook } from "../teamWatchLook";
import { ASK_MAX, type ProblemCode } from "../watch/core/types";
import { OfferNotes } from "./TeamPageDialog";
import { PageAddress } from "./Scrolls";
import "./TeamPages.css";

export function TeamWatchDialog() {
  const ask = teamWatchAsk.value;
  return ask && <Ask key={ask.row?.id ?? ask.offer.url} {...ask} />;
}

/** The site may just be down: these pages can be added, and Mini tries again. Any other problem would stand for every look. */
const PASSES: ReadonlySet<ProblemCode> = new Set(["offline", "no_connection", "slow", "mini_error", "site_error", "slow_down", "looks_wrong"]);

function Ask({ offer, row }: NonNullable<typeof teamWatchAsk.value>) {
  useOcclusion(true, "team-watch");
  const [title, setTitle] = useState(row?.title ?? offer.title);
  const [ask, setAsk] = useState(row?.ask ?? "");
  const [every, setEvery] = useState(String(row?.every ?? EVERY[0]));
  const [board, setBoard] = useState(!!row?.board);
  const [hasBoard, setHasBoard] = useState(!!row?.board);
  /** Null while the page is on its way. A watch that is there was looked at before. */
  const [seen, setSeen] = useState<FirstLook | null>(row ? { ok: true, means: "" } : null);
  const [over, setOver] = useState(row);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("input")?.focus(); }, []);
  // Said at the top, which may be scrolled away.
  const told = useRef<HTMLDivElement>(null);
  useEffect(() => { if (note || error) told.current?.scrollIntoView({ block: "nearest" }); }, [note, error]);
  useEffect(() => {
    let here = true;
    void boardTakesTasks().then((yes) => { if (here && yes) setHasBoard(true); });
    if (!row) void tryTeamWatch(offer.url, "").catch((): FirstLook => ({ ok: false, problem: "offline", means: "" })).then((r) => { if (here) setSeen(r); });
    return () => { here = false; };
  }, []);
  const close = () => { if (!pressed.current) teamWatchAsk.value = null; };
  const run = async (change: () => Promise<string | Meanwhile | null>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    setNote("");
    const sorry = await change();
    pressed.current = false;
    if (sorry === null) { teamWatchAsk.value = null; return; }
    setBusy(false);
    if (sorry instanceof Meanwhile) { setOver(sorry.row); setNote(meanwhileWords(sorry.row)); } else setError(sorry);
  };
  const passes = !!seen?.problem && PASSES.has(seen.problem), clear = !ask.trim() || askable(ask);
  const able = !busy && !!seen && (seen.ok || passes) && clear;
  const save = () => { if (able) void run(() => saveTeamWatch(offer, { title, ask, every: Number(every), board: board && hasBoard }, over)); };
  const place = teamPlace.value.name;
  return (
    <Dialog title={row ? "Edit watch" : "Watch with the team"} width={420} typed={[title, ask, every, board]} onClose={close}
      sub={row ? toldWords(row) || "Nobody is told of changes yet." : `Everyone in ${place} sees this watch and can ask to be told too.`}
      footer={<>
        {row && <Button kind="danger" disabled={busy} onClick={() => void run(() => removeTeamWatch(row.id))}>Remove</Button>}
        <span style={{ flex: 1 }} />
        {row && !row.told ? <Button disabled={busy} onClick={() => void run(() => followTeamWatch(row.id, true))}>Tell me too</Button> : <Button disabled={busy} onClick={close}>Cancel</Button>}
        <Button kind="primary" disabled={!able} onClick={save}>{row ? "Save" : "Watch page"}</Button>
      </>}>
      <div ref={body} class="tp-ask">
        {(note || error) && <div ref={told}>{note ? <p class="tl-has" role="alert">{note}</p> : <ErrorNote error={error} />}</div>}
        <div>
          <Field label="Name" value={title} onInput={setTitle} onEnter={save} disabled={busy} placeholder={teamPageName({ title: "", url: offer.url })} />
          <PageAddress url={offer.url} />
        </div>
        <OfferNotes offer={offer} />
        {!row && <div role="status" class="tp-small tw-seen">
          {!seen ? <span class="muted">Looking at the page signed out, as the team’s watch will…</span>
            : seen.problem ? <span class="tw-no"><Icon name="warn" size={14} />{`${troubleWords(seen.problem)}${passes ? " You can still add it, and Mini tries again." : ""}`}</span>
            : seen.says ? <><span class="muted">Seen signed out: </span><span dir="auto">{seen.says}</span></> : null}
        </div>}
        <Field label="What should Mini look for?" value={ask} onInput={(v) => setAsk(v.slice(0, ASK_MAX))} onEnter={save} disabled={busy} placeholder="when it says “In stock”" invalid={!clear}
          hint={ask.trim() ? askWords(ask) : "Leave it empty for anything new."} />
        <Select label="Check" value={every} onChange={setEvery} disabled={busy} options={EVERY.map((e) => ({ value: String(e), label: everyLabel(e) }))} />
        {hasBoard && <Checkbox checked={board} onChange={setBoard} disabled={busy} label="Add a task to the Board when that happens" sub="One task each time, and none while the last one is still open." />}
        <p class="tp-small muted">Mini checks it on one computer at a time: yours, or a teammate’s who is told too, while Mini is open there.</p>
      </div>
    </Dialog>
  );
}
