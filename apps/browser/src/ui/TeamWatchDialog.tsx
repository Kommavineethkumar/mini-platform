// "Watch with the team": what is watched, how anybody would see it, and what happens when it changes. The page is looked at once before
// anything is shared, signed in nowhere, so one that needs a sign-in is said here and is not watched. The same dialog changes a watch:
// anybody who may write here can, and what somebody else saved meanwhile is shown before it is written over.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, Select } from "@mini/kit";
import { EVERY, WORDS_MAX, toldWords, troubleWords, type Trouble } from "../core/teamWatches";
import { teamPageName } from "../core/teamPages";
import { useOcclusion } from "../tabActions";
import { teamPlace } from "../teamPages";
import { Meanwhile, boardTakesTasks, followTeamWatch, meanwhileWords, removeTeamWatch, saveTeamWatch, teamWatchAsk, tryTeamWatch } from "../teamWatches";
import { OfferNotes } from "./TeamPageDialog";
import "./TeamPages.css";

export function TeamWatchDialog() {
  const ask = teamWatchAsk.value;
  return ask && <Ask key={ask.row?.id ?? ask.offer.url} {...ask} />;
}

type Seen = { is: "looking" } | { is: "read"; says: string } | { is: Trouble };

function Ask({ offer, row }: NonNullable<typeof teamWatchAsk.value>) {
  useOcclusion(true, "team-watch");
  const [title, setTitle] = useState(row?.title ?? offer.title);
  const [words, setWords] = useState(row?.words ?? "");
  const [every, setEvery] = useState(String(row?.every ?? EVERY[0].value));
  const [board, setBoard] = useState(!!row?.board);
  const [hasBoard, setHasBoard] = useState(!!row?.board);
  const [seen, setSeen] = useState<Seen>(row ? { is: "read", says: "" } : { is: "looking" });
  const [over, setOver] = useState(row);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("input")?.focus(); }, []);
  useEffect(() => {
    let here = true;
    void boardTakesTasks().then((yes) => { if (here && yes) setHasBoard(true); });
    if (!row) void tryTeamWatch(offer.url, "").then((r) => { if (here) setSeen(typeof r === "object" ? { is: "read", says: r.says } : r === "read" ? { is: "read", says: "" } : { is: r }); }, () => { if (here) setSeen({ is: "failed" }); });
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
  // A page that only somebody signed in can see would show the team its sign-in form for ever. One that did not load may load the next time.
  const no = seen.is === "signIn" || seen.is === "gone" || seen.is === "blocked", able = !busy && !no && seen.is !== "looking";
  const save = () => { if (able) void run(() => saveTeamWatch(offer, { title, words, every: Number(every), board: board && hasBoard }, over)); };
  const place = teamPlace.value.name, told = row ? toldWords(row) : "";
  return (
    <Dialog title={row ? "Watched by the team" : "Watch with the team"} width={420} onClose={close}
      sub={row ? told || "Nobody is told of changes yet." : `Everyone in ${place} sees that this page is watched, and can ask to be told too.`}
      footer={<>
        {row && <Button kind="danger" disabled={busy} onClick={() => void run(() => removeTeamWatch(row.id))}>Remove for everyone</Button>}
        <span style={{ flex: 1 }} />
        {row && !row.told && <Button disabled={busy} onClick={() => void run(() => followTeamWatch(row.id, true))}>Tell me too</Button>}
        {(!row || row.told) && <Button disabled={busy} onClick={close}>Cancel</Button>}
        <Button kind="primary" disabled={!able} onClick={save}>{row ? "Save" : "Add"}</Button>
      </>}>
      <div ref={body} class="tp-ask">
        <div>
          <Field label="Name" value={title} onInput={setTitle} onEnter={save} disabled={busy} placeholder={teamPageName({ title: "", url: offer.url })} />
          <div class="tp-url muted" title={offer.url}><span class="sr-only">Address: </span>{offer.url}</div>
        </div>
        {!row && <div role="status" class="tp-small">{seen.is === "looking" ? <span class="muted">Looking at the page as anyone would see it, signed in nowhere…</span>
          : seen.is === "read" ? <>{seen.says ? <><span class="muted">Anyone sees now: </span><span dir="auto">{seen.says}</span></> : <span class="muted">Anyone can see this page.</span>}</>
          : <span class="tw-no"><Icon name="warn" size={14} />{`${troubleWords(seen.is)}.`}{seen.is === "failed" ? " You can add it, and Mini tries again." : ""}</span>}</div>}
        <Field label="Only for these words (optional)" value={words} onInput={(v) => setWords(v.slice(0, WORDS_MAX))} onEnter={save} disabled={busy} placeholder="In stock" hint="Tells you when they come to the page, or go. Empty means any change." />
        <Select label="Check" value={every} onChange={setEvery} disabled={busy} options={EVERY.map((e) => ({ value: String(e.value), label: e.label }))} />
        {hasBoard && <Checkbox checked={board} onChange={setBoard} disabled={busy} label="Add a task to the Board when it changes" sub={`Everyone who sees the Board in ${place} sees it. Never two for one change, and none while the last one is open.`} />}
        <OfferNotes offer={offer} />
        <p class="tp-small muted">It is checked by one computer at a time, while Mini is open on it: yours, or a teammate’s who is told too.</p>
        {note && <p class="tl-has" role="alert">{note}</p>}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
