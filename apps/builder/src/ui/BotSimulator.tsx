import { useState } from "preact/hooks";
import type { Draft } from "../core/types";
import { BotAvatar } from "@mini/kit";
import { handoffCheck, parseBotPack } from "../core/bot";
import { visualOf } from "../core/visual";
export function BotSimulator({ draft }: { draft: Draft }) {
  const bot = parseBotPack(draft.files.bot).bots[0];
  const visual = visualOf(draft);
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<
    { who: string; text: string; steps: string[] }[]
  >([]);
  const send = () => {
    if (!text.trim()) return;
    const input = text.trim();
    setText("");
    const steps: string[] = [];
    let target: string | undefined;
    for (const block of visual.blocks) {
      if (block.kind === "Condition") {
        const passes = input.toLowerCase().includes(block.text.toLowerCase());
        steps.push(`${block.text}: ${passes ? "matched" : "not matched"}`);
        if (!passes) break;
      } else if (block.kind === "Handoff") {
        const rules = (bot?.handoffs ?? []).map((rule) => ({ rule, ...handoffCheck(rule, input) }));
        for (const { why } of rules) steps.push(why);
        if (!rules.length) steps.push("The pack has no handoff rules.");
        target = rules.find((r) => r.fires)?.rule.target;
        if (target) steps.push(`Hand off: ${block.text}`);
      } else steps.push(`${block.kind}: ${block.text}`);
    }
    setTurns((items) => [
      ...items,
      { who: "You", text: input, steps: [] },
      {
        who: bot?.title ?? "Your bot",
        text: target
          ? `I would hand this to ${target}.`
          : `I would follow this persona: ${bot?.instructions ?? visual.persona}\nAvailable skills: ${bot?.skills.join(", ") || visual.tools || "none connected"}\nInput received: ${input}`,
        steps,
      },
    ]);
  };
  return (
    <div class="stage pad">
      {bot && (
        <header>
          <BotAvatar seed={bot.identity?.look?.seed || bot.id || bot.title} hue={bot.identity?.look?.hue} glyph={bot.identity?.look?.glyph} size="lg" label={bot.title} />
          <b>{bot.title}</b>
          {bot.identity?.tagline && <p class="muted">{bot.identity.tagline}</p>}
        </header>
      )}
      <p class="muted">
        Local flow simulation. It walks your conditions and handoffs without
        contacting a model or running real actions.
      </p>
      <div
        role="log"
        aria-label="Bot conversation"
        style={{ maxHeight: 340, overflow: "auto" }}
      >
        {turns.map((turn, i) => (
          <article key={i}>
            <b>{turn.who}</b>
            <p style={{ whiteSpace: "pre-wrap" }}>{turn.text}</p>
            {turn.steps.length > 0 && (
              <details>
                <summary>Flow trace</summary>
                <ol>
                  {turn.steps.map((step) => (
                    <li>{step}</li>
                  ))}
                </ol>
              </details>
            )}
          </article>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <label>
          Test message
          <input
            class="inp"
            value={text}
            onInput={(e) => setText(e.currentTarget.value)}
            placeholder="Ask a question, or request human help"
          />
        </label>
        <button type="submit" class="btn primary" disabled={!text.trim()}>
          Simulate conversation
        </button>
        <button type="button" class="btn" onClick={() => setTurns([])}>
          Reset
        </button>
      </form>
    </div>
  );
}
