// What was said in a recording, written out by the speech model on this computer. The sound goes nowhere else: only the model that
// Mini calls "local_speech" is asked, never a provider's.
import { mini } from "@mini/sdk";
import { base64Of } from "../pictures/host";
import { RATE, SILENT, piecesOf, wavOf } from "./model";
import { samplesOf } from "./player";

interface Provider { id?: unknown; kind?: unknown; available?: unknown; speech?: { transcribe?: unknown } }
/** There is no speech model on this computer yet: Voice can get one. */
export class NoModel extends Error {}

async function model(): Promise<string> {
  const out = await mini.cap<{ providers?: Provider[] } | null>("model", "models", {});
  const own = (Array.isArray(out?.providers) ? out.providers : []).find((p) => p.kind === "local_speech" && p.available !== false && !!p.speech?.transcribe);
  if (typeof own?.id !== "string") throw new NoModel();
  return own.id;
}
/** Said again at once when the note was closed before the words were there. */
const done = new Map<string, string>();

/** The words of the recording at `path`. `step` hears how far it is, from 0 to 1. */
export async function writtenOut(path: string, step: (share: number) => void): Promise<string> {
  const key = `${mini.context?.workspace ?? ""}\n${path}`, had = done.get(key);
  if (had) return had;
  const provider = await model(), samples = await samplesOf(path, RATE), pieces = piecesOf(samples), out: string[] = [];
  for (const [i, piece] of pieces.entries()) {
    step(i / pieces.length);
    if (!piece.some((v) => Math.abs(v) > SILENT * 2)) continue;
    const r = await mini.cap<{ text?: unknown } | null>("model", "transcribe", { audio: await base64Of(new Blob([wavOf(piece)])), mime: "audio/wav", provider });
    if (typeof r?.text === "string" && r.text.trim()) out.push(r.text.trim());
  }
  const words = out.join(" ").trim();
  if (words) done.set(key, words);
  return words;
}
export function wordsProblem(e: unknown): string {
  const { code, message = "" } = (e ?? {}) as { code?: string; message?: string };
  if (code === "capability_not_granted" || code === "capability_not_declared") return "Notes may not use your models. Allow it in the Library, on the page of Notes.";
  if (code === "timeout") return "The speech model took too long. Try again.";
  return `The words could not be written out. ${message.replace(/^(Error|worker_error):\s*/i, "").trim() || "Try again."}`;
}
