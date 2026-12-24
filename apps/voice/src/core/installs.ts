// The speech models that can be downloaded to this computer, as the host's `speech/catalog` lists them, and the words
// Voice settings shows for each.

export interface SpeechPack {
  id: string;
  role: "transcribe" | "speak";
  name: string;
  detail: string;
  /** What installing would download now: the model, plus the engine when it is not there yet. */
  bytes: number;
  licence: string;
  notice?: string;
  state: "available" | "installing" | "installed" | "failed" | "unsupported";
  received?: number;
  total?: number;
  error?: string;
}

export interface SpeechPacks {
  /** False on a kind of computer the engine is not published for. */
  supported: boolean;
  items: SpeechPack[];
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const STATES: SpeechPack["state"][] = ["available", "installing", "installed", "failed", "unsupported"];

/** Read a `speech/catalog` answer, dropping rows this build cannot show. */
export function readPacks(raw: unknown): SpeechPacks {
  const o = (raw && typeof raw === "object" ? raw : {}) as { supported?: unknown; items?: unknown };
  const items: SpeechPack[] = [];
  for (const r of Array.isArray(o.items) ? (o.items as Record<string, unknown>[]) : []) {
    if (!r || typeof r !== "object") continue;
    const id = str(r.id);
    const role = r.role === "transcribe" || r.role === "speak" ? r.role : null;
    const state = STATES.find((s) => s === r.state);
    if (!id || !role || !state) continue;
    items.push({
      id, role, state, name: str(r.name) || id, detail: str(r.detail), bytes: num(r.bytes), licence: str(r.licence),
      ...(str(r.notice) ? { notice: str(r.notice) } : {}),
      ...(state === "installing" ? { received: num(r.received), total: num(r.total) } : {}),
      ...(str(r.error) ? { error: str(r.error) } : {}),
    });
  }
  return { supported: o.supported !== false, items };
}

export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/** Whole percent of a download, or null before the size is known. */
export function percent(p: Pick<SpeechPack, "received" | "total">): number | null {
  if (!p.total) return null;
  return Math.min(100, Math.floor(((p.received ?? 0) / p.total) * 100));
}

/** The line under a model's name. */
export function packStatus(p: SpeechPack): string {
  switch (p.state) {
    case "installed": return "Installed on this computer";
    case "installing": { const n = percent(p); return n === null ? "Starting…" : `Downloading… ${megabytes(p.received ?? 0)} of ${megabytes(p.total ?? 0)} (${n}%)`; }
    case "failed": return p.error || "The download did not finish.";
    case "unsupported": return "Not available for this kind of computer yet";
    default: return `${megabytes(p.bytes)} download`;
  }
}

export const anyInstalling = (c: SpeechPacks) => c.items.some((p) => p.state === "installing");

/** At least one model here can be downloaded to this computer (or is on its way, or here). */
export const installable = (c: SpeechPacks) => c.items.some((p) => p.state !== "unsupported");
