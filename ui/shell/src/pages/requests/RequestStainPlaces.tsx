// Stain (Labs, off by default; round one hundred and nineteen, round one hundred and sixteen's gap "in Requests"): on the
// Requests page, under a waiting stained request's details, the marked values the Agent had put into Mini, each with "The
// Agent put it in" and an Open for each note or file, as Mini's own approval card shows them (frame/ApprovalCard.tsx
// `StainValues`). Read once per request shown with the same `useStainPlaces` (state/stainPlaces.ts `readStainPlaces`: the
// read-only `agent.stain.places.v1`, as the person, after reading the Stain switch again), never for a card or routing number.
// Only values that have places are listed, so nothing new shows unless there is somewhere to go. An Open only shows the note
// or file beside what is in front: it never answers the request. Round one hundred and thirty-seven: when the view comes back
// while the request stays shown, Notes' Trash is asked again for the notes listed (frame/useStainPlaces.ts) and the marks follow.
// Round one hundred and forty-three: it asks the Agent's places again instead (`rereadStainPlaces`, then the same Trash check),
// so a note or file the run wrote while the request was shown is listed; where the place the keyboard was on goes, the
// keyboard stays in its row or the list.
// Round one hundred and sixty-seven: an answer asked again with no places at all takes the last ones away (frame/
// useStainPlaces.ts `laidAgain`); the rows go as on a first open with none, the box stays with its status line.
// Round one hundred and seventy-three (round one hundred and sixty-seven's gap "an empty Requests box saying in words that the
// places went"): the box left empty that way says so in one muted line (`PLACES_GONE_LINE`) where the rows were, and the
// list the keyboard lands on is described by it; the line goes once an answer lists a place again. Words only.
import { useId, useMemo, useRef, useState } from "preact/hooks";
import type { ApprovalRequest } from "@mini/types";
import { LinkButton } from "@mini/kit";
import { useOpenFocusKept, useStainPlaces } from "../../frame/useStainPlaces";
import { openStainPlace, placeButton, placeFailedSaid, placeLabel, placeOpenedSaid, placeTitle, placeTrashSaid, readStainPlaces, rereadStainPlaces, type StainPlace } from "../../state/stainPlaces";
import { stainOf, stainValueLines } from "../../state/trustModel";
import { PLACES_LEAD } from "../settings/StainKept";

/** Said where the rows were once an answer asked again took this request's last places away (round one hundred and seventy-three). */
export const PLACES_GONE_LINE = "The Agent no longer keeps a note or file for these values, so there is nothing to open.";

/** Whether the Requests page asks where a request's marked values went: a waiting request that is not a question, lab on. */
export const asksStainPlaces = (r: Pick<ApprovalRequest, "status" | "kind">, labOn: boolean): boolean =>
  labOn && r.status === "pending" && r.kind !== "question";

/**
 * The marked values of request `r` that the Agent had put into Mini, each with its Opens, while `on` (the Stain lab). Nothing
 * while there are none, with the lab off, on a refusal or a failure. `read` and `open` default to the shell's own.
 */
export function RequestStainPlaces({ r, on, read = readStainPlaces, open = openStainPlace }: {
  r: ApprovalRequest; on: boolean; read?: typeof readStainPlaces; open?: (p: StainPlace) => boolean;
}) {
  const st = useMemo(() => stainOf(r), [r.id]);
  const values = st?.values ?? [];
  const places = useStainPlaces(r.id, values, asksStainPlaces(r, on) && values.length > 0, (asks) => read(asks), (asks) => rereadStainPlaces(asks));
  const [said, setSaid] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const shownFor = useRef("");
  const goneId = useId();
  useOpenFocusKept(list, ".req-open-place", places);
  if (!asksStainPlaces(r, on) || !places) return null;
  const lines = stainValueLines(st);
  const rows = values.slice(0, lines.length).flatMap((v, i) => {
    const went = places.get(v.value);
    return went?.length ? [{ i, text: lines[i] ?? "", went }] : [];
  });
  // Round one hundred and sixty-seven: where an answer asked again takes the last places away, the rows go but the box, its
  // list and its status line stay for this request, so the keyboard lands on the list and the line is untouched.
  if (rows.length) shownFor.current = r.id;
  if (!rows.length && shownFor.current !== r.id) return null;
  // The keyboard stays on the button (put back there if the opened view took it); a note in Trash is not opened.
  const press = (p: StainPlace, btn: EventTarget | null) => {
    if (p.app === "notes" && p.trashed) { setSaid(placeTrashSaid(p)); return; }
    setSaid(open(p) ? placeOpenedSaid(p) : placeFailedSaid(p));
    if (btn instanceof HTMLElement) setTimeout(() => { if (btn.isConnected && document.activeElement !== btn) btn.focus(); }, 0);
  };
  return (
    <div class="card req-stain-places" style={{ padding: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <h3 class="cap" style={{ margin: 0 }}>Where the Agent put these values</h3>
      <ul aria-label="Values from a web page" aria-describedby={rows.length ? undefined : goneId} ref={list} tabIndex={-1} style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-2)", fontSize: "var(--fs-sm)", overflowWrap: "anywhere", outline: "none" }}>
        {rows.map((row) => (
          <li key={row.i}>
            <span class="muted">{row.text}</span>
            <span data-stain-places="" style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "0 var(--sp-2)", fontSize: "var(--fs-meta)" }}>
              <span>{PLACES_LEAD}</span>
              {row.went.map((p) => (
                <LinkButton key={p.app === "notes" ? p.note : p.path} tone="muted" size="sm" class="req-open-place" label={placeLabel(p)}
                  title={placeTitle(p)} onClick={(e: Event) => press(p, e.currentTarget)}>{placeButton(p)}</LinkButton>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {!rows.length && <p id={goneId} class="muted" data-stain-places-gone="" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{PLACES_GONE_LINE}</p>}
      <div class="muted" role="status" data-stain-places-said="" style={{ fontSize: "var(--fs-sm)" }}>{said}</div>
    </div>
  );
}
