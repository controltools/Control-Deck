'use strict';
// Shared by the tests: a real Control Deck server on this PC with a data folder of its own, and requests to it.
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { createDeck } = require('../lib/deck');

const PIN = '482913';

console.log = () => {}; // the server writes its log to the console as well

/** An empty folder that is gone after the test. before: what has to end first (hooks run in the order they were added). */
function tempDir(t, before = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-test-'));
  t.after(async () => {
    await before();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return dir;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/**
 * Starts the server with these buttons. This PC needs the PIN too (localNeedsPin), like a phone would.
 * Returns ask(method, path, { body, token, headers, raw, address }) -> { status, body, text }.
 */
async function startDeck(t, { buttons, settings = {} } = {}) {
  let deck = null;
  const dir = tempDir(t, () => deck && deck.stop());
  const port = await freePort();
  const file = (name) => path.join(dir, name);
  fs.writeFileSync(file('ayarlar.json'), JSON.stringify({ port, host: '127.0.0.1', pin: PIN, localNeedsPin: true, ...settings }));
  if (buttons) fs.writeFileSync(file('butonlar.json'), JSON.stringify(buttons));

  deck = createDeck({ dataDir: dir });
  await deck.start();

  function ask(method, url, { body, token, headers = {}, raw, address = '127.0.0.1' } = {}) {
    const data = raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: address, port, method, path: url, agent: false,
        headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { 'X-Deck-Token': token } : {}), ...headers },
      }, (res) => {
        const parts = [];
        res.on('data', (c) => parts.push(c));
        res.on('end', () => {
          const text = Buffer.concat(parts).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (e) { /* a page or a picture */ }
          resolve({ status: res.statusCode, body: json, text });
        });
      });
      req.on('error', reject);
      req.end(data);
    });
  }

  const login = async (pin = PIN) => (await ask('POST', '/api/login', { body: { pin } })).body.token;
  return { ask, login, file, port };
}

/** Asks again and again until it is so (the server reads a changed file a moment later). */
async function until(check, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const r = await check();
    if (r) return r;
    if (Date.now() > end) throw new Error('beklenen olmadı (' + ms + ' ms)');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

module.exports = { PIN, tempDir, startDeck, until };
