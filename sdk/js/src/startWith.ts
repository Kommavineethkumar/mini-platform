// "Start something" from elsewhere in Mini: `openView` with params `{ startWith: "<id>" }` (docs/CONTRACT.md, "view.params").
// An app names the ids it knows and shows the start it has for one. The same ask may arrive twice (the first params and a
// command, or a reload), so what a listener does is to show a step that is ready, never to add something.
//
//   useEffect(() => onStartWith(mini, "first", () => setAsked(true)), []);

/** What this needs of `mini`, so that it can be handed a small stand-in. */
export interface StartWithHost {
  view?: { params?: unknown } | null;
  on(event: "params", fn: (params: Record<string, unknown>) => void): () => void;
}

/** The start that view params ask for, or null. */
export function startWithOf(params: unknown): string | null {
  const id = typeof params === "object" && params !== null ? (params as { startWith?: unknown }).startWith : undefined;
  return typeof id === "string" && id ? id : null;
}

/** Calls `fn` when the view was opened with the start `id`, and each time it is asked for later. Answers how to stop. */
export function onStartWith(mini: StartWithHost, id: string, fn: () => void): () => void {
  let first: unknown;
  try { first = mini.view?.params; } catch { /* not in Mini yet: nothing was asked */ }
  if (startWithOf(first) === id) fn();
  return mini.on("params", (params) => { if (startWithOf(params) === id) fn(); });
}
