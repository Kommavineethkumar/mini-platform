// Shared structured "Work Blueprint" contract for cross-app hand-offs and headless actions
// across Canvas, Creative, Builder, and Agent.
//
// Strictly additive and loosely coupled:
// - Any app that does not understand `WorkBlueprint` ignores it and falls back to plain text (`prefill` / `groups`).
// - Never carries people's names, voter identities, private chat transcripts, or app-internal ids.
// - Every field is bounded by `WORK_BLUEPRINT_LIMITS` and validated strictly on arrival (`readWorkBlueprint`).

export const WORK_BLUEPRINT_V = 1 as const;

export const WORK_BLUEPRINT_LIMITS = {
  title: 120,
  summary: 400,
  stages: 8,
  stageLabel: 40,
  stageAbout: 140,
  controls: 8,
  controlLabel: 40,
  controlAbout: 120,
  options: 6,
  option: 24,
  decisions: 12,
  items: 20,
  item: 160,
  kitId: 40,
} as const;

export type BlueprintSource = "canvas" | "creative" | "builder" | "agent";

export interface BlueprintStage {
  label: string;
  about?: string;
  /** True when the workflow pauses for the person's check before continuing past this stage. */
  stop?: boolean;
}

export type BlueprintControl =
  | {
      label: string;
      kind: "choice";
      options: string[];
      start?: string;
      about?: string;
    }
  | {
      label: string;
      kind: "toggle";
      start?: boolean;
      about?: string;
    };

export interface WorkBlueprint {
  v: 1;
  source: BlueprintSource;
  title: string;
  summary?: string;
  stages?: BlueprintStage[];
  controls?: BlueprintControl[];
  decisions?: string[];
  items?: string[];
  /** Optional Board Kit id (portable across Canvas and Builder). */
  kitId?: string;
}

/** Mapped input ready for Builder's Agent setup maker or `builder.setup.create.v1`. */
export interface BlueprintSetupDraft {
  name: string;
  about: string;
  method: string;
  stages: { label: string; about?: string }[];
  controls: (
    | { label: string; about?: string; shape: "steps"; options: string[]; start: string }
    | { label: string; about?: string; shape: "switch"; start: boolean }
  )[];
  kitId?: string;
}
