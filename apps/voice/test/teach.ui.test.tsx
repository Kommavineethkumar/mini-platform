// @vitest-environment happy-dom
// "From what you just said": the word that is pressed is the word that was heard, in any script.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { Teach } from "../src/words/Teach";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));
const picked = async (said: string, word: string): Promise<string> => {
  let heard = "";
  await act(async () => render(<Teach said={said} onPick={(h) => { heard = h; }} />, root));
  const press = async (is: (b: HTMLButtonElement) => boolean) => { const b = [...root.querySelectorAll("button")].find(is); if (!b) throw new Error("no button"); await act(async () => b.click()); };
  await press((b) => b.textContent === word);
  await press((b) => !!b.textContent?.startsWith("Write"));
  return heard;
};

it("takes the whole word, with the vowel sign at its end, and none of the marks around it", async () => {
  expect(await picked("कल प्रिया, को फ़ोन करो", "प्रिया,")).toBe("प्रिया");
  expect(await picked("நாளை பிரியா வருவார்.", "வருவார்.")).toBe("வருவார்");
  expect(await picked("Ask “Pria's” team", "“Pria's”")).toBe("Pria");
});
