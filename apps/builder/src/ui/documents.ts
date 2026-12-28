// Mini's script that shows a PDF or an Office file (ui/filetext/src/show), for the preview: an installed app loads it from Mini, and the
// preview's page has no network, so Builder fetches it and hands over its text (core/preview.ts `documents`).
const ADDRESS = "/shared/v1/documents.js";
/** Far more than it is: what comes from elsewhere is not handed on without end. */
const MOST = 8_000_000;

let kept: Promise<string> | null = null;

/** Its text, fetched once, or "" where Mini has none or can't be reached; then it is asked for again next time. */
export function documentsScript(): Promise<string> {
  kept ??= (async () => {
    const answer = await fetch(ADDRESS, { credentials: "omit", signal: AbortSignal.timeout(10_000) });
    if (!answer.ok || !/javascript/.test(answer.headers.get("content-type") ?? "")) return "";
    const text = await answer.text();
    return text.length > MOST ? "" : text;
  })().catch(() => "").then((text) => { if (!text) kept = null; return text; });
  return kept;
}
