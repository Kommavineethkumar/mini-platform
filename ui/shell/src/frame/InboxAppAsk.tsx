// A message about an app that a teammate made with the Builder (state/appAsksStore.ts), in its inbox row: the way to what people ask of
// that app. Whoever made it answers there; whoever asked sees the answer. The subject only names the app.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { lastSaid, mayAskAccess } from "../state/accessAsked";
import { appAskedAbout, openAppAsks } from "../state/appAsksOpen";
import { inboxOpen } from "../state/inbox";
import type { InboxItem } from "../state/inboxLogic";
import { appById } from "../state/store";

export function InboxAppAsk({ it, fresh }: { it: InboxItem; fresh: boolean }) {
  const [about, setAbout] = useState<string | null>(null), read = fresh && mayAskAccess(it);
  useEffect(() => {
    let last = true;
    if (read) lastSaid(it).then((said) => { if (last) setAbout(appAskedAbout(said.filter((m) => !m.removed).pop()?.subject)); }, () => { if (last) setAbout(null); });
    else setAbout(null);
    return () => { last = false; };
  }, [it.key, it.note.createdAt, read]);
  if (!about || !read) return null;
  const name = appById.value.get(about)?.manifest.name;
  return <div class="inbox-picks"><Button size="sm" onClick={() => { openAppAsks(about, { list: true }); }}>{name ? `See what people ask for in ${name}` : "See what people ask for"}</Button></div>;
}
