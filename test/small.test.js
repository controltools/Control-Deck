'use strict';
// The small parts that work by themselves: the notes file, lyrics, prayer times.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Store } = require('../lib/store');
const { Lyrics, parseLrc, cleanSong } = require('../lib/lyrics');
const { dayTimes } = require('../lib/prayer');
const { tempDir } = require('./helpers');

// ---------- kutucuklar.json ----------

test('not kapanışta kaydedilir ve yeniden açılınca yerindedir', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'kutucuklar.json');
  const store = new Store(file);
  store.set('note:a', 'süt al');
  store.stop();
  assert.equal(new Store(file).get('note:a'), 'süt al');
  assert.equal(new Store(file).get('note:b', 'boş'), 'boş');
  assert.deepEqual(fs.readdirSync(dir), ['kutucuklar.json']);
});

test('bozuk not dosyası uygulamanın açılmasını engellemez', (t) => {
  const file = path.join(tempDir(t), 'kutucuklar.json');
  fs.writeFileSync(file, '{ yarım');
  assert.equal(new Store(file).get('x', 1), 1);
});

// ---------- lyrics ----------

test('sözler zamanına göre sıralanır, bir satır birkaç kez geçebilir', () => {
  assert.deepEqual(parseLrc('[ar:Biri]\n[00:20.50] iki\r\n[00:10.00][01:05.25] bir'), [{ t: 10, x: 'bir' }, { t: 20.5, x: 'iki' }, { t: 65.25, x: 'bir' }]);
  assert.deepEqual(parseLrc(null), []);
});

test('YouTube başlığından sanatçı ve şarkı adı çıkar', () => {
  assert.deepEqual(cleanSong('BirisiVEVO', 'Sanatçı - Şarkı (Official Video)'), { artist: 'Sanatçı', title: 'Şarkı' });
  assert.deepEqual(cleanSong('Sanatçı - Topic', 'Şarkı feat. Öteki'), { artist: 'Sanatçı', title: 'Şarkı' });
  assert.deepEqual(cleanSong('Sanatçı', 'Şarkı (Bölüm 2)'), { artist: 'Sanatçı', title: 'Şarkı (Bölüm 2)' });
});

const song = { artist: 'Sanatçı', title: 'Şarkı', album: '', dur: 200 };
const LRC = '[00:01.00] a\n[00:02.00] b';

test('aynı uzunluktaki kayıt seçilir ve aynı şarkı bir daha sorulmaz', async () => {
  let asked = 0;
  const lyrics = new Lyrics(async (url) => {
    asked++;
    if (url.includes('/get?')) return new Response('', { status: 404 });
    return Response.json([{ duration: 260, syncedLyrics: '[00:01.00] konser\n[00:02.00] konser' }, { duration: 201, syncedLyrics: LRC }]);
  });
  assert.deepEqual(await lyrics.get(song), { lines: [{ t: 1, x: 'a' }, { t: 2, x: 'b' }] });
  await lyrics.get(song);
  assert.equal(asked, 2);
});

test('sözü olmayan şarkı ile ulaşılamayan site ayrılır', async () => {
  const empty = new Lyrics(async (url) => (url.includes('/get?') ? new Response('', { status: 404 }) : Response.json([])));
  assert.deepEqual(await empty.get(song), { none: true });
  await assert.rejects(new Lyrics(async () => new Response('', { status: 500 })).get(song), /500/);
});

// ---------- prayer times ----------

test('vakitler sıralıdır ve ekvatorda ekinoksta gündüz 12 saat 7 dakikadır', () => {
  const times = dayTimes(2026, 3, 20, 0, 0);
  assert.deepEqual(times.map((x) => x.key), ['imsak', 'gunes', 'ogle', 'ikindi', 'aksam', 'yatsi']);
  for (let i = 1; i < times.length; i++) assert.ok(times[i].at > times[i - 1].at);
  const at = Object.fromEntries(times.map((x) => [x.key, x.at]));
  const day = (at.aksam - at.gunes) / 60000 - 14; // 7 + 7 safety minutes at both ends
  assert.ok(Math.abs(day - 727) <= 1, `${day} dakika`);
});

test('güneşin batmadığı yerde olmayan vakitler listede yer almaz', () => {
  const keys = dayTimes(2026, 6, 21, 70, 25).map((x) => x.key);
  assert.ok(keys.includes('ogle'));
  assert.ok(!keys.includes('gunes') && !keys.includes('aksam'));
});
