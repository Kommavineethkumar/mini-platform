// "Short link for this page": the name, what it will open for everybody, and, when the name is taken, where it leads now and who said
// so before anything is replaced.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { LINK_NAME_MAX, linkId, linkName, linkWords, linksTo } from "../core/teamLinks";
import { teamPageName } from "../core/teamPages";
import { useOcclusion } from "../tabActions";
import { removeTeamLink, saveTeamLink, teamLinkAsk } from "../teamLinks";
import { teamLinks, teamPlace } from "../teamPages";
import { OfferNotes } from "./TeamPageDialog";
import "./TeamPages.css";

export function TeamLinkDialog() {
  const ask = teamLinkAsk.value;
  return ask && <Ask key={ask.row?.id ?? ask.offer.url} {...ask} />;
}

function Ask({ offer, row }: NonNullable<typeof teamLinkAsk.value>) {
  useOcclusion(true, "team-link");
  const [text, setText] = useState(row?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const f = body.current?.querySelector("input"); f?.focus(); f?.select(); }, []);
  const close = () => { if (!pressed.current) teamLinkAsk.value = null; };
  const run = async (change: () => Promise<string | null>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await change();
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamLinkAsk.value = null;
  };
  const name = linkName(text), links = teamLinks.value;
  const has = name ? links.find((l) => l.id === linkId(name) && l.id !== row?.id) : undefined, others = row ? [] : linksTo(links, offer.url);
  const same = !!has && others.includes(has), able = !!name && !same && name !== row?.name;
  const save = () => { if (able) void run(() => saveTeamLink(offer, text, has, row)); };
  return (
    <Dialog title={row ? "Edit short link" : "Short link for this page"} sub={`It opens the page for everyone in ${teamPlace.value.name}.`} width={400} onClose={close}
      footer={<>
        {row && <Button kind="danger" disabled={busy} onClick={() => void run(() => removeTeamLink(row.id))}>Remove</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy || !able} onClick={save}>{has && !same ? "Replace" : row ? "Save" : "Add"}</Button>
      </>}>
      <div ref={body} class="tp-ask">
        <div class="tl-page"><b dir="auto">{teamPageName(offer)}</b><div class="tp-url muted" title={offer.url}><span class="sr-only">Address: </span>{offer.url}</div></div>
        {others.length > 0 && <p class="tl-has">{`${others.map((l) => linkWords(l.name)).join(" and ")} ${others.length > 1 ? "open" : "opens"} this page already.`}</p>}
        <Field label="Short name" value={text} onInput={(v) => { setText(v.slice(0, LINK_NAME_MAX * 2)); setError(""); }} onEnter={save} disabled={busy} placeholder="handbook"
          hint={name ? <>Type <b class="tl-go">{linkWords(name)}</b> in the address bar to open it.</> : "Letters and digits, with a dash between words."} />
        <div role="status">{has && !same && <p class="tl-has">{`${linkWords(name)} opens “${teamPageName(has)}” now. ${has.mine ? "You" : has.by.name || "A teammate"} added it.`}</p>}</div>
        <OfferNotes offer={offer} />
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
