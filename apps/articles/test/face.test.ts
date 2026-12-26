// The picture that stands for a post in a list (src/core/face.ts), from the text a site sends to what is kept.
import { describe, expect, it } from "vitest";
import { faceOf } from "../src/core/face";
import { parseFeed } from "../src/core/feed";

const AT = "https://a.example/posts/one/";
describe("the picture of a post", () => {
  it("is the one its site names, else the first real one in its text", () => {
    expect(faceOf('<p>Hi</p><img src="../two.jpg">', AT, "https://a.example/named.jpg")).toBe("https://a.example/named.jpg");
    expect(faceOf('<p>Hi</p><img src="../two.jpg"><img src="/three.jpg">', AT)).toBe("https://a.example/posts/two.jpg");
    expect(faceOf('<IMG alt="a > b" SRC=/four.jpg?a=1&amp;b=2>', AT)).toBe("https://a.example/four.jpg?a=1&b=2");
    expect(faceOf("<p>No picture. <imgx src='/no.jpg'></p>", AT)).toBeUndefined();
  });
  it("passes over icons, faces, counters, drawings and stand-ins", () => {
    const not = ['<img src="/i.png" width="16" height="16">', '<img src="https://pixel.wp.com/b.gif">', '<img src="/logo.svg">', '<img class="wp-smiley" src="/s.png">', '<img src="data:image/gif;base64,AAAA">', '<img src="https://a.example/spacer.gif">', '<img src="https://secure.example/avatar/77.jpg">', '<img src="javascript:alert(1)">'].join("");
    expect(faceOf(not, AT)).toBeUndefined();
    expect(faceOf(`${not.slice(0, 100)}<img width="100%" src="/spacer.gif" data-src="/real.jpg">`, AT)).toBe("https://a.example/real.jpg");
  });
  it("gives up on a broken tag, a very long address and what is far down", () => {
    expect(faceOf('<img src="/x.jpg', AT)).toBeUndefined();
    expect(faceOf(`<img src="/${"x".repeat(1200)}.jpg">`, AT)).toBeUndefined();
    expect(faceOf(`${"word ".repeat(10_000)}<img src="/x.jpg">`, AT)).toBeUndefined();
  });
  it("comes with the posts of a feed, and a video keeps its own instead", () => {
    const feed = parseFeed(`<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><title>A</title><link>https://a.example/</link>
      <item><title>One</title><link>https://a.example/1</link><description>&lt;p&gt;Text&lt;/p&gt;&lt;img src="/in.jpg"&gt;</description></item>
      <item><title>Two</title><link>https://a.example/2</link><media:content url="https://a.example/m.jpg" medium="image"/><description>Text</description></item>
      <item><title>Three</title><link>https://a.example/3</link><description>Text</description></item></channel></rss>`, "https://a.example/feed");
    expect(feed?.posts.map((p) => p.picture)).toEqual(["https://a.example/in.jpg", "https://a.example/m.jpg", undefined]);
  });
});
