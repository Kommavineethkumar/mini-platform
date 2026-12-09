// Starts an isolated Vite server and runs only this app's mock-host browser tests.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

if (!process.env.CHROME_PATH) {
  process.env.CHROME_PATH = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ].find(existsSync) || '';
  if (!process.env.CHROME_PATH) throw new Error('Set CHROME_PATH to a Chromium executable');
}
/** Each test file is killed after this long. */
/** A shard may be given longer on a loaded machine: BROWSER_TEST_LIMIT_MS. */
const LIMIT_MS = Number(process.env.BROWSER_TEST_LIMIT_MS) || 90000;
const tests = process.argv.slice(2);
if (!tests.length) throw new Error('Pass browser test paths');
const server = await createServer({ root: process.cwd(), server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let child;
let interrupted = false;
const stop = () => { interrupted = true; child?.kill('SIGTERM'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
try {
  await server.listen();
  const port = server.httpServer.address().port;
  for (const test of tests) {
    if (interrupted) { process.exitCode = 1; break; }
    console.log(`Running ${test}`);
    child = spawn(process.execPath, [resolve(test)], {
      stdio: 'inherit', env: { ...process.env, TEST_BASE_URL: `http://127.0.0.1:${port}` }
    });
    const timer = setTimeout(() => { console.error(`${test} timed out: killed after ${LIMIT_MS / 1000} s`); child?.kill('SIGKILL'); }, LIMIT_MS);
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve(signal ? 1 : code));
    }).finally(() => clearTimeout(timer));
    child = undefined;
    if (code !== 0) { process.exitCode = code || 1; break; }
  }
} finally {
  await server.close();
}
