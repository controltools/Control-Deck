'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Addons, cleanAddon, cleanSet } = require('../lib/addons');
const { tempDir } = require('./helpers');

const file = (more = {}) => ({ deck: 'eklenti', id: 'zar', name: 'Zar', html: '<p>6</p>', ...more });

test('kimliği dosya adı olamayacak eklenti kurulmaz', () => {
  for (const id of ['', 'a', '../zar', 'Zar', 'zar/x', 'zar.json', '-zar', 'x'.repeat(41)]) assert.throws(() => cleanAddon(file({ id })), /kimliği/, id);
  assert.equal(cleanAddon(file({ id: 'son-depremler' })).id, 'son-depremler');
});

test('içi boş ya da çok büyük eklenti kurulmaz', () => {
  assert.throws(() => cleanAddon(file({ html: ' ' })), /boş/);
  assert.throws(() => cleanAddon(file({ html: 'x'.repeat(300 * 1024 + 1) })), /300 KB/);
  assert.throws(() => cleanAddon({ html: 'x', id: 'zar' }), /eklentisi değil/);
});

test('eklenti ev ağına, bu bilgisayara ya da belirsiz adreslere izin isteyemez', () => {
  for (const host of ['localhost', '127.0.0.1', '192.168.1.1', 'modem.local', 'nas.lan', 'a.internal', '*.ornek.com', 'ornek.com:8080', 'https://ornek.com', 'ornek.com/x']) {
    assert.throws(() => cleanAddon(file({ hosts: [host] })), /adres geçersiz/, host);
  }
  assert.throws(() => cleanAddon(file({ hosts: Array.from({ length: 9 }, (_, i) => `a${i}.com`) })), /8 siteye/);
  assert.deepEqual(cleanAddon(file({ hosts: ['Ornek.com', 'ornek.com ', 'api.ornek.com'] })).hosts, ['ornek.com', 'api.ornek.com']);
});

test('eklenti sadece bilinen izinleri alır, adı satır ve yön karakteri taşımaz', () => {
  const a = cleanAddon(file({ reads: ['media', 'pin', 'media'], name: 'Zar\n\u202ekötü', kötü: 1 }));
  assert.deepEqual(a.reads, ['media']);
  assert.equal(a.name, 'Zar kötü');
  assert.ok(!('kötü' in a));
});

test('kurulan eklenti yeniden açılınca yerindedir, silinen gider, bozuk dosya ötekileri durdurmaz', (t) => {
  const dir = path.join(tempDir(t), 'eklentiler');
  new Addons(dir).install(file());
  fs.writeFileSync(path.join(dir, 'bozuk.json'), '{');
  const again = new Addons(dir);
  assert.deepEqual(again.list().map((a) => a.id), ['zar']);
  assert.equal(again.get('zar').html, '<p>6</p>');
  again.remove('zar');
  assert.equal(new Addons(dir).get('zar'), null);
  assert.throws(() => again.remove('zar'), /bulunamadı/);
});

test('kutucuk ayarlarından sadece kısa yazı, sayı ve evet/hayır kalır', () => {
  assert.deepEqual(cleanSet({ ev: 'GS', n: 3, on: true, 'x y': 1, nesne: {}, sonsuz: Infinity, uzun: 'a'.repeat(900) }), { ev: 'GS', n: 3, on: true, uzun: 'a'.repeat(500) });
});

// ---------- asking a site ----------

/**
 * An installed add-on that may ask ornek.com; the internet answers with reply(url). asked: what really went out.
 * Like the real fetch it follows a redirect by itself unless it is told not to.
 */
function online(t, reply = () => new Response('tamam')) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async function go(url, options = {}) {
    asked.push(String(url));
    const r = reply(String(url));
    const to = r.headers.get('location');
    return to && options.redirect !== 'manual' ? go(new URL(to, url), options) : r;
  });
  const addons = new Addons(tempDir(t));
  addons.install(file({ hosts: ['ornek.com'] }));
  return { asked, get: (url) => addons.fetch('zar', url) };
}

test('eklenti izinli siteye sorar', async (t) => {
  const { get, asked } = online(t);
  assert.equal(await get('https://ornek.com/a?b=1'), 'tamam');
  assert.deepEqual(asked, ['https://ornek.com/a?b=1']);
});

test('izinsiz adrese istek hiç çıkmaz', async (t) => {
  const { get, asked } = online(t);
  for (const url of ['http://ornek.com/', 'https://baska.com/', 'https://alt.ornek.com/', 'https://ornek.com:8443/', 'https://ali@ornek.com/', 'https://192.168.1.1/', 'https://ornek.com.kotu.com/', 'file:///c:/x', 'x']) {
    await assert.rejects(get(url), { status: 400 }, url);
  }
  assert.deepEqual(asked, []);
});

test('izinli site başka bir siteye yönlendirirse orada durulur', async (t) => {
  const to = (location) => new Response(null, { status: 302, headers: { location } });
  const { get, asked } = online(t, (url) => (url.endsWith('/kotu') ? to('http://192.168.1.1/') : url.endsWith('/iyi') ? to('/son') : new Response('son')));
  await assert.rejects(get('https://ornek.com/kotu'), /izni yok/);
  assert.deepEqual(asked, ['https://ornek.com/kotu']);
  assert.equal(await get('https://ornek.com/iyi'), 'son');
});

test('sonsuz yönlendirme, hata ve çok büyük yanıt geri çevrilir', async (t) => {
  const { get } = online(t, (url) => (url.endsWith('/tur') ? new Response(null, { status: 302, headers: { location: '/tur' } })
    : url.endsWith('/yok') ? new Response('', { status: 404 }) : new Response('x'.repeat(512 * 1024 + 1))));
  await assert.rejects(get('https://ornek.com/tur'), /yönlendirme/);
  await assert.rejects(get('https://ornek.com/yok'), /404/);
  await assert.rejects(get('https://ornek.com/buyuk'), /büyük/);
});

test('eklenti dakikada en fazla 30 kez sorabilir', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const { get, asked } = online(t);
  for (let i = 0; i < 30; i++) await get('https://ornek.com/');
  await assert.rejects(get('https://ornek.com/'), /çok sık/);
  assert.equal(asked.length, 30);
  t.mock.timers.tick(60000);
  assert.equal(await get('https://ornek.com/'), 'tamam');
});
