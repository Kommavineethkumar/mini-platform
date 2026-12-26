// A filled-in value, as text and nothing else. A long one is cut with a button that shows the rest, and says how much there is.
import { useState } from "preact/hooks";
import { LinkButton } from "@mini/kit";

const CHARS = 220, LINES = 4;

export function Value({ text, of }: { text: string; of: string }) {
  const [all, setAll] = useState(false);
  const lines = text.split("\n"), long = [...text].length > CHARS || lines.length > LINES;
  return (
    <span class="ps-value">
      <span class="ps-value-text">{all || !long ? text : `${[...lines.slice(0, LINES).join("\n")].slice(0, CHARS).join("")}…`}</span>
      {long && <LinkButton label={all ? `Show less of ${of}` : `Show all of ${of}`} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${[...text].length} characters`}</LinkButton>}
    </span>
  );
}
