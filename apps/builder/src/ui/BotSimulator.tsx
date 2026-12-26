import { useState } from "preact/hooks";
import type { Draft } from "../core/types";
import { BotAvatar, Chip } from "@mini/kit";
import { botIconFor } from "@mini/types";
import { parseBotPack } from "../core/bot";
import { sampleEvents, simulate, type SampleEvent } from "../core/simulate";
import { visualOf } from "../core/visual";
export function BotSimulator({ draft }: { draft: Draft }) {
  const bot = parseBotPack(draft.files.bot).bots[0];
  const visual = visualOf(draft);
  const events = sampleEvents(bot);
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<
    { who: string; text: string; steps: string[]; actions: string[] }[]
  >([]);
  // A typed message and a sample event take the same path; only an event says what woke the bot.
  const run = (input: string, event?: SampleEvent) => {
    const r = simulate(bot, visual, input, event);
    setTurns((items) => [
      ...items,
      { who: event ? `Event: ${event.label}` : "You", text: input, steps: [], actions: [] },
      { who: bot?.title ?? "Your bot", text: r.reply, steps: r.steps, actions: r.actions },
    ]);
  };
  const send = () => {
    if (!text.trim()) return;
    const input = text.trim();
    setText("");
    run(input);
  };
  return (
    <div class="stage pad bs">
      {bot && (
        <header>
          <BotAvatar seed={bot.identity?.look?.seed || bot.id || bot.title} hue={bot.identity?.look?.hue} glyph={bot.identity?.look?.glyph}
            icon={bot.identity?.look?.icon ?? botIconFor({ seed: bot.identity?.look?.seed, title: bot.title, tagline: bot.identity?.tagline })} size="lg" label={bot.title} />
          <b>{bot.title}</b>
          {bot.identity?.tagline && <p class="muted">{bot.identity.tagline}</p>}
        </header>
      )}
      <p class="muted">
        Local flow simulation. Send a sample event or type a message: it walks
        your triggers, conditions and handoffs without contacting a model or
        running real actions.
      </p>
      <section class="bs-events" aria-labelledby="bs-events-h">
        <h4 id="bs-events-h" class="cap-t">Sample events</h4>
        <ul class="rows" aria-label="Sample events to send to your bot">
          {events.map((ev) => (
            <li key={ev.id} class="bs-event">
              <Chip size="sm">{ev.label}</Chip>
              <span class="muted small ell">{ev.detail}</span>
              <button type="button" class="btn sm" onClick={() => run(ev.text, ev)} aria-label={`Send ${ev.label}`}>Send</button>
            </li>
          ))}
        </ul>
      </section>
      <div
        class="bs-log"
        role="log"
        aria-label="Bot conversation"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
        tabIndex={0}
        style={{ maxHeight: 340, overflow: "auto" }}
      >
        {turns.map((turn, i) => (
          <article key={i}>
            <b>{turn.who}</b>
            <p style={{ whiteSpace: "pre-wrap" }}>{turn.text}</p>
            {turn.actions.length > 0 && (
              <section class="bs-actions" aria-label="Actions it took">
                <h4 class="cap-t">Actions it took</h4>
                <ol>
                  {turn.actions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ol>
                <p class="muted small">A dry run: nothing was sent, posted or handed to anyone.</p>
              </section>
            )}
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
        class="bs-form"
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
