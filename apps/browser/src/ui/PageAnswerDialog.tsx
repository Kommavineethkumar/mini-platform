// "Get one thing from a page": the page, what they want from it, and whether it should come again by itself. The answer is not shown
// here: the form closes and the card under the page says it (ui/Jobs.tsx), so the person can go on browsing.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Radio, RadioGroup, Select, textPx } from "@mini/kit";
import { answerPanel, askPage, type Asked } from "../pageAnswer/ask";
import { WANT_MAX, type Speak } from "../pageAnswer/core/types";
import { useOcclusion } from "../tabActions";
import { watchUrl } from "../watch/core/page";
import { PageRow } from "./PageRow";
import "./PageAnswerDialog.css";

type When = "now" | "hour" | "day" | "week";
const WHEN: { value: When; label: string }[] = [
  { value: "now", label: "Now, once" }, { value: "hour", label: "Now, then every hour" }, { value: "day", label: "Now, then every day" }, { value: "week", label: "Now, then every week" },
];
const TELL: { value: Speak; label: string }[] = [{ value: "different", label: "Only when it is different" }, { value: "each", label: "Every time" }];
const close = () => { answerPanel.value = null; };

export function PageAnswerDialog() {
  const from = answerPanel.value;
  return from ? <Form from={from} /> : null;
}

function Form({ from }: { from: Partial<Asked> }) {
  useOcclusion(true, "page-answer");
  // The page they are on, or the one an answer came from, is given. From the Answers page it is asked for, first.
  const given = watchUrl(from.url ?? "") ? from.url : undefined;
  const [url, setUrl] = useState(from.url ?? ""), [ask, setAsk] = useState(from.ask ?? "");
  const [when, setWhen] = useState<When>(from.every ?? "now"), [at, setAt] = useState(from.at ?? "08:00"), [speak, setSpeak] = useState<Speak>(from.speak ?? "different");
  const [tried, setTried] = useState(false), [problem, setProblem] = useState(""), busy = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current?.querySelector("input")?.focus(); }, []);
  const page = watchUrl(url), again = when !== "now", timed = when === "day" || when === "week";
  const errors = tried ? { url: page ? undefined : "Type the address of a page on the web.", ask: !ask.trim() ? "Say what you want from the page." : ask.trim().length > WANT_MAX ? "Use fewer words." : undefined } : {};
  const start = async () => {
    if (busy.current) return;
    setTried(true); setProblem("");
    if (!page || !ask.trim() || ask.trim().length > WANT_MAX || (timed && !/^\d\d:\d\d$/.test(at))) {
      requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    busy.current = true;
    const why = await askPage({ url: page, title: given ? from.title ?? page : page, ask, ...(given && from.tabId && !again ? { tabId: from.tabId } : {}), ...(when !== "now" ? { every: when, speak } : {}), ...(timed ? { at } : {}) });
    busy.current = false;
    if (why) setProblem(why); else close();
  };
  return (
    <Dialog title="Get one thing from a page" sub="Mini reads the page for you and brings back only that." width={440} typed={[url, ask]} onClose={close} class="pa-dialog"
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" onClick={() => void start()}>Get it</Button></>}>
      <div ref={box} class="pa-form">
        {given ? <PageRow url={given} title={from.title} />
          : <Field label="From which page?" name="url" value={url} onInput={setUrl} onEnter={() => void start()} placeholder="example.com/page" error={errors.url} />}
        <Field label="What do you want?" name="ask" value={ask} onInput={setAsk} onEnter={() => void start()} placeholder="Opening hours on Saturday" error={errors.ask} />
        <div class="pa-when">
          <Select label="When?" value={when} options={WHEN} onChange={setWhen} />
          {timed && <Field label="At" type="time" value={at} onInput={setAt} width={textPx(132)} invalid={tried && !at} />}
        </div>
        {again && <>
          <div><div class="lbl" id="pa-tell">Tell me</div>
            <RadioGroup labelledBy="pa-tell" class="pa-tell">{TELL.map((t) => <Radio key={t.value} name="pa-tell" checked={speak === t.value} label={t.label} onChange={() => setSpeak(t.value)} />)}</RadioGroup></div>
          <p class="pa-note">Mini reads the page without signing in, also when this page is closed.</p>
        </>}
        {problem && <p class="pa-problem" role="alert">{problem}</p>}
      </div>
    </Dialog>
  );
}
