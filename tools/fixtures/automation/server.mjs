// Fixture server for tools/automation-check.sh: two origins on loopback ("127.0.0.1" is the first-party site,
// "127.0.0.2" the third-party one: a different host, so a different site, and an IP address, which cookies accept), a Basic-auth page and a record of what the third-party origin saw.
//   node server.mjs <port-a> <port-b>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const [portA, portB] = process.argv.slice(2).map(Number);
const seen = []; // what the third-party origin received: {path, cookie}

const html = (res, body, status = 200, headers = {}) => {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body);
};

function site(port, other) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const p = url.pathname;
    if (p === '/_seen') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      return res.end(JSON.stringify(seen));
    }
    if (p === '/pixel') {
      // third-party cookie: set on ?set=name, probed on any other request (the Cookie header is recorded). The cookie has no
      // SameSite attribute, so it is only sent on top-level navigations: the check probes by navigating to this URL
      const headers = { 'content-type': 'image/gif', 'cache-control': 'no-store' };
      if (url.searchParams.get('set')) headers['set-cookie'] = `${url.searchParams.get('set')}=1; Path=/; Max-Age=3600`;
      seen.push({ path: req.url, cookie: req.headers.cookie || '' });
      res.writeHead(200, headers);
      return res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
    }
    if (p === '/secret') {
      const want = 'Basic ' + Buffer.from('ada:lovelace').toString('base64');
      if (req.headers.authorization === want) return html(res, '<title>Secret</title><h1 id="who">welcome ada</h1>');
      return html(res, '<title>Denied</title><h1 id="who">denied</h1>', 401, { 'www-authenticate': 'Basic realm="Mini test"' });
    }
    if (p === '/results') {
      const q = url.searchParams.get('q') || '';
      return html(res, `<!doctype html><title>Results: ${q.replace(/[<&]/g, '')}</title><h1>Results for ${q.replace(/[<&]/g, '')}</h1>`);
    }
    if (p === '/slow.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return res.end('window.__slow = 1;');
    }
    const file = path.join(dir, p === '/' ? 'index.html' : path.basename(p));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return html(res, '<title>Not found</title>', 404);
    const text = fs.readFileSync(file, 'utf8').replaceAll('__OTHER__', `http://127.0.0.2:${other}`).replaceAll('__SELF__', `http://127.0.0.1:${port}`);
    return html(res, text);
  });
}

site(portA, portB).listen(portA, '127.0.0.1');
// the third-party origin
site(portB, portA).listen(portB, '127.0.0.2');
console.log('fixtures ready', portA, portB);
