// browser.page.transcript.v1: the captions of the video in a tab, as timed plain text, so the Agent can sum a video up without
// watching it. Read-only, same tab and approval rules as browser.read.v1. Captions are what the video's author or a machine wrote
// for the sound: a third party's text, so it is scanned and marked untrusted, and it never appears in a hint or an error.
// A video with no captions, or one that cannot be read right now, is an answer (`available: false` with a reason), not an error.
import { MiniApiError } from "@mini/sdk";
import { scanAll, untrustedEnvelope } from "./core/injection";
import { captionTracksScript, takeTranscriptScript, transcriptScript } from "./core/scripts";
import { fitTranscript, parseCaptions, pickTrack, TRANSCRIPT_MAX_CHARS, type CaptionTrack } from "./core/transcript";
import { hostOf } from "./core/url";
import { evalIn } from "./pages";
import { tabs } from "./state";
import { assertNotBlocked, assertNotStopped, assertStillAllowed, ensureLive, mustBeDriving, pickTab, type TabInput } from "./agentGuard";
import { takeNotes } from "./agentNotes";

export type TranscriptInput = TabInput & { language?: unknown };
export type TranscriptReason = "not_a_video" | "no_captions" | "loading" | "unavailable";

/** Fixed sentences for the Agent: nothing from the page is ever put in one. */
const HINTS: Record<TranscriptReason, string> = {
  not_a_video: "There is no video on this page to read captions of. Use browser.read.v1 to read the page.",
  no_captions: "This video has no captions Mini can read. Say so; do not guess what it says. browser.read.v1 reads the page's own text instead.",
  loading: "The page is still changing. Try again in a moment.",
  unavailable: "Mini could not read the captions this time. Try again in a moment, or use browser.read.v1 for the page's own text.",
};

type TrackInfo = { state: "ok" | "loading" | "not_video" | "none"; videoId: string | null; title: string; durationSeconds: number | null; spoken: string | null; tracks: CaptionTrack[] };
type Taken = "pending" | { ok: boolean; body?: string } | null;
type Answer = { language: string; auto: boolean; languages: string[]; durationSeconds?: number; text: string; truncated: boolean; coveredSeconds: number };

const POLL_MS = 250;
const WAIT_MS = 8000;
const LOADING_WAIT_MS = 3000;
const CACHE_MS = 5 * 60_000;
const CACHE_MAX = 8;
const LANGUAGES_MAX = 20;
/** What was read for a video, kept in memory only: never written anywhere, gone when the Browser app closes. */
const cache = new Map<string, { at: number; answer: Answer }>();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const code = (s: unknown): string => (typeof s === "string" && /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8}){0,3}$/.test(s) ? s : "");

function cleanLanguage(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const c = typeof v === "string" ? code(v.trim()) : "";
  if (!c) throw new MiniApiError("invalid_input", "language must be a language code such as en or pt-BR.");
  return c;
}

const videoOf = (info: TrackInfo) => (info.videoId ? { videoId: info.videoId } : {});

/** The page's caption data, looked at again for a moment while the player is catching up with the address. */
async function readTracks(tabId: string, input: TranscriptInput): Promise<TrackInfo> {
  const until = Date.now() + LOADING_WAIT_MS;
  for (;;) {
    const info = await evalIn<TrackInfo>(tabId, captionTracksScript);
    if (info?.state !== "loading" || Date.now() >= until) return info;
    await assertStillAllowed(tabId, input);
    await sleep(POLL_MS);
  }
}

/** Fetches one caption file in the page and waits for it. Null when it could not be read. */
async function fetchBody(tabId: string, track: CaptionTrack, input: TranscriptInput): Promise<string | null> {
  const key = `__miniCaptions_${crypto.randomUUID()}`;
  if ((await evalIn<boolean>(tabId, transcriptScript(key, track.src))) !== true) return null;
  const until = Date.now() + WAIT_MS;
  while (Date.now() < until) {
    await assertStillAllowed(tabId, input);
    const got = await evalIn<Taken>(tabId, takeTranscriptScript(key));
    if (got !== "pending") return got?.ok && typeof got.body === "string" ? got.body : null;
    await sleep(POLL_MS);
  }
  await evalIn(tabId, takeTranscriptScript(key)).catch(() => undefined);
  return null;
}

export async function transcriptAction(input: TranscriptInput) {
  await assertNotStopped(input);
  const wanted = cleanLanguage(input?.language);
  const t = await pickTab(input);
  mustBeDriving(t);
  assertNotBlocked(t);
  await ensureLive(t);
  const tab = tabs.value.tabs.find((x) => x.id === t.id) ?? t;
  const info = await readTracks(t.id, input);
  const title = typeof info?.title === "string" ? info.title : tab.title;
  const source = hostOf(tab.url) || "the page";

  const reply = (body: { available: true; videoId?: string } & Answer | { available: false; reason: TranscriptReason }) => {
    const text = "text" in body ? body.text : "";
    const injection = scanAll([title, text]);
    const notes = takeNotes(t.id);
    return {
      tabId: t.id, url: tab.url, title, ...body,
      ...("reason" in body ? { hint: HINTS[body.reason] } : {}),
      injection, untrusted: untrustedEnvelope(source, ["title", "text"], injection),
      ...(notes.length ? { notes } : {}),
    };
  };
  const no = (reason: TranscriptReason) => reply({ available: false, reason });

  if (!info || info.state === "not_video") return no("not_a_video");
  if (info.state === "loading") return no("loading");
  const track = info.state === "ok" ? pickTrack(info.tracks ?? [], wanted, info.spoken) : null;
  if (!track) return no("no_captions");

  const languages = [...new Set((info.tracks ?? []).filter((x) => !x.translated).map((x) => code(x.lang)).filter(Boolean))].slice(0, LANGUAGES_MAX);
  // A private tab's video is not remembered at all.
  const key = tab.private ? "" : `${info.videoId ?? tab.url}|${track.lang}|${track.auto ? "auto" : "own"}`;
  const hit = key ? cache.get(key) : undefined;
  if (hit && Date.now() - hit.at < CACHE_MS) return reply({ available: true, ...videoOf(info), ...hit.answer });

  const body = await fetchBody(t.id, track, input);
  const cues = body ? parseCaptions(body) : [];
  if (!cues.length) return no("unavailable");
  const answer: Answer = { language: code(track.lang), auto: track.auto, languages, ...(info.durationSeconds ? { durationSeconds: info.durationSeconds } : {}), ...fitTranscript(cues, TRANSCRIPT_MAX_CHARS) };
  if (key) {
    cache.delete(key);
    cache.set(key, { at: Date.now(), answer });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  }
  return reply({ available: true, ...videoOf(info), ...answer });
}
