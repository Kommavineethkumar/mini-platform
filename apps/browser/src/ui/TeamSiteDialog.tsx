// "Note about this site for the team": what teammates have written there already, and room for a note of one's own. Everything that goes
// is on it: the site, the words, and how long they stand.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, Select, TextArea } from "@mini/kit";
import { LASTS, SITE_NOTE_MAX, cleanSiteNote, notesOn, siteName, untilOf, untilWords, type Lasts, type TeamSiteRow } from "../core/teamSites";
import { useOcclusion } from "../tabActions";
import { teamPlace, teamSites } from "../teamPages";
import { removeSiteNote, saveSiteNote, teamSiteAsk } from "../teamSites";
import { Scrolls } from "./Scrolls";
import "./TeamPages.css";

export function TeamSiteDialog() {
  const ask = teamSiteAsk.value;
  return ask && <Ask key={ask.row?.id ?? ask.site} {...ask} />;
}

function Ask({ site, nearby, row }: NonNullable<typeof teamSiteAsk.value>) {
  useOcclusion(true, "team-site");
  const [text, setText] = useState(row?.text ?? "");
  const [lasts, setLasts] = useState<Lasts | "same">(row?.until ? "same" : "always");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("textarea")?.focus(); }, []);
  const close = () => { if (!pressed.current) teamSiteAsk.value = null; };
  const run = async (change: () => Promise<string | null>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await change();
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamSiteAsk.value = null;
  };
  const now = Date.now(), name = siteName(site), others: TeamSiteRow[] = row ? [] : notesOn(teamSites.value, site, now), empty = !cleanSiteNote(text);
  const save = () => { if (!empty) void run(() => saveSiteNote(site, text, lasts === "same" ? row?.until : untilOf(lasts, Date.now()), row)); };
  return (
    <Dialog title={row ? "Edit note" : "Note about this site"} sub={`Everyone in ${teamPlace.value.name} sees it when they open ${name}.`} width={420} typed={[text, lasts]} onClose={close}
      footer={<>
        {row && <Button kind="danger" disabled={busy} onClick={() => void run(() => removeSiteNote(row.id))}>Remove</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy || empty} onClick={save}>{row ? "Save" : "Add"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for Add; the button itself is in the footer */}
      <div ref={body} class="tp-ask" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); save(); } }}>
        {others.length > 0 && (
          <Scrolls as="ul" class="ts-has" label={`Notes on ${name}`} of={others.length}>
            {others.map((o) => <li key={o.id} dir="auto"><b>{o.mine ? "You" : o.by.name || "A teammate"}</b>{": "}{o.text}</li>)}
          </Scrolls>
        )}
        <TextArea label="What to know here" value={text} onInput={setText} rows={3} maxLength={SITE_NOTE_MAX} disabled={busy} placeholder="Resets every night at 2" />
        <Select label="Show it" value={lasts} onChange={setLasts} disabled={busy}
          options={[...(row?.until ? [{ value: "same" as const, label: `Still ${untilWords(row.until, now)}` }] : []), ...LASTS]} />
        <p class="tp-small muted">Only the site’s name goes with it, not the page you’re on. You aren’t told who opens it.</p>
        {nearby && <ul class="tp-look"><li><Icon name="warn" size={14} />Only people on the same network as you can open this site.</li></ul>}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
