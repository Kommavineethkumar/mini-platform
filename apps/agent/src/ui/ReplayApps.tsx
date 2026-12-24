// Replay (labs, app setting `labsReplay`): the world at this step as one box per app the chat changed, the hub's "the
// world panel only shows apps the run touched, so a Notes-only run shows one box". Each box lists that app's files as
// they were at the cut, and what was done there that no rewind takes back: steps that left Mini, and changes made with no
// kept copy. A box is marked when something in it changed after the cut. Apps the chat only read are named on one line.
// It only shows: there is nothing to press here, so it can never run, send or write anything. Round two hundred and thirty:
// each line shows a card or routing number in a file's name or a step's title masked.
import { Pill } from "@mini/kit";
import type { StepUndo, WorldApp, WorldAt, WorldFile, WorldStep } from "../core/replay-world";
import { shownMasked } from "./numbersShown";

/** The mark beside a step in the world view's list: whether what it did can be taken back. `none` has no mark. */
export const UNDO_MARK: Record<StepUndo, { text: string; kind: "ok" | "warn" | "neutral" } | undefined> = {
  back: { text: "Can be taken back", kind: "ok" },
  outside: { text: "Can't be taken back", kind: "warn" },
  uncopied: { text: "No copy kept", kind: "neutral" },
  read: { text: "Read only", kind: "neutral" },
  none: undefined,
};

/** The mark for a step with no kept copy whose app named its own way back (core/replay-inverse.ts). */
export const INVERSE_MARK = { text: "Its app can take it back", kind: "ok" } as const;

/** The mark beside a step: `INVERSE_MARK` where its app can take it back, else by what it left behind. */
export const markOf = (s: Pick<WorldStep, "undo" | "inverse">) => (s.undo === "uncopied" && s.inverse ? INVERSE_MARK : UNDO_MARK[s.undo]);

/** A file's line in its app's box: "src/a.ts: changed later". */
const FILE_STATE: Record<WorldFile["state"], string> = {
  same: "as it is now",
  changed: "changed later",
  made_later: "not made yet",
  removed_later: "removed later",
  absent: "not there",
  unknown: "no copy kept",
};

/** The plain lines of one app's box, in the order they are shown. */
export function appLines(a: WorldApp): { text: string; later: boolean }[] {
  const out: { text: string; later: boolean }[] = a.files.map((f) => ({ text: `${f.label}: ${FILE_STATE[f.state]}`, later: f.laterChanges > 0 }));
  for (const o of a.outside) {
    out.push(o.later
      ? { text: `After this point: ${o.step.title}. It left Mini, so no rewind takes it back.`, later: true }
      : { text: `${o.step.title}: done, and it can't be taken back`, later: false });
  }
  for (const o of a.uncopied) {
    const back = o.step.inverse ? `${a.name} can take it back from its step.` : "";
    out.push(o.later
      ? { text: `After this point: ${o.step.title}, with no copy kept. ${back || "It stays as it is."}`, later: true }
      : { text: `${o.step.title}: no copy kept${back ? `. ${back}` : ""}`, later: false });
  }
  return out;
}

/** The boxes, one per app the chat changed, at the world view's cut. */
export function ReplayApps({ at }: { at: Pick<WorldAt, "apps" | "readOnly"> }) {
  if (!at.apps.length && !at.readOnly.length) return null;
  return (
    <div class="ag-replay-apps" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
      <b id="ag-replay-apps-h">{at.apps.length ? "Apps this chat changed" : "Apps this chat used"}</b>
      {at.apps.length > 0 && (
        <ul aria-labelledby="ag-replay-apps-h" style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 280px), 1fr))", gap: "var(--sp-15)" }}>
          {at.apps.map((a, i) => {
            const id = `ag-replay-app-${i}`;
            const lines = appLines(a);
            return (
              <li key={a.key} class="ag-replay-app" data-app={a.key} data-differs={a.differs ? "" : undefined} aria-labelledby={id}
                style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0, padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", border: "var(--bw) solid var(--hair)", background: a.differs ? "var(--agent-wash)" : "transparent" }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-1)" }}>
                  <b id={id}>{a.name}</b>
                  {a.differs && <Pill kind="agent">Changes after this point</Pill>}
                </div>
                <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
                  {lines.map((l, j) => (
                    <li key={j} class={l.later ? undefined : "muted"} style={{ overflowWrap: "anywhere" }}>{shownMasked(l.text)}</li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
      {at.readOnly.length > 0 && <span class="muted">Only read: {at.readOnly.join(", ")}.</span>}
    </div>
  );
}
