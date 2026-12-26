// A question for access, answered in its inbox row (state/accessAsked.ts): whoever looks after the place lets that person change things
// with one press, and can take it back from the toast. The reply is written for them and waits for their own "Send".
import { useEffect, useId, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mayAskAccess, readAccessAsked, type AccessAsked } from "../state/accessAsked";
import { answerAt, closeAnswer, openAnswer, readerOf, typeAnswer } from "../state/inboxAnswer";
import type { InboxItem } from "../state/inboxLogic";
import { placeName } from "../state/starters";
import { connection } from "../state/store";
import { grantWords } from "../state/whoCanSee";
import { accessTurn, doDeed } from "../state/whoCanSeeStore";

export function InboxAccess({ it, fresh }: { it: InboxItem; fresh: boolean }) {
  const [asked, setAsked] = useState<AccessAsked | null>(null), [busy, setBusy] = useState(false), id = useId();
  const read = fresh && mayAskAccess(it), done = answerAt(it.key).phase === "done";
  useEffect(() => {
    let last = true;
    const me = readerOf(it.account);
    // Without an answer the row stays the message it is, and the place's own list still has the change.
    if (read && me) readAccessAsked(it, me).then((a) => {
      if (!last) return;
      setAsked(a);
      // It was taken back: the reply that waits would say something that is not so any more.
      if (a && answerAt(it.key).text === grantWords(a.deed, a.scope, placeName(a.scope)).reply) { typeAnswer(it.key, ""); closeAnswer(it.key); }
    }, () => { if (last) setAsked(null); });
    else setAsked(null);
    return () => { last = false; };
  }, [it.key, it.note.createdAt, read, accessTurn.value]);
  if (!asked || !read || done) return null;
  const { scope, deed } = asked, words = grantWords(deed, scope, placeName(scope));
  const let_ = async () => {
    setBusy(true);
    if (await doDeed(scope, deed)) {
      setAsked(null);
      if (!answerAt(it.key).text) { openAnswer(it.key); typeAnswer(it.key, words.reply); }
    }
    setBusy(false);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own
    <div class="inbox-picks" role="group" aria-label={`Access for ${deed.name}`}>
      <Button size="sm" busy={busy} disabled={busy || connection.value !== "online"} title={connection.value !== "online" ? "You are offline" : undefined} describedBy={id} onClick={() => void let_()}>{words.press}</Button>
      <p class="inbox-reads" id={id}>{words.now}</p>
    </div>
  );
}
