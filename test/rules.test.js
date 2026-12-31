'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Rules, compileRule } = require('../lib/rules');
const { compileButtons, compileAction } = require('../lib/actions');

const PAGES = [{ name: 'Oyun' }, { name: 'Müzik' }];
const rule = (r) => compileRule(r, 0, PAGES, compileAction);

/** Rules over a world the test can change; pages and actions: what the rules asked for. */
function setup(t, ...list) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1e12 });
  const world = { playing: false, voice: 'out' };
  const rules = new Rules({ media: () => ({ playing: world.playing }), voice: () => ({ state: world.voice }), obs: () => null });
  t.after(() => rules.stop());
  const seen = { pages: [], actions: [] };
  rules.on('page', (p) => seen.pages.push(p));
  rules.on('action', (r) => seen.actions.push(r.action.text));
  rules.setRules(list.map(rule));
  return { rules, world, seen, look: () => rules.evaluate() };
}

test('eksik ya da olmayan sayfayı gösteren kural hata alır', () => {
  for (const r of [null, {}, { when: 'yok', page: 'Oyun' }, { when: 'app', page: 'Oyun' }, { when: 'game', page: 'Silinmiş' }, { when: 'game' }]) {
    assert.match(rule(r).error, /^1\. kural: /, JSON.stringify(r));
  }
  assert.equal(rule({ when: 'game', page: 'Oyun' }).error, '');
});

test('kuralda sayfa değiştiren eylem ve bas-konuş kullanılamaz', () => {
  for (const action of [{ type: 'page', page: 'Oyun' }, { type: 'panel', do: 'dark' }, { type: 'audio', do: 'ptt' }]) assert.ok(rule({ when: 'game', action }).error);
});

test('program adları .exe ve büyük harf olmadan karşılaştırılır', () => {
  assert.deepEqual(rule({ when: 'app', app: ' Photoshop.EXE, illustrator ,', page: 'Oyun' }).apps, ['photoshop', 'illustrator']);
});

test('hatalı kural uyarı verir, kapalı olan vermez', () => {
  const warnings = (on) => compileButtons({ pages: [{ name: 'Ana' }], rules: [{ when: 'game', page: 'Silinmiş', on }] }).warnings.length;
  assert.equal(warnings(true), 1);
  assert.equal(warnings(false), 0);
});

test('iki kural birden doğruysa üstteki kazanır, hiçbiri doğru değilse geri dönülür', (t) => {
  const { world, seen, look } = setup(t, { when: 'voice', page: 'Oyun' }, { when: 'media', page: 'Müzik' });
  world.playing = true; look();
  world.voice = 'in'; look(); look();
  world.voice = 'out'; look();
  world.playing = false; look();
  assert.deepEqual(seen.pages, ['Müzik', 'Oyun', 'Müzik', '']);
});

test('kapalı ve hatalı kurallar çalışmaz', (t) => {
  const { world, seen, look } = setup(t, { when: 'media', page: 'Müzik', on: false }, { when: 'media', page: 'Silinmiş' });
  world.playing = true; look();
  assert.deepEqual(seen.pages, []);
});

test('kuralın eylemi her başlangıçta bir kez çalışır', (t) => {
  const { world, seen, look } = setup(t, { when: 'media', action: { type: 'text', text: 'çalıyor' } });
  t.mock.timers.tick(6000);
  world.playing = true; look(); look();
  assert.deepEqual(seen.actions, ['çalıyor']);
  world.playing = false; look();
  world.playing = true; look();
  assert.deepEqual(seen.actions, ['çalıyor', 'çalıyor']);
});

test('kaydedince zaten doğru olan kuralın eylemi çalışmaz', (t) => {
  const { world, seen, look } = setup(t, { when: 'media', action: { type: 'text', text: 'çalıyor' } });
  world.playing = true; look();
  t.mock.timers.tick(6000); look();
  assert.deepEqual(seen.actions, []);
});

test('öne gelen program sayfasını açar; Control Deck öne gelince sayfa olduğu gibi kalır', (t) => {
  const { rules, seen, look } = setup(t, { when: 'app', app: 'photoshop', page: 'Oyun' });
  const front = (exe) => { rules.front = { exe }; look(); return seen.pages; };
  assert.deepEqual(front('Photoshop.exe'), ['Oyun']);
  assert.deepEqual(front('Control Deck.exe'), ['Oyun']);
  assert.deepEqual(front('explorer.exe'), ['Oyun', '']);
});
