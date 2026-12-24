// "This page is out of date": what is wrong with it and which page to use instead, taken from the person's other tabs or typed. Everything
// the team gets is on it. Where the page is marked already, it says by whom and changes that in place of marking it twice.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Select, TextArea } from "@mini/kit";
import { OLD_WHY_MAX, type Address } from "../core/teamOld";
import { teamPageName, type Offer } from "../core/teamPages";
import { useOcclusion } from "../tabActions";
import { newerOffers, newerTyped, removeOldPage, saveOldPage, teamOldAsk } from "../teamOld";
import { teamPlace } from "../teamPages";
import { useFocusBack } from "./focusFell";
import { OfferNotes } from "./TeamPageDialog";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

export function TeamOldDialog() {
  const ask = teamOldAsk.value;
  return ask && <Ask key={ask.row?.id ?? ask.offer.url} {...ask} />;
}

const cut = (p: Address) => { const n = teamPageName(p); return n.length > 70 ? `${n.slice(0, 69)}…` : n; };

function Ask({ offer, row }: NonNullable<typeof teamOldAsk.value>) {
  useOcclusion(true, "team-old");
  // The tabs as they stood when the dialog opened: a choice does not move under the person's hand.
  const [open] = useState(() => newerOffers(offer.url));
  const [why, setWhy] = useState(row?.mine ? row.why ?? "" : "");
  // "" for no page, "same" for the one that is given now, "typed" for an address, and otherwise a tab's place in `open`.
  const [pick, setPick] = useState(row?.to ? "same" : "");
  const [typed, setTyped] = useState("");
  const [bad, setBad] = useState("");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("textarea")?.focus(); }, []);
  const close = () => { if (!pressed.current) teamOldAsk.value = null; };
  const run = async (change: () => Promise<string | null>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await change();
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamOldAsk.value = null;
  };
  const chosen: Offer | undefined = pick === "typed" ? (() => { const o = newerTyped(typed, offer.url); return typeof o === "object" ? o : undefined; })() : open[Number(pick || -1)];
  const save = () => {
    if (pick === "typed") { const o = newerTyped(typed, offer.url); if (typeof o === "string") { setBad(o); body.current?.querySelector("input")?.focus(); return; } }
    void run(() => saveOldPage(offer, why, pick === "same" ? row?.to : chosen, row));
  };
  return (
    <Dialog title="This page is out of date" sub={`Everyone in ${teamPlace.value.name} sees it when they open this page.`} width={420} onClose={close}
      footer={<>
        {row && <Button disabled={busy} onClick={() => void run(() => removeOldPage(row.id))}>It’s up to date</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy} onClick={save}>{row ? "Save" : "Tell the team"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the button in the footer */}
      <div ref={body} class="tp-ask" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); save(); } }}>
        <div class="tl-page"><b dir="auto">{teamPageName(offer)}</b><div class="tp-url muted" title={offer.url}><span class="sr-only">Address: </span>{offer.url}</div></div>
        {row && !row.mine && <p class="tl-has" dir="auto">{`${addedWords(row, Date.now())}: ${row.why ? `“${row.why}”` : "this page is out of date."} Saving puts your words in place of theirs.`}</p>}
        <TextArea label="What’s wrong with it (optional)" value={why} onInput={setWhy} rows={2} maxLength={OLD_WHY_MAX} disabled={busy} placeholder="The prices are from last year" />
        <Select label="Page to use instead" value={pick} onChange={(v) => { setPick(v); setBad(""); }} disabled={busy}
          options={[{ value: "", label: "None yet" }, ...(row?.to ? [{ value: "same", label: cut(row.to) }] : []), ...open.map((o, i) => ({ value: String(i), label: cut(o) })), { value: "typed", label: "Another address…" }]} />
        {pick === "typed" && <Field label="Address of that page" value={typed} onInput={(v) => { setTyped(v); setBad(""); }} onEnter={save} disabled={busy} placeholder="example.com/prices" error={bad || undefined} />}
        {chosen && pick !== "typed" && <div class="tp-url muted" title={chosen.url}><span class="sr-only">Address: </span>{chosen.url}</div>}
        <OfferNotes offer={chosen ? { ...offer, cut: offer.cut || chosen.cut, code: offer.code || chosen.code, nearby: offer.nearby || chosen.nearby } : offer} />
        <p class="tp-small muted">You aren’t told who opens it.</p>
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
