// Round two hundred and ninety-six (Stain): a checkpoint's name as Files shows it. Spec: docs/design/mini-vision/LABS-BUILT.md,
// Stain.
//
// A checkpoint's name is whatever `label` its maker passed to `files.checkpoint.create.v1`, which the Agent and other apps can
// call as well as the person, and Files records no maker, so the name can hold words from outside ("From the page: card
// 4242 4242 4242 4242"). The Editor's Diff view masks a card or routing number in it since round two hundred and ninety-three
// (apps/editor/src/App.tsx, `numbersMasked`); Files does the same everywhere it draws the name: the Checkpoints list (each
// row's text, which is its button's accessible name), the rewind scrubber (its ticks, title and spoken value), the bar's dry
// run of a restore (the strip's caption and the sentence Files answers the bar, which the shell shows as given), the bar's
// fill line for a checkpoint id, and the Checkpoints widget's subtitle. A whole number shows as "•••• 4242" (a routing
// number's last three), one inside other words the same way, and a name with none ("Before write", "Manual checkpoint") as
// written. The mask comes before any cut, so a cut can't leave part of a number showing. Only for what is shown: the
// checkpoint keeps its name as written, `files.checkpoint.list.v1` answers it as written, and an id or a restore is sent as
// before. Files has no field that edits a checkpoint's name; the bar's own form for Keep a checkpoint shows the name the
// person types there as typed. Pure; no imports but Files' copy of the rule.
import { numbersMasked } from "./stainNumber";

/** The checkpoint name `label` with every card or routing number in it masked; a name with none is returned as given. */
export function checkpointNameShown(label: string): string {
  return numbersMasked(String(label ?? ""));
}
