// Invented channels and shows, written the way the real services write their feeds and pages.
export const ID = "UCslowoven00000000000abc";
export const CHANNEL_FEED = `https://www.youtube.com/feeds/videos.xml?channel_id=${ID}`;
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

export const youtube = (n = 4) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <link rel="self" href="http://www.youtube.com/feeds/videos.xml?channel_id=${ID}"/><id>yt:channel:${ID}</id><yt:channelId>${ID}</yt:channelId>
 <title>Slow Oven</title><link rel="alternate" href="https://www.youtube.com/channel/${ID}"/><author><name>Slow Oven</name></author>
${Array.from({ length: n }, (_, i) => ` <entry><id>yt:video:ovenbrick0${i}</id><yt:videoId>ovenbrick0${i}</yt:videoId><title>Bread oven, part ${n - i}</title><link rel="alternate" href="https://www.youtube.com/watch?v=ovenbrick0${i}"/>
  <author><name>Slow Oven</name></author><published>${day(i + 1)}</published><updated>${day(i)}</updated>
  <media:group><media:title>Bread oven</media:title><media:content url="https://www.youtube.com/v/ovenbrick0${i}?version=3" type="application/x-shockwave-flash" width="640" height="390"/><media:thumbnail url="https://i4.ytimg.example/vi/ovenbrick0${i}/hqdefault.jpg" width="480" height="360"/><media:description>Three days and 212 bricks. Plans: https://slowoven.example/plans

0:00 The wall
12:30 The arch &amp; why it fell
1:02:05 First bread</media:description></media:group></entry>`).join("\n")}
</feed>`;

export const peertube = `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Quiet Workshop</title><link>https://tube.example</link>
<item><title><![CDATA[A drawer that closes by itself]]></title><link>https://tube.example/w/drawer</link><guid isPermaLink="false">https://tube.example/w/drawer</guid><pubDate>${new Date(Date.now() - 86_400_000).toUTCString()}</pubDate>
<description><![CDATA[Two springs and patience.]]></description><content:encoded><![CDATA[<p>Two springs and patience.</p>]]></content:encoded><dc:creator>bench</dc:creator><media:category>11</media:category><media:embed url="/videos/embed/drawer"/><media:player url="/w/drawer"/>
<enclosure type="application/x-bittorrent" url="https://tube.example/download/drawer.torrent" length="80"/>
<media:group><media:content url="https://tube.example/static/drawer-1080.mp4" fileSize="900" type="video/mp4" medium="video" duration="754" height="1080"/><media:content url="https://tube.example/static/drawer-480.mp4" type="video/mp4" medium="video" duration="754"/></media:group>
<media:thumbnail url="/lazy-static/previews/drawer.jpg" width="850"/></item></channel></rss>`;

export interface Episode { title?: string; link?: string; audio?: string; type?: string; duration?: string; more?: string; notes?: string; guid?: string; ago?: number }
export const podcast = (episodes: Episode[], more = `<itunes:image href="https://ferry.example/face.jpg"/>`) => `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Night Ferry</title><link>https://ferry.example/</link>${more}
${episodes.map((e, i) => `<item><title>${e.title ?? `Crossing ${i}`}</title>${e.link === undefined ? `<link>https://ferry.example/${i}</link>` : e.link && `<link>${e.link}</link>`}<guid isPermaLink="false">${e.guid ?? `ferry-${i}`}</guid><pubDate>${new Date(Date.now() - (e.ago ?? i + 1) * 86_400_000).toUTCString()}</pubDate><enclosure url="${e.audio ?? `https://sound.example/${i}.mp3`}" type="${e.type ?? "audio/mpeg"}" length="0"/>${e.duration === undefined ? "" : `<itunes:duration>${e.duration}</itunes:duration>`}${e.more ?? ""}<content:encoded><![CDATA[${e.notes ?? "<p>What the mate remembers.</p>"}]]></content:encoded></item>`).join("\n")}</channel></rss>`;

export const words = (n: number) => `<p>${"tide ".repeat(n).trim()}</p>`;
/** A channel's page: much script first, and its feed named in the head. */
export const channelPage = (named = true) => `<!DOCTYPE html><html><head><title>Slow Oven - YouTube</title><script>var a = "<link rel='x'>";${"/* */".repeat(500)}</script>${named ? `<link rel="alternate" type="application/rss+xml" title="RSS" href="${CHANNEL_FEED}">` : ""}<link rel="canonical" href="https://www.youtube.com/channel/${ID}"></head><body><ytd-app></ytd-app></body></html>`;
