import type { IconName } from "@mini/kit";

export const SURFACES = [
  { id: "play", label: "Play", icon: "zap" },
  { id: "notebook", label: "Notebook", icon: "book" },
  { id: "examples", label: "Examples", icon: "check" },
  { id: "code", label: "Code", icon: "folder" },
  { id: "tools", label: "Tools", icon: "puzzle" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

export type SurfaceId = (typeof SURFACES)[number]["id"];
