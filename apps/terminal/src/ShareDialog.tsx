// "Share with …": the text that goes to the workspace, in fields the person can change, and the button that sends it. What stands
// in the fields when it is pressed is what goes; nothing has left this device before that.
import { Banner, Button, Dialog, ErrorNote, TextArea, useKeepFocus } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import { NOTE_MAX, OUTPUT_LINES, coverText, linesLeftOut, problemWith, runLine, secretsIn, stored, type Draft } from "./commandShare";
import { MINE_MOST, type Outgoing, type TeamShare } from "./shareRoom";
import { shareTitle } from "./SharedPanel";
import "./teamShare.css";

const WHY: Record<string, string> = {
  private: "Your shell kept this command private, or it looks like it holds a secret, so it is not filled in. Write it yourself if it may be shared.",
  long: "This command was too long to keep in full. Write or paste it yourself if it matters.",
  unnamed: "The shell did not say what it ran. Write it yourself if it matters.",
};

export function ShareDialog(p: {
  draft: Draft;
  /** The workspace or project. */
  team: string;
  offline: boolean;
  /** My own that sharing this many more bytes takes off the list. */
  makesWay(bytes: number): readonly TeamShare[];
  /** Rejects with words for the screen. */
  onShare(what: Outgoing): Promise<void>;
  onClose(): void;
}) {
  const { draft } = p;
  const [note, setNote] = useState("");
  const [command, setCommand] = useState(draft.command ?? "");
  const [output, setOutput] = useState(draft.output);
  const [busy, setBusy] = useState(false);
  /** Two presses in one moment send it once. */
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  /** The text the person has looked at and called fine, though it looks like a secret. */
  const [fine, setFine] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box); // the warning goes with the button that answers it
  const inOutput = useMemo(() => secretsIn("", output), [output]);
  const found = useMemo(() => secretsIn(command, ""), [command]) + inOutput;
  const text = `${command}\n${output}`, asks = found > 0 && fine !== text;
  const wrong = problemWith(command, output);
  const gone = useMemo(() => p.makesWay(stored(command) + stored(output)), [p.makesWay, command, output]);
  const canCover = asks && inOutput + coverText(command).n > 0;
  const ran = runLine(draft.run);

  const cover = () => { setCommand(coverText(command).text); setOutput(coverText(output).text); };
  const share = async () => {
    if (sending.current || asks || wrong) return;
    sending.current = true;
    setBusy(true); setError(null);
    try { await p.onShare({ command, output, left: draft.left, run: draft.run, note }); } catch (e) { setError((e as Error).message); setBusy(false); } finally { sending.current = false; }
  };

  return (
    <Dialog width={640} onClose={p.onClose} title={draft.command === null ? "Share this text" : "Share this command"}
      sub={`Everyone in ${p.team} can read it. They get a copy of what is below, and nothing more: nobody can type in your terminal.`}
      footer={<><Button onClick={p.onClose}>Cancel</Button><Button kind="primary" icon="share" busy={busy} disabled={busy || asks || !!wrong} onClick={() => void share()}>Share with {p.team}</Button></>}>
      <TextArea label="What should they look at? (optional)" value={note} rows={1} maxLength={NOTE_MAX} onInput={setNote} />
      {draft.command !== null && <TextArea label="Command" mono value={command} onInput={setCommand} rows={Math.min(4, command.split("\n").length)} hint={draft.untold ? WHY[draft.untold] : undefined} />}
      <div class="sharebody" ref={box}>
        <TextArea label={draft.command === null ? "Text" : "What it printed"} mono resizable value={output} onInput={setOutput} rows={draft.gone === "all" ? 2 : 10}
          hint={draft.gone === "all" ? "What it printed has scrolled out of the terminal."
            : draft.left > 0 ? `${linesLeftOut(draft.left)}. The end is here, up to ${OUTPUT_LINES.toLocaleString("en-US")} lines.`
            : draft.gone === "start" ? "The beginning has scrolled out of the terminal." : undefined} />
        <div class="sharefacts">
          <p role="status">{draft.covered > 0
            ? <><b>{draft.covered === 1 ? "1 value that looks like a secret was covered." : `${draft.covered} values that look like secrets were covered.`}</b> Check the rest yourself: this can miss some.</>
            : "Read it through first. Anything private that you leave in goes too."}</p>
          <p>Your name and the time go with it{ran ? <>, and how it ended: {ran}</> : ""}.</p>
          {gone[0] && <p>{gone.length === 1 ? <>This one takes the place of your oldest, <code>{shareTitle(gone[0])}</code>.</> : `This one takes the place of your ${gone.length} oldest.`} You can keep {MINE_MOST} shared, fewer when they are long.</p>}
          {p.offline && <p>You are offline. It goes out when you are back online.</p>}
        </div>
        {asks && (
          <Banner tone="warn" action={<>
            {canCover && <Button size="sm" onClick={cover}>{found === 1 ? "Cover it" : "Cover them"}</Button>}
            <Button size="sm" kind="ghost" onClick={() => setFine(text)}>{found === 1 ? "It may be shared" : "They may be shared"}</Button>
          </>}>{found === 1 ? "Something here looks like a secret." : `${found} things here look like secrets.`}</Banner>
        )}
      </div>
      <ErrorNote error={error ?? (output || command ? wrong : null)} />
    </Dialog>
  );
}
