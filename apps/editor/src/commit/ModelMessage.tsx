// Review and commit (Labs, `labsCommit`), "Suggest a message": loaded with its first press. It asks once before anything is sent for
// the first time, then asks the model the person set up in Mini, and hands the answer to the box. Closing it drops the question.
import { mini } from "@mini/sdk";
import { Button, Spinner } from "@mini/kit";
import { askFailed } from "@mini/kit/src/askModel";
import { Consent, type ModelHost, NoModel, useAsk, useModel } from "@mini/kit/src/askModelParts";
import { useEffect, useRef, useState } from "preact/hooks";
import { filesToSend, readSuggested, REPLY_TOKENS, suggestRequest } from "./messageAsk";

const ASK_KEY = "mini.editor.ask.v1", KINDS = ["message"] as const;
const host: ModelHost = {
  app: "Editor", catalog: () => mini.model.catalog(), complete: (req, opts) => mini.model.complete(req, opts),
  load: () => mini.kv.get<unknown>(ASK_KEY), save: (v) => mini.kv.set(ASK_KEY, v),
  openModels: () => { mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } }); },
};

type Step = { at: "start" } | { at: "asking" } | { at: "failed"; why: string };

/** `patch`: what goes in, without the files that may hold secrets. `secret`: how many of those there are. */
export function Suggest({ patch, secret, earlier, onText, onClose }: { patch(): Promise<string>; secret: number; earlier(): Promise<string[]>; onText(text: string, model: string): void; onClose(): void }) {
  const model = useModel(host, KINDS), { ask } = useAsk(host);
  const [step, setStep] = useState<Step>({ at: "start" });
  const ready = model.now.kind === "ready" ? model.now : null, root = useRef<HTMLDivElement>(null);
  const send = async () => {
    if (!ready) return;
    setStep({ at: "asking" });
    let files: ReturnType<typeof filesToSend>;
    try { files = filesToSend(await patch()); } catch { setStep({ at: "failed", why: "The changes could not be read just now, so nothing was sent." }); return; }
    if (!files.length) { setStep({ at: "failed", why: secret ? "The ticked files may hold passwords or keys, so nothing was sent." : "There is nothing in the ticked files to describe, so nothing was sent." }); return; }
    try {
      const said = await ask(ready.model, suggestRequest(files, await earlier().catch(() => [])), REPLY_TOKENS);
      if (said === null) return;
      const text = readSuggested(said);
      if (text) onText(text, ready.model.name); else setStep({ at: "failed", why: `${ready.model.name} answered, but not with a message.` });
    } catch (e) { setStep({ at: "failed", why: askFailed(e, ready.model.name, host.app) }); }
  };
  // Said yes to before: it goes as soon as the model is known.
  useEffect(() => { if (ready && step.at === "start" && model.agreed.message) void send(); }, [!!ready]);
  useEffect(() => { root.current?.scrollIntoView?.({ block: "nearest" }); }, [step.at, !!ready]);
  const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClose(); } };
  return (
    <div ref={root} class="gc-ask" role="group" aria-label="Suggest a message" onKeyDown={key}>
      {step.at === "asking" || model.now.kind === "loading" || (step.at === "start" && model.agreed.message && ready) ? (
        <div class="gc-wait" role="status"><Spinner label="" /><span>{ready ? `Asking ${ready.model.name}…` : "Looking for your model…"}</span><Button size="sm" onClick={onClose}>Cancel</Button></div>
      ) : step.at === "failed" ? (
        <div class="gc-answer warn"><p role="alert"><span>{step.why}</span></p><div class="say-row"><Button size="sm" onClick={() => void send()}>Try again</Button><Button size="sm" kind="ghost" onClick={onClose}>Close</Button></div></div>
      ) : ready ? (
        <Consent model={model} ready={ready} onNo={onClose} onYes={() => { model.agree("message", ready.others.length ? ready.model : undefined); void send(); }}>
          <p>{`${ready.model.name} gets the lines that changed in the ticked files, their names, and the first lines of your last commits. Files that may hold passwords or keys stay out, and values that look like one are taken out.`}</p>
          <p>It answers with words for the box. You read them, change them and commit yourself.</p>
        </Consent>
      ) : <div class="gc-none"><NoModel model={model} host={host} does="write a first version of the message" rest="Everything else here works." /><Button size="sm" kind="ghost" onClick={onClose}>Close</Button></div>}
    </div>
  );
}
