import { useState } from "preact/hooks";
import type { RemoteCtl } from "./state";

export function LiveOutput({ ctl }: { ctl: RemoteCtl }) {
  const sessions = [
    ...ctl.snapshot.sessions.filter(
      (s) => s.kind === "terminal" || s.appId === "dev.mini.agent",
    ),
    ...ctl.snapshot.agentRuns
      .filter(
        (r) =>
          r.conversationId &&
          !ctl.snapshot.sessions.some((s) => s.id === r.conversationId),
      )
      .map((r) => ({
        id: r.conversationId!,
        appId: "dev.mini.agent",
        kind: "agent",
        title: r.title,
        status: r.status,
        startedAt: r.startedAt ?? 0,
        preview: r.preview,
      })),
  ];
  const [target, setTarget] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const chosen = sessions.find((s) => s.id === target);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setStatus("Sending to your desktop…");
    const result = await ctl.send(
      {
        op: "invoke_action",
        action:
          chosen?.kind === "terminal" ? "terminal.input.v1" : "agent.ask.v1",
        input:
          chosen?.kind === "terminal"
            ? { sessionId: chosen.id, data: text, appendNewline: true }
            : {
                prompt: text,
                ...(chosen ? { conversationId: chosen.id } : {}),
              },
      },
      "remote-prompt",
    );
    setBusy(false);
    setStatus(
      result.ok
        ? result.status === "pending"
          ? "Accepted, waiting for approval"
          : "Completed on your desktop"
        : (result.error?.message ?? "Command failed"),
    );
    if (result.ok) setText("");
  };
  return (
    <section class="deck-sec" aria-label="Live output and prompting">
      <h2>Live output & prompting</h2>
      <label class="field">
        Target session
        <select
          aria-label="Target session"
          value={target}
          onChange={(e) => setTarget(e.currentTarget.value)}
        >
          <option value="">New agent conversation</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title} · {s.kind}
            </option>
          ))}
        </select>
      </label>
      {chosen?.preview && (
        <pre
          style={{
            maxHeight: 220,
            overflow: "auto",
            whiteSpace: "pre-wrap",
            fontSize: 12,
          }}
          aria-label="Recent session output"
        >
          {chosen.preview}
        </pre>
      )}
      <label class="field">
        {chosen?.kind === "terminal"
          ? "Command to run in this terminal"
          : "Prompt, clipboard snippet or URL"}
        <textarea
          rows={3}
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          placeholder="Send a prompt, paste a snippet, or share a URL"
        />
      </label>
      <div class="row-btns">
        <button
          class="tb-btn"
          onClick={() => {
            void navigator.clipboard
              .readText()
              .then(setText)
              .catch(() =>
                setStatus("Paste from your clipboard into the message field."),
              );
          }}
        >
          Paste clipboard
        </button>
        <button
          class="big-btn"
          disabled={busy || !text.trim() || ctl.snapshot.hostOnline === false}
          onClick={() => void send()}
        >
          {busy
            ? "Running…"
            : chosen?.kind === "terminal"
              ? "Run command"
              : "Send to desktop"}
        </button>
      </div>
      {busy && ctl.source.cancel && (
        <button
          class="tb-btn"
          onClick={() =>
            void ctl.source
              .cancel?.()
              .then((r) => setStatus(r.error?.message ?? "Cancelled"))
          }
        >
          Cancel queued command
        </button>
      )}
      <p role="status">
        {busy && ctl.commandLifecycle
          ? `Command ${ctl.commandLifecycle}`
          : status}
      </p>
    </section>
  );
}
