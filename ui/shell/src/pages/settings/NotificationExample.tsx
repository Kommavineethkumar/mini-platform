// Settings › Notifications: a small drawing of what a notification looks like, with the words the host would send: only the short
// line, or with "Show details" on the request itself (`delivery.rs`, Level::Glance and Level::Full).
import * as MINI from "@mini/types/appIds";
import { useRef } from "preact/hooks";
import { useNewWords } from "../common/hooks";
import { AppIcon } from "../common/ui";
import { exampleBody } from "../../state/notificationsLogic";

export function NotificationExample({ details }: { details: boolean }) {
  const body = exampleBody(details), words = useRef<HTMLSpanElement>(null);
  useNewWords(words, body);
  return (
    <figure class="ntf-ex" data-testid="notification-example">
      <figcaption>Example</figcaption>
      <div class="ntf-ex-card">
        <AppIcon appId={MINI.notes} name="Notes" category="work" size={28} />
        <div class="ntf-ex-tx"><b>Notes</b><span ref={words}>{body}</span></div>
        <span class="ntf-ex-at">now</span>
      </div>
    </figure>
  );
}
