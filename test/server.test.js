'use strict';
// The real server on this PC, asked the way a phone, the editor, a script or a hostile web page would ask it.
// No test presses a button that does something on the PC: these also run on Windows, where the keys would really be sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const { PIN, startDeck, until } = require('./helpers');

const NOTHING = { type: 'wait', ms: 0 };
const BUTTONS = {
  pages: [{
    name: 'Ana',
    buttons: [
      { label: 'Tek', action: NOTHING },
      { label: 'Açık', action: NOTHING, toggle: { label: 'Kapalı' } },
      { label: 'Gizli', action: { type: 'cmd', command: 'gizli-komut' }, longPress: { type: 'open', target: 'C:\\gizli-yol\\a.exe' } },
      { label: 'Kamera', widget: 'camera', opt: { url: 'http://admin:gizli-sifre@192.168.1.9/snap.jpg' } },
      { label: 'Bozuk', action: { type: 'keys', keys: 'yok' } },
      null,
    ],
  }],
};
const start = (t, more) => startDeck(t, { buttons: BUTTONS, ...more });

// ---------- PIN ----------

test('PIN olmadan panel açılmaz, doğru PIN açar', async (t) => {
  const { ask } = await start(t);
  const closed = await ask('GET', '/api/config');
  assert.deepEqual([closed.status, closed.body.needPin, closed.body.pages], [401, true, undefined]);
  assert.equal((await ask('POST', '/api/press', { body: { page: 0, index: 0 } })).status, 401);
  assert.equal((await ask('GET', '/api/config', { token: 'a'.repeat(64) })).status, 401);

  const wrong = await ask('POST', '/api/login', { body: { pin: '000000' } });
  assert.deepEqual([wrong.status, wrong.body.token], [401, undefined]);

  const { token } = (await ask('POST', '/api/login', { body: { pin: PIN } })).body;
  assert.equal((await ask('GET', '/api/config', { token })).body.pages[0].name, 'Ana');
});

test('5 yanlış PIN denemesinden sonra doğru PIN de bir süre kabul edilmez', async (t) => {
  const { ask } = await start(t);
  for (let i = 0; i < 5; i++) assert.equal((await ask('POST', '/api/login', { body: { pin: '00000' + i } })).status, 401);
  const r = await ask('POST', '/api/login', { body: { pin: PIN } });
  assert.deepEqual([r.status, r.body.token], [429, undefined]);
});

test('PIN değişince eski cihazlar yeni PIN\'i girmeden giremez', async (t) => {
  const { ask, login } = await start(t);
  const old = await login();
  assert.equal((await ask('POST', '/api/editor/settings', { body: { pin: '12' } })).status, 400);
  assert.equal((await ask('GET', '/api/config', { token: old })).status, 200);
  assert.equal((await ask('POST', '/api/editor/settings', { body: { pin: '7351' } })).status, 200);
  assert.equal((await ask('GET', '/api/config', { token: old })).status, 401);
  assert.equal((await ask('GET', '/api/config', { token: await login('7351') })).status, 200);
});

test('ilk açılışta rastgele PIN ve örnek butonlar oluşur', async (t) => {
  const { ask, login, file } = await startDeck(t, { settings: { pin: '' } });
  const { pin } = JSON.parse(fs.readFileSync(file('ayarlar.json'), 'utf8'));
  assert.match(pin, /^\d{6}$/);
  const config = (await ask('GET', '/api/config', { token: await login(pin) })).body;
  assert.ok(config.pages[0].buttons.length > 0);
  assert.deepEqual(config.pages.flatMap((p) => p.buttons).filter((b) => b && b.error), []);
});

// ---------- the panel ----------

test('butonun ne yaptığı panele gönderilmez', async (t) => {
  const { ask, login } = await start(t);
  const { text, body } = await ask('GET', '/api/config', { token: await login() });
  assert.equal(body.pages[0].buttons[2].label, 'Gizli');
  assert.equal(body.pages[0].buttons[3].widget, 'camera');
  assert.doesNotMatch(text, /gizli-/);
});

test('buton basışı: iki durumlu buton değişir, olmayan ve hatalı buton geri çevrilir', async (t) => {
  const { ask, login } = await start(t);
  const token = await login();
  const { v } = (await ask('GET', '/api/config', { token })).body;
  const press = async (index, more = {}) => { const r = await ask('POST', '/api/press', { token, body: { v, page: 0, index, ...more } }); return [r.status, r.body]; };

  assert.deepEqual(await press(0), [200, { ok: true }]);
  assert.deepEqual(await press(1), [200, { ok: true, on: true }]);
  assert.equal((await ask('GET', '/api/config', { token })).body.pages[0].buttons[1].on, true);
  assert.deepEqual(await press(1), [200, { ok: true, on: false }]);
  assert.equal((await press(0, { long: true }))[0], 404);
  assert.equal((await press(4))[0], 400);
  assert.equal((await press(5))[0], 404);
  assert.equal((await press(0, { page: 9 }))[0], 404);
});

test('panel eski butonları gösteriyorsa basış çalışmaz, yenilemesi istenir', async (t) => {
  const { ask, login } = await start(t);
  const r = await ask('POST', '/api/press', { token: await login(), body: { v: 'eski', page: 0, index: 1 } });
  assert.deepEqual([r.status, r.body.reload], [409, true]);
});

// ---------- who may ask ----------

test('başka bir web sitesi sunucuya istek gönderemez', async (t) => {
  const { ask, port } = await start(t);
  const body = { pin: PIN };
  const status = async (headers) => (await ask('POST', '/api/login', { body, headers })).status;
  assert.equal(await status({ Origin: 'https://kotu.com' }), 403);
  assert.equal(await status({ 'Content-Type': 'text/plain' }), 415);
  assert.equal(await status({ Host: `kotu.com:${port}` }), 403); // a domain that points at this PC
  assert.equal(await status({ Origin: `http://127.0.0.1:${port}` }), 200);
});

test('düzenleyici ağdaki başka bir adresten açılmaz', async (t) => {
  const address = Object.values(os.networkInterfaces()).flat()
    .filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address).find((a) => /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(a));
  if (!address) return t.skip('bu bilgisayarın ev ağı adresi yok');
  const { ask, login } = await start(t, { settings: { host: '0.0.0.0' } });
  assert.equal((await ask('GET', '/api/editor/state')).status, 200);
  const token = await login();
  assert.equal((await ask('GET', '/api/config', { address, token })).status, 200);
  for (const url of ['/editor/', '/api/editor/state', '/api/editor/settings']) assert.equal((await ask('GET', url, { address, token })).status, 403, url);
  return undefined;
});

test('veri klasöründeki ayarlar dosyası adresle okunamaz', async (t) => {
  const { ask, file } = await start(t);
  fs.mkdirSync(file('icons'));
  fs.writeFileSync(file('icons/a.png'), 'resim');
  assert.equal((await ask('GET', '/icons/a.png')).text, 'resim');
  for (const url of ['/icons/..%2fayarlar.json', '/icons/..%5cayarlar.json', '/icons/../ayarlar.json', '/icons/%2e%2e/ayarlar.json', '/..%2fpackage.json']) {
    const r = await ask('GET', url);
    assert.equal(r.status, 404, url);
    assert.doesNotMatch(r.text, new RegExp(PIN), url);
  }
});

test('bozuk ve çok büyük istekler sunucuyu durdurmaz', async (t) => {
  const { ask } = await start(t);
  assert.equal((await ask('POST', '/api/login', { raw: '{' })).status, 400);
  await ask('POST', '/api/login', { raw: '"' + 'x'.repeat(20000) + '"' }).catch(() => {}); // the connection is cut
  assert.equal((await ask('GET', '/')).status, 200);
});

// ---------- webhook ----------

test('webhook kapalıyken ya da yanlış anahtarla çalışmaz, açıkken sadece kendi işini yapar', async (t) => {
  const { ask } = await start(t);
  const push = (key, body = { key: 'sicaklik', value: 21 }, what = 'push') => ask('POST', '/api/' + what, { body, headers: { 'X-Deck-Key': key } });
  assert.equal((await push('')).status, 403);

  await ask('POST', '/api/editor/settings', { body: { hooks: { on: true } } });
  const { key } = (await ask('GET', '/api/editor/settings')).body.hooks;
  assert.ok(key.length >= 16);
  assert.equal((await push('')).status, 401);
  assert.equal((await push('x'.repeat(key.length))).status, 401);
  assert.equal((await push(key)).status, 200);
  assert.equal((await push(key, { key: 'a b', value: 1 })).status, 400);
  assert.equal((await push(key, { page: 'Yok' }, 'goto')).status, 404);
  assert.equal((await push(key, { page: 0, index: 0 }, 'press')).status, 401); // the key is no PIN
});

// ---------- butonlar.json ----------

test('dosya elle bozulunca eski butonlar çalışmaya devam eder, düzelince yenisi gelir', async (t) => {
  const { ask, login, file } = await start(t);
  const token = await login();
  const config = async () => (await ask('GET', '/api/config', { token })).body;
  fs.writeFileSync(file('butonlar.json'), '{ "pages": [');
  const broken = await until(async () => { const c = await config(); return c.error && c; });
  assert.equal(broken.pages[0].name, 'Ana');
  fs.writeFileSync(file('butonlar.json'), JSON.stringify({ pages: [{ name: 'Yeni', buttons: [] }] }));
  const fixed = await until(async () => { const c = await config(); return !c.error && c; });
  assert.equal(fixed.pages[0].name, 'Yeni');
});

test('düzenleyici kaydeder, ilk kayıttan önceki hâli yedekler, başka yerde değişen dosyanın üstüne yazmaz', async (t) => {
  const { ask, file } = await start(t);
  const before = fs.readFileSync(file('butonlar.json'), 'utf8');
  const { version } = (await ask('GET', '/api/editor/state')).body;
  const save = (name, base) => ask('POST', '/api/editor/save', { body: { base, data: { pages: [{ name, buttons: [] }] } } });

  const saved = await save('Bir', version);
  assert.equal(saved.status, 200);
  assert.equal((await save('İki', version)).status, 409);
  assert.equal(JSON.parse(fs.readFileSync(file('butonlar.json'), 'utf8')).pages[0].name, 'Bir');
  assert.equal((await save('İki', saved.body.version)).status, 200);

  const backups = fs.readdirSync(file('yedekler'));
  assert.equal(backups.length, 1);
  assert.equal(fs.readFileSync(file('yedekler/' + backups[0]), 'utf8'), before);
});

test('kullanılamayan dosya kaydedilmez', async (t) => {
  const { ask, file } = await start(t);
  const before = fs.readFileSync(file('butonlar.json'), 'utf8');
  assert.equal((await ask('POST', '/api/editor/save', { body: { force: true, data: { pages: [] } } })).status, 400);
  assert.equal(fs.readFileSync(file('butonlar.json'), 'utf8'), before);
});
