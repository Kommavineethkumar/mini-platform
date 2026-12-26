// "Ask for a page": what somebody looks for, as the team will read it; and "Share a page", for the teammate who has it: an address, or
// one of their own open tabs that may be meant. What goes is on the dialog before it goes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, TextArea } from "@mini/kit";
import { teamPageName } from "../core/teamPages";
import { WANT_MAX, cleanWant } from "../core/teamWants";
import { hostOf, unicodeHost } from "../core/url";
import { useOcclusion } from "../tabActions";
import { teamPlace } from "../teamPages";
import { giveFind, removeWant, saveWant, tabsFor, teamFindAsk, teamWantAsk, typedOffer } from "../teamWants";
import { SiteTile } from "./common";
import { useFocusBack } from "./focusFell";
import { OfferNotes } from "./TeamPageDialog";
import "./TeamPages.css";

/** One press at a time, and the dialog stays with the reason when it did not go. */
function useRun(close: () => void) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), pressed = useRef(false);
  useFocusBack(busy);
  const run = async (change: () => Promise<string | null>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await change();
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else close();
  };
  return { busy, error, setError, run, leave: () => { if (!pressed.current) close(); } };
}

export function TeamWantDialog() {
  const ask = teamWantAsk.value;
  return ask && <Want key={ask.row?.id ?? "new"} {...ask} />;
}
function Want({ words, row }: NonNullable<typeof teamWantAsk.value>) {
  useOcclusion(true, "team-want");
  const [text, setText] = useState(row?.want ?? words), empty = !cleanWant(text);
  const { busy, error, run, leave } = useRun(() => { teamWantAsk.value = null; });
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("textarea")?.focus(); }, []);
  const save = () => { if (!empty) void run(() => saveWant(text, row)); };
  return (
    <Dialog title={row ? "Edit what you asked for" : "Ask for a page"} sub={`Everyone in ${teamPlace.value.name} sees it here, and whoever has the page can share it.`} width={400} typed={[text]} onClose={leave}
      footer={<>
        {row && <Button kind="danger" disabled={busy} onClick={() => void run(() => removeWant(row))}>Remove</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={leave}>Cancel</Button>
        <Button kind="primary" disabled={busy || empty} onClick={save}>{row ? "Save" : "Ask"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for Ask; the button itself is in the footer */}
      <div ref={body} class="tp-ask" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); save(); } }}>
        <TextArea label="What are you looking for?" value={text} onInput={setText} rows={2} maxLength={WANT_MAX} disabled={busy} placeholder="The winter timetable for the island ferry" />
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}

export function TeamFindDialog() {
  const ask = teamFindAsk.value;
  return ask && <Find key={ask.want.id} {...ask} />;
}
function Find({ want }: NonNullable<typeof teamFindAsk.value>) {
  useOcclusion(true, "team-find");
  // The tabs as they stood when the dialog opened, so none moves under the person's hand.
  const [mine] = useState(() => tabsFor(want.want));
  const [typed, setTyped] = useState(""), [title, setTitle] = useState("");
  const { busy, error, setError, run, leave } = useRun(() => { teamFindAsk.value = null; });
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("input")?.focus(); }, []);
  const offer = typedOffer(typed, title), ready = typeof offer === "object";
  const save = () => { if (typeof offer === "string") { setError(offer); body.current?.querySelector("input")?.focus(); return; } void run(() => giveFind(want, offer)); };
  return (
    <Dialog title="Share a page" sub={`${want.by.name || "A teammate"} is looking for it, and everyone in ${teamPlace.value.name} sees what you share.`} width={420} typed={[typed, title]} onClose={leave}
      footer={<><Button disabled={busy} onClick={leave}>Cancel</Button><Button kind="primary" disabled={busy || !typed.trim()} onClick={save}>Share</Button></>}>
      <div ref={body} class="tp-ask">
        <p class="tl-page tp-small"><b dir="auto">{want.want}</b></p>
        <Field label="Address" type="url" value={typed} onInput={(v) => { setTyped(v); setTitle(""); setError(""); }} onEnter={save} disabled={busy} placeholder="https://" hint={ready && title ? title : undefined} />
        {mine.length > 0 && (
          <div>
            <h3 class="tk-head" id="team-find-tabs">Your open tabs that may be it</h3>
            <ul class="tn-tabs" aria-labelledby="team-find-tabs">
              {mine.map((t) => (
                <li key={t.id}>
                  <button type="button" class="tg-lnk" aria-pressed={ready && typed === t.url} disabled={busy} title={t.url} onClick={() => { setTyped(t.url); setTitle(t.title); setError(""); }}>
                    <SiteTile url={t.url} title={t.title} />
                    <span class="ti" dir="auto">{teamPageName(t)}</span><span class="ho">{unicodeHost(hostOf(t.url))}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p class="tp-small muted">Only you see these. Nothing goes before you press Share.</p>
          </div>
        )}
        {ready && <OfferNotes offer={offer} />}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
