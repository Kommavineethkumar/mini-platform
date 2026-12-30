// The colour an app names as its own. On its own, because the icon (appIcon.ts) asks for it while the app's core is still loading, and
// pictures.ts, which asks too, reads the preview. Pure.

/** The app's `--accent` when it sets one to a plain colour (#rgb, #rrggbb or #rrggbbaa). */
export function accentOf(html: string): string | undefined {
  const m = /--accent\s*:\s*(#[0-9a-f]{3}(?:[0-9a-f]{3}(?:[0-9a-f]{2})?)?)\b/i.exec(html);
  return m ? m[1].toLowerCase() : undefined;
}
