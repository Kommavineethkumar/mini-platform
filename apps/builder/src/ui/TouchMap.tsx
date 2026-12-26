// What it can touch in Builder (Labs `labs.touch`, portal.html#touch: "Builder (what you will ask)"): the draft's
// permissions drawn as the same map a person reads when they install, with what the code uses beside what it asks. Model
// and words in ../core/touch.ts. Nothing here can be pressed: tiles are list items and the plain words are text, so the map
// adds no Tab stop; the permission toggles above it stay the only way to change what the app asks.
import { Icon } from "@mini/kit";
import { usedCapabilities } from "../core/capabilities";
import { codeLines, draftAreas, plainLines, summaryLine, tileWords } from "../core/touch";
import type { Draft } from "../core/types";

export function TouchMap({ draft }: { draft: Draft }) {
  // An app made in the chat is read from its own page (`appCapabilities`), so what it asks is what it uses; its draft's files are the blueprint's.
  const used = draft.app ? draft.capabilities.map((c) => c.id) : usedCapabilities(draft.files.worker, draft.files.view);
  const areas = draftAreas(draft.capabilities, used);
  const name = draft.name.trim() || "The app";
  const lines = plainLines(name, areas);
  const code = codeLines(areas);
  const hasMissing = areas.some((a) => a.tiles.some((t) => t.missing));
  return (
    <section class="bd-touch" aria-label="What a person sees at install" data-testid="builder-touch">
      <div class="bd-touch-head">
        <h3 class="cap-t">At install, people see this map</h3>
        <span class="bd-touch-legend" aria-hidden="true">
          <span><i class="bd-touch-key" data-k="lit" />Asks for</span>
          <span><i class="bd-touch-key" data-k="amber" />Sensitive</span>
          {hasMissing && <span><i class="bd-touch-key" data-k="missing" />Code uses, not asked</span>}
        </span>
      </div>
      <p class="bd-touch-summary">{summaryLine(areas)}</p>
      {code.map((l) => <p key={l} class="bd-touch-code">{l}</p>)}
      <div class="bd-touch-areas">
        {areas.map((a) => (
          <section key={a.id} aria-labelledby={`bd-touch-${a.id}`}>
            <div class="bd-touch-area-h" id={`bd-touch-${a.id}`}>{a.name}</div>
            <ul class="bd-touch-tiles">
              {a.tiles.map((t) => (
                <li key={t.id} class="bd-touch-tile" data-cap={t.id} data-state={t.state} data-amber={t.amber || undefined}
                  data-unused={t.unused || undefined} data-missing={t.missing || undefined} title={t.state === "lit" ? t.info.sentence : undefined}>
                  <Icon name={t.icon} size={13} />
                  <span class="bd-touch-name">{t.name}</span>
                  {t.missing ? <span class="bd-touch-tag" data-k="missing">Not asked</span> : t.unused && !t.automatic ? <span class="bd-touch-tag" data-k="unused">Not used yet</span> : null}
                  <span class="sr-only">{tileWords(t)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {lines.length > 0 && (
        <div class="bd-touch-says">
          <div class="bd-touch-says-h">In plain words</div>
          <ul>
            {lines.map((l) => (
              <li key={l.id} data-cap={l.id}>
                <span class="bd-touch-dot" data-amber={l.amber || undefined} aria-hidden="true" />
                <span class="bd-touch-says-text"><span>{l.text}</span><span class="muted bd-touch-notes">{l.notes.join(" · ")}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p class="muted small bd-touch-foot">This only shows what the app will ask. Nothing is allowed until each person who installs it says yes.</p>
    </section>
  );
}
