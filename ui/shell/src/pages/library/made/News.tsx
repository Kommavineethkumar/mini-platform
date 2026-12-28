// A made app's page: what whoever made it wrote about the version offered now, for somebody who has the app. Somebody new to it reads what it
// is for instead.
import { newLines } from "../../../state/updatesModel";
import type { PartProps } from "./parts";

/** What fits beside the app; its details have every word. */
const MOST = 4;

export function News({ app }: PartProps) {
  const updates = app.member.state === "update", lines = app.member.app && !app.retired ? newLines(app.entry.whatsNew ?? undefined, MOST) : [];
  if (!lines.length) return null;
  return (
    <section class="made-part" aria-labelledby="made-news-h">
      <h2 id="made-news-h">New in version {app.version}</h2>
      <ul class="made-news">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      {updates && !app.entry.permissionsAdded?.length && <p class="made-sm">What you put in stays when you update.</p>}
    </section>
  );
}
