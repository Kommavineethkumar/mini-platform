// The two windows of the prompt library, for the full view and the side panel alike. Loaded when one of them first opens.
import type { Controller, UiState } from "../controller";
import { PromptFillIn } from "./FillIn";
import { PromptLibrary } from "./Library";

export function PromptWindows({ c, s }: { c: Controller; s: UiState }) {
  return (
    <>
      {s.promptLibrary && <PromptLibrary c={c} s={s} />}
      {s.promptFill && <PromptFillIn key={s.promptFill.n} c={c} fill={s.promptFill} running={!!s.session.running} />}
    </>
  );
}
