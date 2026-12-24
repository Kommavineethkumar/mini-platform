// A list of sites as another reader writes it, for the preview and the tests. Invented sites.
const line = (title: string, host: string) => `<outline type="rss" text="${title}" title="${title}" xmlUrl="https://${host}/feed.xml" htmlUrl="https://${host}/"/>`;
export const DOWN: Record<string, string> = {
  "https://oldmill.example/feed.xml": "Didn't answer, so nothing was followed.",
  "https://nightferry.example/feed.xml": "The address no longer has posts, so nothing was followed.",
};
export const BROUGHT = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Subscriptions</title></head><body>
<outline text="Making things">
${line("Fern &amp; Ink", "fernandink.example")}
${line("The Slow Kitchen", "slowkitchen.example")}
${line("Letters From a Workbench", "workbench.example")}
</outline>
<outline text="Outdoors">
${line("Longfold", "longfold.example")}
${line("The Old Mill Diary", "oldmill.example")}
${line("雨の本", "amenohon.example")}
${line("Green Margin", "greenmargin.example")}
<outline type="rss" text="Small Repairs" xmlUrl="https://smallrepairs.example/posts.xml" htmlUrl="https://smallrepairs.example/"/>
</outline>
${line("Night Ferry, a journal of crossings nobody else wrote down, in many parts", "nightferry.example")}
${line("مدونة البحر", "albahr.example")}
<outline type="rss" text="A page on my own computer" xmlUrl="file:///notes.xml"/>
</body></opml>`;
