// Whole pages in the shapes sites really have. The words are written for these tests.
const P = {
  tide: "The tide clock in the harbour office has been wrong since the winter storms, and nobody has asked for it to be put right, because everyone who needs the tide looks out of the window.",
  boats: "There were forty boats here once. Now there are nine, and two of those are kept by people who come down from the city in July, paint a gunwale, and go home again before the weather turns.",
  ice: "The ice house still stands behind the fish market, its walls a metre thick, and on hot days the children sit against the north side of it with their backs to the cold stone.",
  school: "At the school they teach knots in the second year. It began as a joke, a teacher filling a wet afternoon, and it has gone on for thirty years without anybody deciding that it should.",
  end: "When the last boat is tied up, the quay goes quiet from one end to the other, like a row of lamps being put out, and the gulls take back the wall.",
};

/** A blog as WordPress themes write it: a sidebar wrapper around everything, share rows, related posts and comments. */
export const BLOG = `<!doctype html><html lang="en"><head><title>Nine boats left &#8211; Harbour Notes</title>
<meta property="og:site_name" content="Harbour Notes"><meta property="og:image" content="/img/quay-1200.jpg?w=1200"><meta property="og:image:alt" content="The quay at dusk">
</head><body class="single single-post has-sidebar">
<div class="cookie-notice" role="dialog"><p>We use cookies to make this site work and to see how it is used, now and then. Read our policy.</p><button>Accept</button></div>
<div id="page"><header class="site-header"><a href="/">Harbour Notes</a><nav><ul><li><a href="/">Home</a></li><li><a href="/about">About</a></li></ul></nav></header>
<div class="content-sidebar-wrap"><main id="main"><article class="post type-post">
<header class="entry-header"><h1 class="entry-title">Nine boats left</h1><div class="entry-meta"><span class="posted-on">Posted on <time>3 May 2026</time></span> <span class="byline">by <a rel="author" href="/author/ines">Ines Marlow</a></span></div></header>
<div class="entry-content"><p>${P.tide}</p>
<div class="sharedaddy"><h3>Share this:</h3><ul><li><a href="https://social.test/s">Post</a></li><li><a href="https://social.test/f">Send</a></li></ul></div>
<p>${P.boats}</p><h3>The ice house</h3><p>${P.ice} <a href="/ice?utm_source=blog">More about the ice house</a>.</p>
<p>${P.school}</p>
<div id="jp-relatedposts" class="jp-relatedposts"><h3>Related</h3><p>A long week of fog, in which nothing could be seen and everything could be heard, from June.</p></div>
</div><footer class="entry-footer"><span class="cat-links">Posted in <a href="/c/sea">Sea</a></span></footer></article>
<nav class="post-navigation"><a href="/older">Older: The fog week</a></nav>
<div id="comments" class="comments-area"><h2>2 thoughts on “Nine boats left”</h2><ol class="comment-list">
<li><article class="comment-body"><p>My grandfather had the tenth boat, and he would have had something to say about the painting, I am quite sure of that.</p></article></li>
<li><article class="comment-body"><p>Lovely piece, thank you for writing it. I remember the ice house very well, and the smell of the market on Fridays.</p></article></li></ol>
<form class="comment-form"><p>Leave a reply, your address will not be published.</p><textarea></textarea></form></div>
</main><aside class="sidebar"><h2>Recent posts</h2><ul><li><a href="/1">The fog week</a></li><li><a href="/2">Salt</a></li></ul></aside></div>
<footer class="site-footer"><p>All words by the people who wrote them. Please ask before you print them anywhere else.</p></footer></div></body></html>`;

/** A news page: the article in sections that are apart from each other, pictures that load late, and rows between them. */
export const NEWS = `<!doctype html><html><head><title>Town keeps its harbour clock wrong | The Daily Quay</title>
<meta property="og:title" content="Town keeps its harbour clock wrong"><meta name="twitter:creator" content="@dailyquay">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"NewsArticle","headline":"Town keeps its harbour clock wrong","author":[{"@type":"Person","name":"Ola Reed"},{"@type":"Person","name":"Tam Birch"}],"publisher":{"@type":"Organization","name":"The Daily Quay"}}]}</script></head>
<body><div class="app"><div class="css-1x">
<div class="topBar"><a href="/">The Daily Quay</a> <a href="/news">News</a> <a href="/sport">Sport</a> <a href="/subscribe">Subscribe</a></div>
<article><h1>Town keeps its harbour clock wrong</h1><p class="css-9">By Ola Reed and Tam Birch</p><p>12 June 2026 · 4 min read</p>
<figure><picture><source type="image/webp" srcset="/clock.webp?w=600 600w, /clock.webp?w=1200 1200w, /clock.webp?w=2400 2400w"><img src="data:image/gif;base64,R0lGOD" alt="A clock on a white wall"></picture><figcaption>The clock, eleven minutes slow. <span>Photo: O. Reed</span></figcaption></figure>
<section class="css-2"><p>${P.tide}</p><p>${P.boats}</p></section>
<div class="ad-slot" data-ad="1"><p>Advertisement</p><p>Buy a better clock today, with free delivery to every harbour in the country, while stocks last.</p></div>
<section class="css-2"><h2>A vote nobody wanted</h2><p>${P.ice}</p><p>${P.school}</p></section>
<div class="NewsletterSignup"><h2>The morning tide</h2><p>Get our best stories in your inbox every day, before the first boat goes out.</p><form><input></form></div>
<section class="css-2"><p>${P.end}</p></section>
<h2>More from The Daily Quay</h2><ul><li><a href="/a">Gull steals hat</a></li><li><a href="/b">Rope prices rise again</a></li></ul>
</article></div></div></body></html>`;

/** A page from before paragraphs: tables for its columns and two line breaks for a paragraph, in one form. */
export const OLD = `<html><head><title>Harry's Knot Page</title></head><body bgcolor="#ffffff"><form name="aspnetForm" action="./default.aspx"><table width="100%"><tr>
<td width="150" valign="top"><a href="i.html">Index</a><br><a href="b.html">Bowline</a><br><a href="r.html">Reef knot</a><br><a href="g.html">Guest book</a></td>
<td valign="top"><font size="5"><b>Harry's Knot Page</b></font><br><br>${P.school}<br><br><img src="knot.gif" width="400" height="300"><br><br>${P.tide}<br><br>${P.boats}<br><br>
<table border="1"><tr><th>Knot</th><th>Use</th></tr><tr><td>Bowline</td><td>A loop that holds</td></tr><tr><td>Sheet bend</td><td>Two ropes</td></tr></table></td></tr></table></form></body></html>`;

/** A manual: a table of contents, code, and headings with handles. */
export const MANUAL = `<!doctype html><html><head><title>Mooring a boat - Quay docs</title><meta property="og:site_name" content="Quay docs"></head><body>
<div class="layout"><div class="menu sidebar"><a href="/a">Start</a><a href="/b">Install</a></div><div class="markdown-body"><h1>Mooring a boat</h1>
<ul><li><a href="#lines">Lines</a></li><li><a href="#check">Check</a></li><li><a href="#more">More</a></li></ul>
<p>${P.ice}</p><h2 id="lines">Lines <a class="headerlink" href="#lines">¶</a></h2><p>${P.boats}</p><pre><code>moor --bow 2 --stern 2
  # wait for the tide</code></pre><h2 id="check">Check</h2><ol><li>Pull each line.</li><li>Save</li></ol>
<aside class="admonition note"><p>A line that sings is too tight, and will tell you so all night.</p></aside><h2>Related work</h2><p>${P.end} ${P.school}</p></div></div></body></html>`;

/** Nothing here until a script has run. */
export const SHELL = `<!doctype html><html><head><title>Quay</title></head><body><div id="root"></div><noscript>You need to turn on JavaScript to run this app.</noscript><script src="/app.js"></script></body></html>`;

/** A front page: headlines that are links, and no article. */
export const FRONT = `<!doctype html><html><head><title>The Daily Quay</title></head><body><main>${Array.from({ length: 20 }, (_, i) => `<div class="card"><h2><a href="/s/${i}">Story number ${i} of the day, told at some length</a></h2><p><a href="/s/${i}">What happened by the water today, in one line that goes on a little, number ${i}</a></p></div>`).join("")}</main></body></html>`;

/** Chinese: no spaces to count words by, and its own comma. */
export const CHINESE = `<!doctype html><html lang="zh"><head><title>港口的钟_海边日报</title><meta property="og:title" content="港口的钟"><meta name="author" content="林舟"></head><body><div class="nav"><a href="/">首页</a><a href="/n">新闻</a></div><div class="content"><h1>港口的钟</h1>
<p>港口办公室里的潮汐钟，自从冬天的风暴以后就一直不准，也没有人想去修它，因为需要看潮水的人，都会往窗外看一眼。</p><p>这里从前有四十条船，现在只剩下九条，其中两条的主人住在城里，每年七月才来一次，刷一刷漆，天气变坏以前就回去了。</p><p>最后一条船系好以后，码头从这一头到那一头都安静下来，像一排灯一盏一盏地熄灭，海鸥又回到了墙上。</p></div><div class="footer">版权所有</div></body></html>`;

/** A page whose every part is named after something else, so that going by names leaves nothing. */
export const MISNAMED = `<!doctype html><html><head><title>Salt</title></head><body><div class="social-hub"><div class="share"><p>${P.tide}</p></div><div class="promo"><p>${P.boats}</p></div><div class="related"><p>${P.end}</p></div></div></body></html>`;
