// "Reply": the words a teammate pointed out, what was said about them so far, and room for the person's own word, before anything goes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, TextArea } from "@mini/kit";
import { REPLY_MAX, cleanReply } from "../core/teamReplies";
import { useOcclusion } from "../tabActions";
import { teamPlace, teamReplies } from "../teamPages";
import { sendReply, teamReplyAsk } from "../teamReplies";
import { useFocusBack } from "./focusFell";
import { Scrolls } from "./Scrolls";
import "./TeamPages.css";

export function TeamReplyDialog() {
  const ask = teamReplyAsk.value;
  return ask && <Ask key={ask.passage.id} {...ask} />;
}

function Ask({ passage }: NonNullable<typeof teamReplyAsk.value>) {
  useOcclusion(true, "team-reply");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("textarea")?.focus(); }, []);
  const close = () => { if (!pressed.current) teamReplyAsk.value = null; };
  const empty = !cleanReply(text);
  const send = async () => {
    if (empty || pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await sendReply(passage, text);
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamReplyAsk.value = null;
  };
  const so = teamReplies.value[passage.id] ?? [], who = passage.mine ? "You" : passage.by.name || "A teammate";
  return (
    <Dialog title={passage.mine ? "Reply about your passage" : `Reply to ${passage.by.name || "a teammate"}`} sub={`Everyone in ${teamPlace.value.name} sees it with the passage.`} width={420} typed={[text]} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || empty} onClick={() => void send()}>Send</Button></>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for Send; the button itself is in the footer */}
      <div ref={body} class="tp-ask" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); void send(); } }}>
        <Scrolls as="blockquote" class="tp-quote" label="The words on the page" of={passage.quote}>{passage.quote}</Scrolls>
        {(passage.say || so.length > 0) && (
          <Scrolls as="ul" class="ts-has" label="What was said about it" of={so}>
            {passage.say && <li dir="auto"><b>{who}</b>{": "}{passage.say}</li>}
            {so.map((r) => <li key={r.id} dir="auto"><b>{r.mine ? "You" : r.by.name || "A teammate"}</b>{": "}{r.reply}</li>)}
          </Scrolls>
        )}
        <TextArea label="Your reply" value={text} onInput={setText} rows={3} maxLength={REPLY_MAX} disabled={busy} />
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
