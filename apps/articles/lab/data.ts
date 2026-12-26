// Invented sites and posts for the preview. The names, addresses and people are made up; the texts were written for this page.
import { faceOf } from "../src/core/face";
import type { Block, FeedPreview, Post, SavedPage, Site, Word } from "../src/core/types";

export interface Sample {
  sites: Site[]; posts: Post[]; bodies: Record<string, string>; pages: Record<string, string>;
  saved: SavedPage[]; savedBlocks: Record<string, Block[]>; pictures: Record<string, string>; feeds: Record<string, FeedPreview[]>;
  /** Records of highlights, by storage key. */
  marks?: Record<string, unknown>;
  /** What the person watches for or leaves out. */
  words: Word[];
}
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ------------------------------------------------------------------ pictures, drawn here
const svg = (w: number, h: number, inside: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inside}</svg>`)}`;
const shore = svg(1200, 760, `<defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9e4e4"/><stop offset="1" stop-color="#f3e6d3"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6f9ba1"/><stop offset="1" stop-color="#2f5b66"/></linearGradient></defs><rect width="1200" height="760" fill="url(#a)"/><circle cx="860" cy="250" r="64" fill="#fbf3e4"/><rect y="330" width="1200" height="430" fill="url(#b)"/><g fill="#a8c3c2" opacity=".5"><rect x="700" y="352" width="320" height="4"/><rect x="742" y="378" width="236" height="4"/><rect x="784" y="410" width="150" height="4"/></g><path d="M0 560C160 470 300 520 420 560S700 640 820 610 1080 540 1200 590V760H0Z" fill="#33393b"/><path d="M0 640C200 570 380 650 560 660S900 620 1200 690V760H0Z" fill="#1f2426"/><g fill="#c9a26b"><path d="M330 556l26-34 26 34z"/><path d="M392 566l19-25 19 25z"/><path d="M640 632l30-39 30 39z"/></g>`);
const scar = svg(1000, 620, `<rect width="1000" height="620" fill="#5d6462"/><g fill="none" stroke="#7b8481" stroke-width="3"><path d="M-20 120C200 60 380 190 620 120S900 60 1040 140"/><path d="M-20 330C160 270 420 380 640 320S940 300 1040 340"/><path d="M-20 520C220 460 400 570 660 510S920 480 1040 540"/></g><ellipse cx="350" cy="310" rx="128" ry="104" fill="#474d4b"/><ellipse cx="350" cy="310" rx="104" ry="82" fill="#525957"/><g transform="translate(660 300)"><ellipse rx="136" ry="110" fill="#c5a878"/><ellipse rx="96" ry="76" fill="#d6bd92"/><ellipse rx="54" ry="42" fill="#e6d3ae"/><circle r="13" fill="#8b6f45"/><g stroke="#a5895b" stroke-width="4"><path d="M0-108V-42M0 42V108M-134 0H-54M54 0H134M-94-76-40-28M94-76 40-28M-94 76-40 28M94 76 40 28"/></g></g>`);
const chair = svg(900, 900, `<rect width="900" height="900" fill="#e9dfcf"/><rect y="700" width="900" height="200" fill="#d5c6af"/><g stroke="#6b4a30" stroke-width="26" stroke-linecap="round"><path d="M300 180V760M600 180V760"/><path d="M300 210H600M300 300H600M300 390H600" stroke-width="18"/><path d="M300 640H600" stroke-width="14"/></g><path d="M262 500H640L664 548H238Z" fill="#8a6241"/><path d="M356 500V548M452 500V548M548 500V548" stroke="#6b4a30" stroke-width="4"/>`);
const kite = svg(1200, 700, `<defs><linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#93b7d4"/><stop offset="1" stop-color="#e4edf0"/></linearGradient></defs><rect width="1200" height="700" fill="url(#k)"/><path d="M0 610C220 540 520 640 780 590S1080 560 1200 600V700H0Z" fill="#7f9a66"/><path d="M760 120l90 120-90 170-90-170z" fill="#c8563e"/><path d="M760 120V410M670 240H850" stroke="#8d3625" stroke-width="5"/><path d="M760 410C720 500 560 480 430 606" fill="none" stroke="#39434b" stroke-width="3"/><g fill="#f0c24f"><path d="M735 452l-30-10 6 30zM694 484l-30-6 12 28z"/></g>`);
const loaf = svg(1000, 660, `<rect width="1000" height="660" fill="#2f2a26"/><ellipse cx="500" cy="500" rx="380" ry="60" fill="#211d1a"/><path d="M160 470C150 280 330 190 500 190S850 280 840 470C840 520 160 520 160 470Z" fill="#b9793c"/><path d="M160 470C150 280 330 190 500 190S850 280 840 470C700 430 300 430 160 470Z" fill="#cf9351"/><g stroke="#f0d3a3" stroke-width="14" stroke-linecap="round"><path d="M340 280 400 380M470 250 520 370M600 260 640 370"/></g>`);

export function sample(now = Date.now()): Sample {
  const s: Sample = { sites: [], posts: [], bodies: {}, pages: {}, saved: [], savedBlocks: {}, pictures: {}, feeds: {}, words: [] };
  const looked = now - 12 * MIN;
  const pic = (name: string, src: string) => { const url = `https://pictures.example/${name}.png`; s.pictures[url] = src; return url; };
  const P = { shore: pic("shore", shore), scar: pic("scar", scar), chair: pic("chair", chair), kite: pic("kite", kite), loaf: pic("loaf", loaf) };
  const site = (id: string, title: string, perWeek: number, more: Partial<Site> = {}) => { s.sites.push({ id, title, home: `https://${id}.example/`, feed: `https://${id}.example/posts.xml`, addedAt: now - 90 * DAY, checkedAt: looked, okAt: looked, perWeek, ...more }); };
  const post = (siteId: string, id: string, ago: number, title: string, summary: string, words: number, html?: string, more: Partial<Post> = {}) => {
    s.posts.push({ id, siteId, title, url: `https://${siteId}.example/${id}`, at: now - ago, seenAt: now - ago, summary, words, ...(html && !more.plays && faceOf(html, `https://${siteId}.example/`) ? { picture: faceOf(html, `https://${siteId}.example/`) } : {}), ...more });
    if (html !== undefined) s.bodies[id] = html;
  };
  /** Earlier posts, already read or there before: they make a site's rhythm and fill its page. */
  const earlier = (siteId: string, titles: string[], days: number[]) => { for (const [i, t] of titles.entries()) { const ago = (days[i] ?? 60) * DAY; post(siteId, `${siteId}-old-${i}`, ago, t, "", 500, `<p>${t}.</p>`, i % 3 ? { old: true, readAt: now - ago + HOUR } : { old: true }); } };

  site("tidepoolnotes", "Tide Pool Notes", 0.5);
  site("smallrepairs", "Small Repairs", 1.2, { offline: true });
  site("mazhai", "மழைக் குறிப்புகள்", 0.8);
  site("slowcompiler", "The Slow Compiler", 2.1);
  site("harbourledger", "The Harbour Ledger", 44);
  site("kiteweather", "Kite Weather", 0.9, { okAt: now - 6 * DAY, problem: "The site does not answer", fails: 9 });

  post("tidepoolnotes", "limpet", 5 * HOUR, "The limpet that goes home", "A limpet wanders at high water and comes back to the same spot on the same rock, to the millimetre. I marked four of them with nail varnish to see it.", 1180, `
    <h2>The limpet that goes home</h2>
    <p>A limpet looks like the least adventurous animal on the shore. It is a cone, it is stuck, and if you tap it, it becomes more stuck. For years I walked past them on the way to things that moved.</p>
    <p>Then a neighbour told me to paint one. So on a grey morning in October I put a dot of nail varnish on four shells, drew a map of the rock in pencil, and went home. <strong>That night the tide came in, and all four of them left.</strong></p>
    <figure><img src="${P.shore}" width="1200" height="760" alt="A low sun over dark rocks and flat water"><figcaption>The rock at low water, an hour before the tide turned.</figcaption></figure>
    <h3>Where they go</h3>
    <p>A limpet grazes. When the water covers it, it lifts its foot and sets off at about the speed of a minute hand, scraping the rock clean of a film of algae too thin to see. It may travel a metre and a half. Then, before the water drops again, it turns round.</p>
    <blockquote>It does not go back to the area. It goes back to the spot, and it turns until it fits.</blockquote>
    <p>Each shell has worn the rock beneath it, or been worn by it, until the two match like a lid and a jar. The mark is called a <em>home scar</em>. A tight fit keeps water in through the dry hours, so a limpet that gets lost is a limpet that dries out.</p>
    <figure><img src="${P.scar}" width="1000" height="620" alt="An empty ring worn into stone beside a ribbed shell"><figcaption>Left, an empty home scar. Right, its neighbour, at home.</figcaption></figure>
    <h3>What my map said</h3>
    <table><tr><th>Shell</th><th>Left</th><th>Farthest</th><th>Home by</th></tr><tr><td>Red</td><td>21:10</td><td>64 cm</td><td>02:40</td></tr><tr><td>Blue</td><td>21:35</td><td>1.1 m</td><td>03:05</td></tr><tr><td>Green</td><td>22:00</td><td>38 cm</td><td>01:50</td></tr><tr><td>Silver</td><td>21:20</td><td>92 cm</td><td>02:55</td></tr></table>
    <p>Four out of four. I had expected at least one of them to be ordinary.</p>
    <p>How they do it is still argued about. They follow their own trail of slime part of the way, but if you scrub the trail off, most of them arrive anyway. If you want to try it yourself, <a href="https://tidepoolnotes.example/how-to-map-a-rock">there is a page on mapping a rock</a>, and it needs only this:</p>
    <ul><li>nail varnish in colours you can tell apart by torchlight</li><li>a pencil, because ink runs</li><li>a tide table, read twice<ul><li>once for the time</li><li>once for how high</li></ul></li></ul>
    <hr>
    <p>I check on Silver most weeks now. She has moved eleven times that I know of, and she has never once moved house.</p>`, { author: "Orla Fennimore" });
  earlier("tidepoolnotes", ["Reading a tide table twice", "How to map a rock", "What the winter storms brought", "A crab in a borrowed shell", "Notes on cold hands"], [15, 27, 36, 44, 55]);

  post("mazhai", "kudai", 9 * HOUR, "குடை மறந்த நாள்", "காலையில் வானம் தெளிவாக இருந்தது. அதனால் குடையை வீட்டிலேயே வைத்துவிட்டுக் கிளம்பினேன். மாலையில் மழை வந்தது.", 420, `
    <p>காலையில் வானம் தெளிவாக இருந்தது. அதனால் குடையை வீட்டிலேயே வைத்துவிட்டுக் கிளம்பினேன்.</p>
    <p>மாலையில் பேருந்து நிறுத்தத்தில் நின்றபோது மழை வந்தது. மெல்லத் தொடங்கி, சட்டென்று பெரிதானது. கூரைக்குக் கீழே பத்துப் பேர் நின்றோம். யாரும் பேசவில்லை. எல்லோரும் மழையைப் பார்த்துக்கொண்டிருந்தோம்.</p>
    <blockquote>குடை இருந்திருந்தால் நான் அங்கே நின்றிருக்க மாட்டேன்.</blockquote>
    <p>மழை நின்றதும் தெரு புதிதாக இருந்தது. மண் வாசனை வந்தது. மெதுவாக நடந்து வீட்டுக்கு வந்தேன்.</p>`);
  earlier("mazhai", ["ஜன்னல் ஓரம்", "முதல் மழை", "ஈரமான புத்தகம்", "தவளைகளின் இரவு"], [12, 20, 34, 41]);

  post("smallrepairs", "chair", 1.2 * DAY, "A wobbly chair is telling you something", "Before the glue, turn it upside down and listen. Nine times in ten one joint is loose and three others are covering for it.", 860, `
    <p>Everyone reaches for the glue. Leave the glue. Turn the chair upside down on a folded towel and push each leg, one at a time, with two fingers.</p>
    <figure><img src="${P.chair}" width="900" height="900" alt="A wooden chair with three slats and a worn seat"><figcaption>The patient: beech, about sixty years old, repaired badly at least twice.</figcaption></figure>
    <h2>Finding the loose one</h2>
    <p>One joint clicks. The others only creak, because they have been doing its work. Mark the one that clicks with tape and do nothing to the rest.</p>
    <ol><li>Tap the joint apart with a soft hammer.</li><li>Scrape the old glue off until you see wood. New glue does not hold on to old glue.</li><li>Put it together dry. If it rattles, wrap the end in one turn of thin cotton.</li><li>Now the glue. Less than you think.</li><li>Pull it tight with a loop of rope and a spoon, and leave it until tomorrow.</li></ol>
    <p>Then sit on it. A mended chair should make no comment.</p>`, { author: "Teodor Vance" });
  post("smallrepairs", "zip", 4.3 * DAY, "Three zips, one pencil", "A soft pencil fixes more zips than a new slider does. Run it along both sides, then close the zip slowly.", 340, "<p>A soft pencil fixes more zips than a new slider does. Run it along both sides, then close the zip slowly.</p><p>Graphite is dry, so it does not collect dust the way oil does. If the teeth still part behind the slider, the slider has opened with age: pinch its back edges, gently, with pliers.</p>");
  earlier("smallrepairs", ["What a drawer remembers", "Sharpening the one good knife", "A lamp with a loose neck", "Oil, wax, or leave it alone", "The button tin", "Mending in daylight"], [11, 18, 25, 31, 39, 52]);

  post("slowcompiler", "second", 20 * HOUR, "Why the second build is faster", "Nothing about the code changed, yet the second build took a fifth of the time. A walk through the caches between you and the answer.", 1540, `
    <p>Run the build. Wait nineteen seconds. Run it again without touching a file, and it takes four. Where did the other fifteen go?</p>
    <h2>Layers of remembering</h2>
    <p>Three things remember the first build, and only one of them is the build tool. You can switch them off one by one:</p>
    <pre>drop_caches() {
  sync
  echo 3 | sudo tee /proc/sys/vm/drop_caches   # the system's copy of files it has read
}
for run in cold warm; do
  [ "$run" = cold ] &amp;&amp; drop_caches
  /usr/bin/time -f "$run %es" make -s all
done</pre>
    <table><tr><th>What was kept</th><th>First</th><th>Second</th><th>Saved</th><th>Lost when</th></tr><tr><td>Nothing</td><td>19.2 s</td><td>19.0 s</td><td>none</td><td>always</td></tr><tr><td>Files in memory</td><td>19.2 s</td><td>11.7 s</td><td>7.5 s</td><td>the computer restarts</td></tr><tr><td>Files and results</td><td>19.2 s</td><td>4.1 s</td><td>15.1 s</td><td>an input changes</td></tr></table>
    <p>The middle row is the surprise. A good part of a slow build is <em>reading</em>, and the system does you that favour without being asked. The flag <code>--no-cache</code> does not turn it off, so a careful test starts with a restart.</p>
    <p>Measure the cold one. It is the build your colleagues get on Monday.</p>`, { author: "Ines Okabe" });
  post("slowcompiler", "names", 3.4 * DAY, "Naming is a cache too", "A good name saves you from reading the function. A bad one is a cache that returns the wrong answer, quickly.", 910, "<p>A good name saves you from reading the function. A bad one is a cache that returns the wrong answer, quickly.</p>");
  earlier("slowcompiler", ["Reading a flame graph from the bottom", "The test that only fails on Tuesdays", "Small binaries, long nights", "An allocator in ninety lines", "Two clocks are never one clock", "Undefined, but polite", "Write the slow version first", "The linker is a librarian", "What a stack trace leaves out"], [9, 13, 17, 23, 29, 33, 40, 46, 53]);

  const ledger: [string, string][] = [
    ["Council votes to keep the old lighthouse lit", "The lamp costs less to run than a street light, the engineer told the meeting, and boats still thank it."],
    ["Ferry timetable changes from Monday", "The last crossing moves to 22:40, and the 06:15 will wait for the train."],
    ["Bakery on Rope Street reopens after flood", "The oven survived. So did the queue, which began forming at five."],
    ["Library adds a room for people who hum", ""], ["Bridge closed for one night of painting", ""], ["Record catch of umbrellas after gale", ""], ["School choir to sing from the ferry", ""], ["Harbour master retires after 41 years", ""],
    ["New benches face the water this time", ""], ["Storm warning lifted along the coast", ""], ["Allotment waiting list falls to two years", ""], ["Clock tower three minutes fast, by choice", ""], ["Market moves indoors until spring", ""], ["Two swans, one car park, no agreement", ""], ["Night bus gets a second driver", ""],
  ];
  /** The paper's own labels, by the number of the post. */
  const labels: Record<number, string[]> = { 0: ["Council", "Harbour"], 1: ["Transport", "Harbour"], 2: ["Rope Street", "Food"], 3: ["Council", "Books"], 4: ["Transport"], 6: ["Schools"], 9: ["Weather"], 13: ["Transport", "Animals"], 14: ["Transport"] };
  for (const [i, [title, summary]] of ledger.entries()) post("harbourledger", `ledger-${i}`, (0.4 + i * 1.9) * HOUR, title, summary || "The full report is on our site.", 40, `<p>${summary || "The full report is on our site."}</p>`, { partial: true, ...(labels[i] ? { topics: labels[i] } : {}) });
  s.pages["https://harbourledger.example/ledger-0"] = `<html><head><title>Council votes to keep the old lighthouse lit</title></head><body><article><p>The lamp costs less to run than a street light, the engineer told the meeting, and boats still thank it.</p><p>Eleven councillors voted for, two against, and one was on the ferry. The lighthouse has not been needed for navigation since the new buoys were laid, but it has stayed on by habit, and the habit now has a budget line.</p><p>“You can put a price on a lamp,” said the oldest member of the harbour rowing club from the public seats. “It is harder to put one on coming round the point at night and seeing somebody has left it on for you.”</p><p>The bulb will be changed in March.</p></article></body></html>`;
  earlier("kiteweather", ["Steady wind from the west", "A kite for no wind at all", "String, and how it lies", "The field behind the school", "Reading clouds badly"], [16, 24, 30, 43, 50]);

  // ---------------------------------------------------------------- saved pages
  const save = (id: string, title: string, at: string, site: string, days: number, words: number, bytes: number, more: Partial<SavedPage> = {}, blocks?: Block[]) => {
    s.saved.push({ id, url: `https://${at}`, title, site, excerpt: "", savedAt: now - days * DAY, words, bytes, pictures: more.cover === undefined ? 0 : 1, picturesFound: more.cover === undefined ? 0 : 1, ...more });
    s.savedBlocks[id] = blocks ?? [{ t: "p", spans: [{ text: `${title}.` }] }];
  };
  const p = (text: string): Block => ({ t: "p", spans: [{ text }] });
  save("bread", "Bread for people who are busy until Thursday", "slowkitchen.example/bread", "The Slow Kitchen", 1, 1720, 1_240_000, { cover: 0, progress: 0.38, openedAt: now - 7 * HOUR, byline: "Marguerite Aldous", pictures: 1 }, [
    p("Most bread recipes assume that you are at home. This one assumes that you are not. It wants about nine minutes of you, spread over two days, and it does not mind when they are."),
    { t: "img", src: P.loaf, pic: 0, alt: "A round loaf with three cuts, on a dark table", caption: "Wednesday's loaf, baked on Thursday.", w: 1000, h: 660 },
    { t: "h", level: 2, spans: [{ text: "Monday, two minutes" }] },
    p("Stir flour, water, salt and a pinch of yeast in the largest bowl you own. Stop when there is no dry flour left. It will look like a mistake. Cover it with a plate and put it in the fridge."),
    p("The cold does the work that kneading does, only slowly. Overnight the flour drinks the water, and the dough learns to stretch without being taught."),
    { t: "h", level: 2, spans: [{ text: "Tuesday, nothing" }] },
    p("Nothing happens on Tuesday. You may look at it. If you have a bad day, you may skip Wednesday too: the dough gets a little sour and rather better."),
    { t: "quote", spans: [{ text: "The dough is on nobody's calendar but its own." }] },
    p("Bakers call this a long cold rest and are sometimes solemn about it. All it means is that time is an ingredient, and that it is the only one you do not have to buy."),
    { t: "h", level: 2, spans: [{ text: "Wednesday, seven minutes" }] },
    { t: "li", ordered: true, n: 1, depth: 0, spans: [{ text: "Tip the dough on to a floured table and fold it in half four times." }] },
    { t: "li", ordered: true, n: 2, depth: 0, spans: [{ text: "Leave it under the bowl while the oven heats, with a lidded pot inside." }] },
    { t: "li", ordered: true, n: 3, depth: 0, spans: [{ text: "Put the dough in the hot pot, cut the top three times, and close the lid." }] },
    { t: "li", ordered: true, n: 4, depth: 0, spans: [{ text: "Half an hour with the lid, a quarter of an hour without." }] },
    p("The pot keeps the steam in, and the steam keeps the crust soft long enough for the loaf to rise. When you take the lid off, it browns. If it sounds hollow when you knock on the bottom, it is done; if you are not sure, it is probably done."),
    p("Let it cool. This is the only hard part."),
  ]);
  save("paper", "The paper maps nobody threw away", "longfold.example/maps", "Longfold", 3, 2650, 3_610_000, { cover: 0, pictures: 1 });
  save("kitepage", "How a kite holds still", "kiteweather.example/still", "Kite Weather", 4, 1130, 842_000, { cover: 0, pictures: 1 });
  save("queue", "In praise of the short queue", "pedestrian.example/queues", "The Pedestrian", 6, 640, 18_000);
  save("ame", "雨の日の本棚", "amenohon.example/tana", "雨の本", 9, 900, 24_000);
  save("moss", "A year of looking at one wall", "greenmargin.example/wall", "Green Margin", 20, 1890, 2_020_000, { cover: 0, finishedAt: now - 11 * DAY, progress: 1, pictures: 1 });
  s.savedBlocks.kitepage = [{ t: "img", src: P.kite, pic: 0, alt: "A red kite over a green field", w: 1200, h: 700 }, p("A kite that holds still is working hard.")];
  Object.assign(s.pictures, { "bread:0": loaf, "paper:0": chair, "kitepage:0": kite, "moss:0": scar });

  s.feeds["fernandink.example"] = [{ feed: "https://fernandink.example/feed.xml", home: "https://fernandink.example/", title: "Fern & Ink", perWeek: 1.8, latest: [{ title: "Drawing a leaf without looking at the paper", at: now - 2 * DAY, url: "https://fernandink.example/leaf" }, { title: "The green that will not mix", at: now - 6.5 * DAY, url: "https://fernandink.example/green" }, { title: "Sketching on trains, a method", at: now - 10 * DAY, url: "https://fernandink.example/trains" }] }];
  // A site that offers no feed: found by looking at its page, and each post's text is on its own page.
  const crossing = "https://stonebridge.example/letters/";
  s.feeds["stonebridge.example"] = [{ feed: crossing, via: "page", home: crossing, title: "Letters from Stonebridge", perWeek: 0.9, latest: [{ title: "The bridge has a favourite side", at: now - 1.2 * DAY, url: `${crossing}favourite-side` }, { title: "What the river took this winter", at: now - 9 * DAY, url: `${crossing}river-took` }, { title: "A toll of one song, paid in advance", at: now - 17 * DAY, url: `${crossing}toll` }] }];
  s.pages[`${crossing}favourite-side`] = `<html><head><title>The bridge has a favourite side</title></head><body><main><h1>The bridge has a favourite side</h1><p>Everybody in Stonebridge walks on the left going out and on the right coming home, which is the same side of the bridge both times. Nobody was told to. The stones on that side are worn into shallow bowls, and in the rain each bowl holds its own small sky.</p><p>I asked the mason why. He put his hand on the other wall and took it away again at once. “Wind,” he said. “It comes down the river and leans on that side all year. People don't notice that they notice.”</p><p>There is a plan to replace the worn stones in spring. The mason has asked whether they might be put back on the other side instead, to give it a start.</p></main></body></html>`;
  return s;
}
