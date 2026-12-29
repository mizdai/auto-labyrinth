// セーブの書き出しと読み込みの確認：別プロセスで読み込んで同じ続きになるか、壊れたデータ・新しい版を断るか
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { getNextId } from '../src/character.js';
import { exportSave, importSave, SaveFileError } from '../src/savefile.js';

const NEXT = 3000;
const idle = (g) => !g.battle && !g.chestView;
// 読み込んだ所から NEXT 手進めた結果（プレイ時間の記録とログは除く）
function resume(raw) {
  const g = Game.deserialize(raw), it = g.run();
  for (let i = 0; i < NEXT || !idle(g); i++) it.next();
  const { stats: { clearedAt, ...stats }, logs, ...rest } = JSON.parse(g.serialize());
  return JSON.stringify({ ...rest, stats });
}
if (process.argv[2] === '--resume') {
  let text = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  process.stdout.write(resume((await importSave(text)).raw));
  process.exit(0);
}

const child = (text) => execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--resume'], { input: text, encoding: 'utf8', maxBuffer: 1 << 26 });
const noLogs = (raw) => JSON.stringify({ ...JSON.parse(raw), logs: [] });
let last;
for (const s of [1, 2]) test(`書き出した冒険は、別の環境で読み込んでも同じ続きになる（シード${s}）`, async () => {
  R.s = s;
  const g = Game.newGame({}, s * 31 + 7), it = g.run();
  await importSave(await exportSave(g.serialize()));   // 始めた直後
  for (let i = 0; i < 8000 || !idle(g); i++) { it.next(); if (i % 500 === 0 && idle(g)) await importSave(await exportSave(g.serialize())); }
  const raw = g.serialize(), text = await exportSave(raw);
  const rng = R.s, id = getNextId();
  const got = await importSave(text);
  assert.equal(R.s, rng, '検査で進行中の乱数が変わった');
  assert.equal(getNextId(), id, '検査で通し番号が変わった');
  assert.equal(noLogs(got.raw), noLogs(raw), '書き出しで中身が変わった');
  assert.ok(text.length < 8000, `長すぎる ${text.length}字`);
  assert.equal(got.mapChanged, false);
  assert.equal(child(text), resume(raw), '続きが同じにならない');
  last = raw;
});

const D = () => JSON.parse(last);
const edit = (f) => { const d = D(); f(d); return JSON.stringify(d); };
// 圧縮していない包み（圧縮できない古いブラウザが書き出す形）
let plain;
const setPlain = async () => { const C = globalThis.CompressionStream; delete globalThis.CompressionStream; try { plain = await exportSave(last); } finally { globalThis.CompressionStream = C; } };
const wrap = (f) => { const w = JSON.parse(plain); f(w); return JSON.stringify(w); };
test('壊れたデータや新しい版のデータは断る', async () => {
  await setPlain();
  const text = await exportSave(last), i = text.length >> 1;
  const reject = {
    '空': ' ', 'ただの文章': 'こんにちは', '別の JSON': '{"a":1}', '配列': '[]', 'null': 'null',
    '1文字違う': text.slice(0, i) + (text[i] === 'A' ? 'B' : 'A') + text.slice(i + 1), '新しい書き出し方': text.replace('AL1:', 'AL2:'), '圧縮なしで切れた': plain.slice(0, -100),
    '途中で切れた': text.slice(0, text.length / 2), '末尾が欠けた': text.slice(0, -4),
    '中身が書き換わった': wrap(w => { w.save.gold++; }), '検査値がない': wrap(w => { delete w.check; }), '中身がない': wrap(w => { delete w.save; }),
    '新しい包み': wrap(w => { w.format = 99; }), '新しい保存形式': edit(d => { d.v = 2; }), '新しい迷宮': edit(d => { d.mapVersion = 999; }), '新しいテーマ': edit(d => { d.themeVersion.A = 99; }),
    '仲間が配列でない': edit(d => { d.party = {}; }), '仲間の職業': edit(d => { d.party[0].cls = 'constructor'; }), '仲間の能力値': edit(d => { delete d.party[0].stats.str; }),
    '知らない品': edit(d => { d.bag.push({ id: 'nothing' }); }), '座標': edit(d => { d.x = 20; }), '階': edit(d => { d.location = 'dungeon'; d.floor = 11; }),
    '地図の長さ': edit(d => { d.known[1] = '01'; }), '所持金': edit(d => { d.gold = null; }), '設定': edit(d => { d.settings.policy = 'x'; }),
    '名前にタグ': edit(d => { d.party[0].name = '<img src=x onerror=alert(1)>'; }), '記録にタグ': edit(d => { d.stats.trips = '<b>'; }), '経歴にタグ': edit(d => { d.party[0].bio[0].text = '<b>'; }),
  };
  // 最後の1文字は、base64 の詰め物（=）のことがある。それだけが欠けても中身はそろっているので、断るか、同じ中身を返すかのどちらか
  await importSave(text.slice(0, -1)).then(r => assert.equal(noLogs(r.raw), noLogs(last)), e => assert.ok(e instanceof SaveFileError));
  for (const [name, t] of Object.entries(reject)) await assert.rejects(importSave(t), SaveFileError, `断るはず：${name}`);
});
test('ブラウザに保存されている形や、古い版のセーブも読み込める', async () => {
  await setPlain();
  assert.equal((await importSave(last)).raw, last);          // ブラウザに保存されている形のまま
  for (const t of [plain, `\uFEFF${plain}\r\n`]) assert.equal(noLogs((await importSave(t)).raw), noLogs(last));
  const text = await exportSave(last);   // 途中で折り返されても読める
  assert.equal(noLogs((await importSave(` ${text.replace(/.{76}/g, '$&\r\n')}\n`)).raw), noLogs(last));
  const old = await importSave(edit(d => {                 // 古い版：あとから増えた項目がない
    d.mapVersion = 1;
    for (const k of ['themeVersion', 'reserve', 'stock', 'teleTried', 'elevators', 'bossId', 'bossFixed', 'nextId', 'rng', 'lairsFled']) delete d[k];
    for (const c of d.party) for (const k of ['spells', 'bio', 'bonus', 'bossKills']) delete c[k];
  }));
  assert.equal(old.mapChanged, true);
  resume(old.raw);
});

test('なくした呪文を覚えている書き出しも読み込める', async () => {
  const d = JSON.parse(Game.newGame({}, 1).serialize());
  d.party[0].spells = ['shizuka'];
  const r = await importSave(await exportSave(JSON.stringify(d)));
  assert.ok(Game.deserialize(r.raw).party[0].spells.includes('nirami'));
});
