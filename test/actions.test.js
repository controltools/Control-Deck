'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compileAction, compileButtons, runAction, expandEnv } = require('../lib/actions');

const page = (...buttons) => ({ pages: [{ name: 'Ana', buttons }] });
const first = (button) => compileButtons(page(button)).pages[0].buttons[0];
const open = { type: 'open', target: 'calc.exe' };

/** What the actions work with; remembers what the PowerShell helper was asked. answers: { op: answer }. */
function fakeWorld(answers = {}) {
  const sent = [];
  return { sent, helper: { send: async (m) => { sent.push(m); return answers[m.op]; } } };
}

// ---------- one action ----------

test('tuş kombinasyonu büyük harfe ve boşluğa bakmadan Windows kodlarına çevrilir', () => {
  assert.deepEqual(compileAction({ type: 'keys', keys: 'Ctrl + SHIFT+m' }).vks, [0x11, 0x10, 0x4D]);
  assert.deepEqual(compileAction({ type: 'keys', keys: 'f13' }).vks, [0x7C]);
  assert.deepEqual(compileAction({ type: 'keys', keys: 'num0+9' }).vks, [0x60, 0x39]);
});

test('bilinmeyen tuş, adıyla birlikte geri çevrilir', () => {
  assert.throws(() => compileAction({ type: 'keys', keys: 'ctrl+şift' }), /şift/);
  assert.throws(() => compileAction({ type: 'keys', keys: '' }));
});

test('tekrar ve basılı tutma sınırların dışına çıkamaz', () => {
  const a = compileAction({ type: 'keys', keys: 'a', repeat: 9999, hold: -5 });
  assert.equal(a.repeat, 50);
  assert.equal(a.hold, 0);
});

test('komut, gizli pencerede cmd.exe ile çalışır', () => {
  assert.deepEqual(compileAction({ type: 'cmd', command: 'shutdown /a' }),
    { type: 'open', target: 'cmd.exe', args: '/d /c shutdown /a', cwd: '', hidden: true });
  assert.equal(compileAction({ type: 'cmd', command: 'dir', hidden: false }).hidden, false);
});

test('eksik ayarlı eylemler geri çevrilir', () => {
  const wrong = [
    null, {}, { type: 'yok' }, { type: 'open' }, { type: 'cmd' }, { type: 'text', text: '' }, { type: 'media', key: 'yok' },
    { type: 'steam', account: '  ' }, { type: 'discord', do: 'join', channel: 'genel' }, { type: 'audio', do: 'output' },
    { type: 'audio', do: 'app', app: 'spotify' }, { type: 'system', do: 'format' }, { type: 'ha', entity: 'salon' },
    { type: 'wol', mac: '1A:2B' }, { type: 'wol', mac: '1A:2B:3C:4D:5E:6F', ip: 'ev' }, { type: 'macro', steps: [] }, { type: 'cycle', steps: [open] },
  ];
  for (const a of wrong) assert.throws(() => compileAction(a), Error, JSON.stringify(a));
});

test('ses dosyası eylemi başka tür bir dosyayı kabul etmez', () => {
  assert.throws(() => compileAction({ type: 'play', file: 'C:\\oyun.exe' }));
  assert.equal(compileAction({ type: 'play', file: '"C:\\Sesler\\alkis.mp3"' }).file, 'C:\\Sesler\\alkis.mp3');
});

test('MAC adresi her yazılışta aynı biçime gelir', () => {
  assert.equal(compileAction({ type: 'wol', mac: '1A-2B-3C-4D-5E-6F' }).mac, '1a2b3c4d5e6f');
});

test('makrodaki hata kaçıncı adımda olduğunu söyler', () => {
  assert.throws(() => compileAction({ type: 'macro', steps: [open, { type: 'keys', keys: 'yok' }] }), /^Error: 2\. adım/);
});

test('makrolar sınırsız iç içe geçemez', () => {
  const nest = (n) => (n ? { type: 'macro', steps: [nest(n - 1)] } : open);
  assert.doesNotThrow(() => compileAction(nest(3)));
  assert.throws(() => compileAction(nest(4)));
});

test('bas-konuş, panel işi ve sırayla geçen eylem makro içine giremez', () => {
  for (const a of [{ type: 'audio', do: 'ptt' }, { type: 'panel', do: 'light' }, { type: 'cycle', steps: [open, open] }]) {
    assert.doesNotThrow(() => compileAction(a));
    assert.throws(() => compileAction({ type: 'macro', steps: [a] }), Error, a.type);
  }
});

// ---------- butonlar.json ----------

test('hatalı buton dosyayı durdurmaz: kendisi hata alır, ötekiler çalışır', () => {
  const r = compileButtons(page({ label: 'Bozuk', action: { type: 'keys', keys: 'yok' } }, null, { label: 'Sağlam', action: open }));
  const [bad, empty, good] = r.pages[0].buttons;
  assert.match(bad.error, /yok/);
  assert.equal(bad.action, null);
  assert.equal(empty, null);
  assert.equal(good.error, '');
  assert.equal(good.action.target, 'calc.exe');
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /^Ana › Bozuk: /);
});

test('sayfası olmayan dosya kullanılamaz', () => {
  for (const data of [null, {}, { pages: [] }, { pages: 'x' }]) assert.throws(() => compileButtons(data));
});

test('ızgara ve buton boyutu sınırların içine çekilir', () => {
  const r = compileButtons({ grid: { columns: 99, rows: 0 }, ...page({ action: open, span: { w: 50, h: 'x' } }) });
  assert.deepEqual(r.grid, { columns: 10, rows: 1 });
  assert.deepEqual(r.pages[0].buttons[0].span, { w: 10, h: 1 });
  assert.deepEqual(compileButtons(page()).grid, { columns: 5, rows: 3 });
});

test('renk olmayan bir metin panele renk olarak gitmez', () => {
  assert.equal(first({ color: '#5865F2', action: open }).color, '#5865F2');
  assert.equal(first({ color: 'red;background:url(//x)', action: open }).color, '');
});

test('birlikte olamayan seçenekler hata verir', () => {
  const ptt = { type: 'audio', do: 'ptt' };
  const go = { type: 'page', page: 'Ana' };
  assert.ok(first({ action: open, confirm: true, longPress: open }).error);
  assert.ok(first({ action: go, toggle: {} }).error);
  assert.ok(first({ action: open, toggle: { action: go } }).error);
  assert.ok(first({ action: ptt, toggle: {} }).error);
  assert.ok(first({ action: ptt, confirm: true }).error);
  assert.ok(first({ action: open, longPress: ptt }).error);
  assert.equal(first({ action: open, longPress: go }).error, '');
});

test('iki durumlu buton, gerçek durumu bilinen eylemlerde onu izler', () => {
  const sync = (action, toggle = {}) => first({ action, toggle }).sync;
  assert.equal(sync({ type: 'audio', do: 'mic' }), 'mic');
  assert.equal(sync({ type: 'discord', do: 'deaf' }), 'discord-deaf');
  assert.equal(sync({ type: 'audio', do: 'output', device: 'Kulaklık', device2: 'Hoparlör' }), 'output');
  assert.equal(sync(open), '');
  assert.equal(first({ action: { type: 'audio', do: 'mic' } }).sync, '');
});

test('bilinmeyen kutucuk hata verir, yığın içindeki sağlam kutucuklar kalır', () => {
  assert.ok(first({ widget: 'yok' }).error);
  assert.ok(first({ widget: 'stack', items: [] }).error);
  const stack = first({ widget: 'stack', items: [{ widget: 'clock' }, { widget: 'yok' }, { widget: 'stack', items: [] }] });
  assert.equal(stack.error, '');
  assert.deepEqual(stack.items.map((x) => !!x.error), [false, true]);
});

test('sayfanın görüneceği cihaz tanınmıyorsa sayfa her yerde görünür', () => {
  const on = (v) => compileButtons({ pages: [{ on: v }] }).pages[0].on;
  assert.equal(on('phone'), 'phone');
  assert.equal(on('d:abc123-xyz'), 'd:abc123-xyz');
  assert.equal(on('televizyon'), '');
});

test('gece ekranının saatleri denetlenir', () => {
  const night = (n) => compileButtons({ ...page(), panel: { night: n } }).panel.night;
  assert.equal(night({ from: '9:05' }).from, '09:05');
  assert.equal(night({ from: '25:00' }).from, '23:00');
  assert.equal(night({ bright: 500 }).bright, 100);
});

// ---------- running ----------

test('makro adımları sırayla çalışır, hata veren adımdan sonrası çalışmaz', async () => {
  const w = fakeWorld();
  const macro = (...steps) => compileAction({ type: 'macro', steps });
  await runAction(macro({ type: 'keys', keys: 'a' }, { type: 'text', text: 'gg', enter: true }), w);
  assert.deepEqual(w.sent.map((m) => m.cmd), ['keys', 'text']);
  assert.equal(w.sent[1].text, 'gg\n');

  w.sent.length = 0;
  w.obs = { request: async () => { throw new Error('OBS kapalı'); } };
  await assert.rejects(runAction(macro({ type: 'obs', scene: 'Oyun' }, { type: 'keys', keys: 'a' }), w), /OBS kapalı/);
  assert.deepEqual(w.sent, []);
});

test('tekrarlı tuş istenen sayıda gönderilir', async () => {
  const w = fakeWorld();
  await runAction(compileAction({ type: 'media', key: 'volup', repeat: 5 }), w);
  assert.equal(w.sent.length, 5);
  assert.deepEqual(w.sent[0].vks, [0xAF]);
});

test('sırayla geçen buton her basışta sıradakini yapar, sonra başa döner', async () => {
  const w = fakeWorld();
  const a = compileAction({ type: 'cycle', steps: [{ type: 'text', text: 'bir' }, { type: 'text', text: 'iki' }] });
  for (let i = 0; i < 3; i++) await runAction(a, w);
  assert.deepEqual(w.sent.map((m) => m.text), ['bir', 'iki', 'bir']);
});

test('iki aygıtlı ses butonu o an kullanılmayan aygıta geçer', async () => {
  const a = compileAction({ type: 'audio', do: 'output', device: 'Kulaklık', device2: 'Hoparlör' });
  const chosen = async (now) => {
    const w = fakeWorld({ state: { output: { id: '1', name: now } } });
    await runAction(a, w);
    return w.sent.at(-1).name;
  };
  assert.equal(await chosen('Kulaklık (USB)'), 'Hoparlör');
  assert.equal(await chosen('Hoparlör (Realtek)'), 'Kulaklık');
});

test('"mikrofonlar ve kamera kapalı" OBS kapalıyken de mikrofonları kapatır', async () => {
  let off = 0;
  await runAction(compileAction({ type: 'audio', do: 'micsoff' }), {
    sound: { micsOff: async () => { off++; } }, obs: { request: async () => { throw new Error('OBS kapalı'); } },
  });
  assert.equal(off, 1);
});

test('dosya yolundaki bilinen değişken açılır, bilinmeyen olduğu gibi kalır', (t) => {
  process.env.DECK_TEST_KLASOR = 'C:\\Oyun';
  t.after(() => { delete process.env.DECK_TEST_KLASOR; });
  assert.equal(expandEnv('%DECK_TEST_KLASOR%\\a.exe %DECK_TEST_YOK%'), 'C:\\Oyun\\a.exe %DECK_TEST_YOK%');
});
