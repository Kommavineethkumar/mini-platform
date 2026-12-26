// A made-up site for measuring: a page as heavy as an ordinary one, every answer 40 ms away. node site.mjs PORT
import http from "node:http";
const DELAY = 40, rows = [["Indian rupee", 84.91], ["Euro", 0.9231], ["Pound", 0.7912], ["Yen", 151.2], ["Dirham", 3.6725], ["Krona", 10.92]];
const pad = "/* " + "x".repeat(110_000) + " */", js = (n) => `${pad}\nlet s${n}=0;for(let i=0;i<4e6;i++){s${n}+=i%7;}window.done${n}=s${n};`;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const page = (body, extra = "") => `<html lang=en><head><title>Money today</title><link rel=stylesheet href=/s.css>${[1, 2, 3, 4, 5, 6].map((n) => `<script src=/a${n}.js></script>`).join("")}</head><body><h1>What one dollar buys around the world today</h1><p>These are the middle rates of the morning, for people who send money home and want to know what it is worth when it gets there. They change with the markets through the day.</p>${body}${Array.from({ length: 14 }, (_, i) => `<img src=/i${i}.png width=80 height=60>`).join("")}${extra}<p>${"Words about money. ".repeat(2000)}</p></body></html>`;
const table = `<h2>Exchange rates</h2><table><thead><tr><th>Currency</th><th>Rate</th></tr></thead><tbody>${rows.map(([n, r]) => `<tr><td>${n}</td><td>${r}</td></tr>`).join("")}</tbody></table>`;
const drawn = `<h2>Exchange rates</h2><div id=t>Loading</div>`, script = `<script>fetch("/api/rates"+location.search).then(r=>r.json()).then(d=>{document.getElementById("t").innerHTML="<table><tr><th>Currency</th><th>Rate</th></tr>"+d.rates.map(r=>"<tr><td>"+r.currency+"</td><td>"+r.rate+"</td></tr>").join("")+"</table>"})</script>`;
let n = 0, bytes = 0;
http.createServer((q, a) => {
  const p = q.url.split("?")[0];
  if (p === "/count") { a.end(JSON.stringify({ n, bytes })); n = 0; bytes = 0; return; }
  const [t, b] = p === "/today" ? ["text/html", page(table)] : p === "/live" ? ["text/html", page(drawn, script)] : p === "/" ? ["text/html", page("<p>Welcome</p>")]
    : p === "/api/rates" ? ["application/json", JSON.stringify({ rates: rows.map(([currency, rate]) => ({ currency, rate })) })] : p.endsWith(".js") ? ["text/javascript", js(p[2])] : p.endsWith(".css") ? ["text/css", pad] : p.endsWith(".png") ? ["image/png", png] : [null, "no"];
  n++; bytes += Buffer.byteLength(b);
  setTimeout(() => { a.writeHead(t ? 200 : 404, { "content-type": t ?? "text/plain", "cache-control": "no-store" }); a.end(b); }, DELAY);
}).listen(Number(process.argv[2]), "127.0.0.1", () => console.log("up"));
