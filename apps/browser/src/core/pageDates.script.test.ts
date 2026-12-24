// @vitest-environment happy-dom
// "Add dates from this page": the script run in a page, then what the Browser makes of its answer.
import { afterEach, describe, expect, it } from "vitest";
import { readPageDates } from "./pageDates";
import { pageDatesScript } from "./pageDatesScript";

const read = (html: string, lang = "en") => {
  document.documentElement.lang = lang;
  // happy-dom draws these as blocks; a browser does not.
  document.body.innerHTML = `<style>a, b, strong, span, time, sup { display: inline }</style>${html}`;
  const got = readPageDates(new Function(`return (${pageDatesScript()})`)());
  if (!got) throw new Error("not read");
  return got;
};
const lines = (html: string, lang?: string) => read(html, lang).lines.map((l) => [l.text, l.under ?? ""]);
afterEach(() => { document.body.innerHTML = ""; document.head.innerHTML = ""; document.documentElement.lang = ""; });

describe("the lines that name a day", () => {
  it("each with the heading of its own box, before or after it", () => {
    expect(lines(`<h1>What's on</h1>
      <article><h3>Spring concert</h3><p>Fri 12 March 2027, 19:00</p><p>Town Hall</p></article>
      <article><p>20 March 2027</p><h3>Book fair</h3></article>
      <p>We are closed on 1 May 2027.</p>`)).toEqual([["Fri 12 March 2027, 19:00", "Spring concert"], ["20 March 2027", "Book fair"], ["We are closed on 1 May 2027.", "Book fair"]]);
  });
  it("an hour in the next box goes with its day", () => {
    expect(lines(`<div><h2>Demo</h2><div>12 March 2027</div><div>7:00 pm to 9:00 pm</div></div>`)).toEqual([["12 March 2027, 7:00 pm to 9:00 pm", "Demo"]]);
  });
  it("a day in several boxes is one line", () => {
    expect(lines(`<div><h2>Demo</h2><div>January 29</div><div>, 2027</div><div>08:00PM</div></div>`)).toEqual([["January 29 2027, 08:00PM", "Demo"]]);
  });
  it("a table row is one line, and a term goes with what it says", () => {
    expect(lines(`<h2>Important dates</h2><table><tr><th>Submission deadline</th><td>Jan 28, 2027</td></tr></table><dl><dt>Notification:</dt><dd>Mar 1, 2027</dd></dl>`)).toEqual([["Submission deadline, Jan 28, 2027", "Important dates"], ["Notification: Mar 1, 2027", "Important dates"]]);
  });
  it("a card without a heading is named by its link or its label", () => {
    expect(lines(`<ul><li><div><a href="/a">Night walk</a></div><div>3 April 2027</div></li></ul><section><div>Early bird ends</div><div>1 Feb 2027</div></section>`)).toEqual([["3 April 2027", "Night walk"], ["1 Feb 2027", "Early bird ends"]]);
  });
  it("a time element says its day exactly", () => {
    expect(lines(`<p>Starts <time datetime="2027-03-12T19:00:00+01:00">in 3 months</time></p>`)).toEqual([["Starts 2027-03-12T19:00+01:00", ""]]);
    expect(lines(`<p><time datetime="2027-03-12">12 March, 7pm</time></p>`)).toEqual([["2027-03-12 7pm", ""]]);
    expect(lines(`<p><time datetime="2027-03-12T00:00:00Z">12 March</time></p>`)).toEqual([["2027-03-12", ""]]);
  });
  it("leaves out what is hidden, crossed out, typed or a script", () => {
    expect(lines(`<p>Due <s>20 Jan 2027</s> 28 Jan 2027</p><p style="display:none">1 Feb 2027</p><p hidden>2 Feb 2027</p><nav>3 Feb 2027</nav><script>var x = "4 Feb 2027"</script><input value="5 Feb 2027">`)).toEqual([["Due 28 Jan 2027", ""]]);
  });
  it("knows the month names of the page's language", () => {
    expect(lines(`<p>12. März 2027, 19.30 Uhr</p>`, "de").length).toBe(1);
    expect(lines(`<p>12 de marzo de 2027</p>`, "es").length).toBe(1);
    expect(lines(`<p>2027年3月12日</p>`, "ja").length).toBe(1);
  });
  it("lets go of words and numbers that are no date", () => {
    expect(lines(`<p>Open Monday to Friday</p><p>You may pay 12.50 or 1/2 of it.</p><p>Version 3.2</p><p>Every Tuesday we rest.</p><p>Call 020 7946 0958</p>`)).toEqual([]);
    expect(lines(`<p>Every Tuesday at 18:00</p>`).length).toBe(1);
  });
  it("of a long paragraph takes the sentences that name a day", () => {
    const long = "Nothing of note happened that year at all. ".repeat(12);
    expect(lines(`<p>${long}The hall opens on 12 March 2027. ${long}</p>`)).toEqual([["The hall opens on 12 March 2027.", ""]]);
  });
});

describe("what the page says for machines", () => {
  it("reads JSON-LD, microdata of the event's own, h-event and calendar links", () => {
    const d = read(`<script type="application/ld+json">{"@type":"Event","name":"A","startDate":"2027-01-02"}</script>
      <div itemscope itemtype="https://schema.org/Event"><span itemprop="name">B</span><meta itemprop="startDate" content="2027-01-03T10:00"><div itemprop="location" itemscope itemtype="https://schema.org/Place"><span itemprop="name">Hall</span></div></div>
      <div class="h-event"><span class="p-name">C</span><time class="dt-start" datetime="2027-01-04">Monday</time></div>
      <a href="https://calendar.google.com/calendar/render?action=TEMPLATE&text=D&dates=20270105/20270106">Add</a>`);
    expect(d.events).toEqual([{ title: "A", start: "2027-01-02" }, { title: "B", start: "2027-01-03T10:00", place: "Hall" }, { title: "C", start: "2027-01-04" }, { title: "D", start: "2027-01-05" }]);
  });
  it("knows when the page was written", () => {
    document.head.innerHTML = `<meta property="article:published_time" content="2026-12-20T08:00:00Z">`;
    expect(read("<p>x</p>").written).toBe("2026-12-20");
  });
});
