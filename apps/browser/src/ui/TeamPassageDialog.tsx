// "Point this out to the team": the words as they go, the page they are on, and room for a word of one's own, before anything goes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, TextArea } from "@mini/kit";
import { findTeamPage, teamPageName } from "../core/teamPages";
import { SAY_MAX } from "../core/teamPassages";
import { useOcclusion } from "../tabActions";
import { teamPages, teamPlace } from "../teamPages";
import { addTeamPassage, teamPassageAsk } from "../teamPassages";
import { useFocusBack } from "./focusFell";
import { OfferNotes } from "./TeamPageDialog";
import { PageAddress, Scrolls } from "./Scrolls";
import "./TeamPages.css";

export function TeamPassageDialog() {
  const ask = teamPassageAsk.value;
  return ask && <Ask key={`${ask.offer.url} ${ask.quote}`} {...ask} />;
}

function Ask({ offer, quote, cut }: NonNullable<typeof teamPassageAsk.value>) {
  useOcclusion(true, "team-passage");
  const listed = findTeamPage(teamPages.value, offer.url);
  const [say, setSay] = useState("");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("textarea")?.focus(); }, []);
  const close = () => { if (!pressed.current) teamPassageAsk.value = null; };
  const share = async () => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await addTeamPassage(offer, quote, say);
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamPassageAsk.value = null;
  };
  return (
    <Dialog title="Point this out to the team" sub={`Everyone in ${teamPlace.value.name} sees this.`} width={420} typed={[say]} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void share()}>Point out</Button></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for Point out; the button itself is in the footer */}
      <div ref={body} class="tp-ask" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); void share(); } }}>
        <div>
          <Scrolls as="blockquote" class="tp-quote" label="The words you point out" of={quote}>{quote}</Scrolls>
          {cut && <p class="tp-small muted">Only the first part of what you selected fits.</p>}
        </div>
        <TextArea label="What to notice" value={say} onInput={setSay} rows={2} maxLength={SAY_MAX} disabled={busy} hint="Optional. Teammates see it with these words when they open the page." />
        <div class="tp-small">
          <b dir="auto">{listed ? teamPageName(listed) : teamPageName(offer)}</b>
          <PageAddress url={offer.url} />
          {!listed && <p class="muted">This page goes on the team reading list with it.</p>}
        </div>
        {!listed && <OfferNotes offer={offer} />}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
