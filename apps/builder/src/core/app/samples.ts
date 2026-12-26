// Sample answers: what the preview says in place of a website or another app (docs/design/builder-app-capabilities.md,
// "Sample answers"). The preview has no network and no other apps, so an app about live rates used to show only its "could not
// load" state there, and its worked example could never be tried. The app brings a short answer for each thing it reads:
//
//   <script type="application/json" data-mini-sample="https://api.example.com/v1/latest">{"rates":{"EUR":0.9}}</script>
//   <script type="application/json" data-mini-sample="notes.list.v1">{"notes":[]}</script>
//
// Only the preview and the smoke run read it, and the preview says on the page that the data is a sample. An installed app
// never does: there `mini.fetch` and `mini.use` answer with the real thing or fail. The smoke run's last pass (Started fresh)
// goes without, so an app that cannot cope when a site is away is still caught.
// Pure: no DOM, no Preact.
import { attrsOf } from "./look";

export const SAMPLE_ATTR = "data-mini-sample";
export const SAMPLE_LIMITS = { max: 8, chars: 20_000 } as const;

export interface AppSample {
  /** The address without its query, or the id of another app's action, of website data or of a website API's call. */
  of: string;
  /** The answer, as JSON text. */
  body: string;
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** An action's id, or the id of website data (webData.ts) or of a website API's call (siteCalls.ts), for which the preview has rows of its own when the app brings none. */
const ID_RE = /^(?:[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\.v\d+|d_[a-z0-9]{6,40}|[a-z0-9][a-z0-9.:-]*\/[a-z][a-z0-9_]*)$/;

/** The sample answers of an app's page, and what is wrong with the rest, written for the model. */
export function readSamples(html: string): { samples: AppSample[]; problems: Array<{ at: number; message: string }> } {
  const samples: AppSample[] = [];
  const problems: Array<{ at: number; message: string }> = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = attrsOf(m[1] ?? "");
    const given = attrs.get(SAMPLE_ATTR)?.trim();
    if (given === undefined) continue;
    const of = given.replace(/[?#].*$/, "");
    const bad = (message: string) => problems.push({ at: m.index ?? 0, message: `The sample answer for "${of.slice(0, 80)}" ${message}` });
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(of) && !ID_RE.test(of)) {
      bad('needs the https address the app reads (without its query) or the id of an action it reads with mini.use.');
      continue;
    }
    const body = (m[2] ?? "").trim();
    try {
      JSON.parse(body);
    } catch {
      bad("is not valid JSON. Write a short, whole answer in the shape the site gives, with no comments.");
      continue;
    }
    if (body.length > SAMPLE_LIMITS.chars) bad("is too long. A few entries are enough.");
    else if (samples.length < SAMPLE_LIMITS.max) samples.push({ of, body });
  }
  return { samples, problems };
}

/** How the builder writes one (prompt.ts). */
export const SAMPLES_BUILD_TEXT = `- Sample answers, so the preview shows the app working: Builder's preview has no internet and no other apps, so for each address given to mini.fetch and each action read add one block before the main script: <script type="application/json" ${SAMPLE_ATTR}="https://api.example.com/v1/latest">{"rates":{"EUR":0.92}}</script>, the address without its query (or the action's id), and a short answer in exactly the shape that site gives. Only the preview uses it, and marks the page as sample data. The app must still say so plainly when a real call fails, and never show made-up data itself.`;
