// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { PageText } from "./pageText";

const host = document.createElement("div");
const draw = (text: string, title = "Site visits") => { render(<PageText text={text} title={title} />, host); return host; };
afterEach(() => render(null, host));

describe("an organisation page", () => {
  it("reads as the note does: headings, lists in lists, quotes, code and tables", () => {
    const h = draw("## Before\n\nCall the **customer**.\nThen go.\n\n- Keys\n  - Spare\n  - Main\n- Camera\n\n3. Knock\n4. Wait\n\n> Be kind\n> Be brief\n\n```\nmini open\n```\n\n| Day | Who |\n| --- | --- |\n| Mon | Ana |\n");
    expect(h.querySelector("h4")?.textContent).toBe("Before");
    expect(h.querySelector("p")?.textContent).toBe("Call the customer.\nThen go.");
    expect(h.querySelector("strong")?.textContent).toBe("customer");
    expect([...h.querySelectorAll(".portal-words > ul > li")].map((li) => li.firstElementChild?.textContent)).toEqual(["Keys", "Camera"]);
    expect([...h.querySelectorAll("li li")].map((li) => li.textContent)).toEqual(["Spare", "Main"]);
    expect([...h.querySelectorAll<HTMLLIElement>("ol > li")].map((li) => [li.getAttribute("value"), li.textContent])).toEqual([["3", "Knock"], ["4", "Wait"]]);
    expect(h.querySelectorAll("blockquote").length).toBe(1);
    expect(h.querySelector("pre")?.textContent).toBe("mini open");
    expect([...h.querySelectorAll("th, td")].map((c) => c.textContent)).toEqual(["Day", "Who", "Mon", "Ana"]);
  });
  it("opens links to the web and mail only, and sets nothing as HTML", () => {
    const h = draw("[site](https://x.test/a) [bad](javascript:alert(1)) <img src=x onerror=alert(1)> **[ask](mailto:a@x.test)**");
    expect([...h.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href"), a.rel])).toEqual([["site", "https://x.test/a", "noopener noreferrer"], ["ask", "mailto:a@x.test", "noopener noreferrer"]]);
    expect(h.querySelector("img")).toBeNull();
    expect(h.textContent).toContain("<img src=x");
  });
  it("does not repeat a title that the sheet already shows", () => {
    expect(draw("# Site visits\n\nCall first.").textContent).toBe("Call first.");
    expect(draw("Site visits\n\nCall first.").textContent).toBe("Call first.");
    expect(draw("Site visits\nCall first.").textContent).toBe("Call first.");
    expect(draw("Site visits are fun.").textContent).toBe("Site visits are fun.");
  });
});
