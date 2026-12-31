'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeDesign, readPackage, gate, scrub } = require('../lib/share');

const PNG = 'iVBORw0KGgo=';
const none = { image: () => '', addon: () => null };
const design = (...buttons) => ({ deck: 'tasarim', format: 1, name: 'Deneme', pages: [{ name: 'Ana', buttons }] });
const give = (buttons, more = {}, from = none) => makeDesign({ data: { pages: [{ name: 'Ana', buttons }] }, which: [0], name: 'Deneme', ...more }, from);

// ---------- giving a design away: nothing personal may leave ----------

test('dosya yolundaki Windows kullanıcı adı çıkarılır', () => {
  assert.equal(scrub('C:\\Users\\Ayşe Nur\\Desktop\\a.exe'), '%USERPROFILE%\\Desktop\\a.exe');
  assert.equal(scrub('d:/users/ali/AppData/Local/x'), '%LOCALAPPDATA%/x');
  assert.equal(scrub('C:\\Users\\ali\\AppData\\Roaming\\x'), '%APPDATA%\\x');
  assert.equal(scrub('C:\\Program Files\\x'), 'C:\\Program Files\\x');
});

test('kişisel bilgiler tasarımla gitmez ve çıkarıldıkları söylenir', () => {
  const secrets = {
    'gizli-steam': { type: 'steam', account: 'gizli-steam' },
    '123456789012345678': { type: 'discord', do: 'join', channel: '123456789012345678' },
    'Gizli Kulaklık': { type: 'audio', do: 'output', device: 'Gizli Kulaklık', id: '{gizli-id}' },
    '1A:2B:3C:4D:5E:6F': { type: 'wol', mac: '1A:2B:3C:4D:5E:6F', ip: '192.168.1.255' },
    'gizli.mp3': { type: 'play', file: 'C:\\Sesler\\gizli.mp3' },
    'light.gizli': { type: 'ha', entity: 'light.gizli' },
    'spotify:playlist:gizli': { type: 'spotify', uri: 'spotify:playlist:gizli' },
    'gizli mesaj': { type: 'text', text: 'gizli mesaj' },
    'gizlikisi': { type: 'open', target: 'C:\\Users\\gizlikisi\\a.exe' },
  };
  for (const [secret, action] of Object.entries(secrets)) {
    // wherever the action sits: on the button, held, in the second state, inside a macro
    for (const button of [
      { action }, { action: { type: 'wait' }, longPress: action }, { action: { type: 'wait' }, toggle: { label: 'x', action } },
      { action: { type: 'macro', steps: [{ type: 'wait' }, action] } },
    ]) {
      const { pkg, removed } = give([button]);
      assert.ok(!JSON.stringify(pkg).includes(secret), `${secret} pakette kaldı: ${JSON.stringify(pkg.pages)}`);
      assert.equal(removed.length, 1, `${secret}: ${JSON.stringify(removed)}`);
    }
  }
});

test('kutucukların kişisel ayarları gitmez, yığının içindekiler de', () => {
  const tiles = {
    'Gizlişehir': { widget: 'weather', opt: { name: 'Gizlişehir', lat: 38.4, lon: 27.1 } },
    'rtsp://gizli': { widget: 'camera', opt: { url: 'rtsp://gizli' } },
    'C:\\Gizli': { widget: 'photos', opt: { dir: 'C:\\Gizli' } },
    'Gizli Sunucu': { widget: 'dclist', opt: { guild: '1', guildName: 'Gizli Sunucu' } },
    'light.gizli': { widget: 'ha', opt: { list: [{ id: 'light.gizli' }] } },
    'gizli-not': { widget: 'note', opt: { id: 'gizli-not' } },
  };
  for (const [secret, tile] of Object.entries(tiles)) {
    for (const button of [tile, { widget: 'stack', items: [{ widget: 'clock' }, tile] }]) {
      const text = JSON.stringify(give([button]).pkg);
      assert.ok(!text.includes(JSON.stringify(secret).slice(1, -1)), `${secret} pakette kaldı`);
      assert.ok(text.includes(tile.widget));
    }
  }
});

test('yazılacak metin istenirse kalır ve gözden geçirilecekler arasında görünür', () => {
  const r = give([{ label: 'Selam', action: { type: 'text', text: 'iyi oyunlar' } }], { keepText: true });
  assert.equal(r.pkg.pages[0].buttons[0].action.text, 'iyi oyunlar');
  assert.deepEqual(r.review, ['Ana › Selam: iyi oyunlar']);
});

test('sadece seçilen sayfalar ve onların resimleri gider', () => {
  const data = { pages: [{ name: 'Gizli', buttons: [{ icon: 'gizli.png' }] }, { name: 'Açık', buttons: [{ icon: 'acik.png' }, { icon: '🎮' }] }] };
  const { pkg } = makeDesign({ data, which: [1, 1, 7], name: 'Deneme' }, { ...none, image: () => PNG });
  assert.deepEqual(pkg.pages.map((p) => p.name), ['Açık']);
  assert.deepEqual(Object.keys(pkg.images), ['acik.png']);
});

test('sayfa ya da ad olmadan tasarım yapılmaz', () => {
  assert.throws(() => give([], { which: [] }), /sayfa/);
  assert.throws(() => give([], { name: '  ' }), /ad ver/);
});

// ---------- taking a design in: nothing may run that the user did not allow ----------

test('başkasının dosyasında tanınmayan her şey atılır', () => {
  const { pkg } = readPackage(JSON.stringify({
    ...design({ label: 'x', onclick: 'kötü', action: { type: 'keys', keys: 'a', target: 'kötü.exe' } }, { action: { type: 'format' } }, { widget: 'yok' }, 'x'),
    kötü: 1,
  }));
  assert.deepEqual(pkg.pages[0].buttons, [{ label: 'x', icon: undefined, action: { type: 'keys', keys: 'a' } }, { icon: undefined }, null, null]);
  assert.ok(!('kötü' in pkg));
});

test('bozuk, yabancı ve daha yeni dosyalar geri çevrilir', () => {
  assert.throws(() => readPackage('{'), /okunamadı/);
  assert.throws(() => readPackage('{"a":1}'), /değil/);
  assert.throws(() => readPackage({ ...design(null), format: 2 }), /yeni/);
  assert.throws(() => readPackage(' '.repeat(12 * 1024 * 1024 + 1)), /büyük/);
});

const RISKY = {
  komut: { type: 'cmd', command: 'del x' },
  program: { type: 'open', target: 'x.exe' },
  yazı: { type: 'text', text: 'x' },
  kapatma: { type: 'system', do: 'shutdown' },
  'Windows tuşu': { type: 'keys', keys: 'win+r' },
  'makrodaki tuş': { type: 'macro', steps: [{ type: 'keys', keys: 'ctrl+a' }] },
  'iç içe makro': { type: 'macro', steps: [{ type: 'macro', steps: [{ type: 'cmd', command: 'del x' }] }] },
  'sırayla geçen': { type: 'cycle', steps: [{ type: 'wait' }, { type: 'open', target: 'x.exe' }] },
};

test('bilgisayarda bir şey yapan her eylem, durduğu her yerde söylenir ve izin verilmezse çalışmaz', () => {
  for (const [name, action] of Object.entries(RISKY)) {
    const places = {
      action: [{ action }, (b) => b.action],
      long: [{ longPress: action }, (b) => b.longPress],
      toggle: [{ toggle: { action } }, (b) => b.toggle.action],
    };
    for (const [slot, [button, at]] of Object.entries(places)) {
      const read = () => readPackage(design(button));
      assert.deepEqual(read().risks.map((r) => r.id), [`0:0:${slot}`], `${name} (${slot})`);
      assert.equal(at(gate(read(), []).pages[0].buttons[0]), undefined, `${name} (${slot}) izinsiz kaldı`);
      assert.equal(at(gate(read(), [`0:0:${slot}`]).pages[0].buttons[0]).type, action.type);
    }
  }
});

test('zararsız eylemler sorulmaz', () => {
  const r = readPackage(design({ action: { type: 'keys', keys: 'ctrl+c' } }, { action: { type: 'media', key: 'next' } }, { action: { type: 'page', page: 'Ana' } }));
  assert.deepEqual(r.risks, []);
});

test('bilgisayarı gösteren ya da kullandıran kutucuklar izinsiz gelmez, yığının içinde de', () => {
  for (const widget of ['cmd', 'trackpad', 'keyboard', 'clips', 'screen', 'listen', 'usage', 'news', 'radio']) {
    const alone = readPackage(design({ widget, opt: {} }));
    assert.deepEqual(alone.risks.map((r) => r.id), ['0:0:tile'], widget);
    assert.equal(gate(alone, []).pages[0].buttons[0], null, widget);

    const inStack = readPackage(design({ widget: 'stack', items: [{ widget: 'clock' }, { widget, opt: {} }] }));
    assert.deepEqual(inStack.risks.map((r) => r.id), ['0:0.1:tile'], widget);
    assert.deepEqual(gate(inStack, []).pages[0].buttons[0].items.map((x) => x.widget), ['clock'], widget);
  }
});

test('izin verilmeyen eklenti ve kutucuğu birlikte çıkar', () => {
  const addon = { deck: 'eklenti', id: 'zar', name: 'Zar', html: '<p>', hosts: ['ornek.com'] };
  const read = () => readPackage({ ...design({ widget: 'addon', opt: { addon: 'zar' } }), addons: [addon] });
  assert.match(read().risks[0].text, /ornek\.com/);
  const refused = gate(read(), []);
  assert.deepEqual([refused.addons, refused.pages[0].buttons], [[], [null]]);
  assert.equal(gate(read(), ['e:zar']).pages[0].buttons[0].widget, 'addon');
});

test('pakette olmayan resim, bu bilgisayardaki aynı adlı dosyayı göstermez', () => {
  const { pkg } = readPackage({ ...design({ icon: 'benim.png' }, { icon: 'paket.png' }, { icon: '🎮' }), images: { 'paket.png': PNG }, style: { wallpaper: 'duvar.jpg' } });
  assert.deepEqual(pkg.pages[0].buttons.map((b) => b.icon), ['', 'paket.png', '🎮']);
  assert.equal(pkg.style.wallpaper, '');
});

test('paylaşılan tasarım karşı tarafta aynı butonlarla açılır', () => {
  const buttons = [{ label: 'Kopyala', icon: '📋', color: '#112233', span: { w: 2, h: 1 }, action: { type: 'keys', keys: 'ctrl+c' } }, null, { widget: 'clock' }];
  const { pkg } = give(buttons, { icon: '🎲' });
  const back = readPackage(JSON.stringify(pkg)).pkg;
  assert.equal(back.name, 'Deneme');
  assert.deepEqual(JSON.parse(JSON.stringify(back.pages[0].buttons)), buttons);
});
