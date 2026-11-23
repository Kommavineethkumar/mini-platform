// The choices a bot's forms offer, shared by the create flow and the Studio: the tones a bot can take and the models
// it can be given.
import type { BotPersonaPreset } from "../../core/types";
import { modelKey } from "../../platform/common";
import type { UiState } from "../uiState";

/** What a check-in model is for, said the same way wherever one is chosen. */
export const TRIAGE_HINT = "Fast model for scheduled check-ins; automatically escalates to the primary model when something needs attention.";

export const PERSONAS: { value: BotPersonaPreset; label: string }[] = [
  { value: "concise", label: "Concise" },
  { value: "thorough", label: "Thorough" },
  { value: "friendly", label: "Friendly" },
  { value: "skeptical", label: "Skeptical" },
  { value: "custom", label: "Custom" },
];

export const personaLabel = (p: BotPersonaPreset | undefined) => PERSONAS.find((x) => x.value === p)?.label;

/** The models a bot can be given, after the choice that means "none of its own" (`none` says what it then uses). */
export function botModelOptions(s: Pick<UiState, "models">, none = "Same as the composer") {
  return [{ value: "", label: none }, ...s.models.map((m) => ({ value: modelKey(m), label: m.name ?? m.id }))];
}
