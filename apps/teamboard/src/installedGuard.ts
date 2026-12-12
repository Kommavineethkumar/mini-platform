// Another app's action, called only when an installed app provides it. Calling one nobody provides is a failed request (a 404
// the host logs as an error), so the installed actions are asked first (kept for a few seconds) and a missing one is refused up
// front with the host's own words. An unreadable list says nothing: the call is tried, as it was before.
// Pure helper kept free of `@mini/sdk` so QuickJS workers can import it without bundling the browser UI SDK.
export type Listing = { actions?: { id?: string }[] } | null | undefined;

export function installedGuard(
  listActions: () => Promise<Listing>,
  now: () => number = Date.now,
): (action: string) => Promise<void> {
  let known: { ids: Set<string>; at: number } | null = null;
  return async (action) => {
    if (!known || now() - known.at > 5000) {
      const r = await Promise.resolve().then(listActions).catch(() => null);
      known = r && Array.isArray(r.actions) ? { ids: new Set(r.actions.map((a) => String(a.id))), at: now() } : null;
    }
    if (known && !known.ids.has(action)) throw new Error(`No installed app provides ${action} here.`);
  };
}
