// セーブの書き出しと読み込みの確認：別プロセスで読み込んで同じ続きになるか、壊れたデータ・新しい版を断るか
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { getNextId } from '../src/character.js';
import { exportSave, importSave, SaveFileError } from '../src/savefile.js';

const NEXT = 3000;
const idle = (g) => !g.battle && !g.chestView;
// 読み込んだ所から NEXT 手進めた結果（プレイ時間の記録は除く）
function resume(raw) {
  const g = Game.deserialize(raw), it = g.run();
  for (let i = 0; i < NEXT || !idle(g); i++) it.next();
  const { stats: { clearedAt, ...stats }, ...rest } = JSON.parse(g.serialize());
  return JSON.stringify({ ...rest, stats });
}
if (process.argv[2] === '--resume') {
  let text = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  process.stdout.write(resume(importSave(text).raw));
  process.exit(0);
}

const [from, count, ticks] = [process.argv[2] || 1, process.argv[3] || 4, process.argv[4] || 8000].map(Number);
const child = (text) => execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--resume'], { input: text, encoding: 'utf8', maxBuffer: 1 << 26 });
let last;
for (let s = from; s < from + count; s++) {
  R.s = s;
  const g = Game.newGame({}, s * 31 + 7), it = g.run();
  importSave(exportSave(g.serialize()));   // 始めた直後
  for (let i = 0; i < ticks || !idle(g); i++) { it.next(); if (i % 500 === 0 && idle(g)) importSave(exportSave(g.serialize())); }
  const raw = g.serialize(), text = exportSave(raw);
  const rng = R.s, id = getNextId();
  const got = importSave(text);
  assert.equal(R.s, rng, '検査で進行中の乱数が変わった');
  assert.equal(getNextId(), id, '検査で通し番号が変わった');
  assert.equal(got.raw, raw, '書き出しで中身が変わった');
  assert.equal(got.mapChanged, false);
  assert.equal(child(text), resume(raw), '続きが同じにならない');
  console.log(`seed ${s}: ${g.location === 'town' ? '城下町' : `地下${g.floor}階`} 最深部${g.deepest} ${text.length}字 → 別プロセスで${NEXT}手進めて一致`);
  last = raw;
}

// 断る・受け付ける
const text = exportSave(last), D = () => JSON.parse(last);
const edit = (f) => { const d = D(); f(d); return JSON.stringify(d); };
const wrap = (f) => { const w = JSON.parse(text); f(w); return JSON.stringify(w); };
const reject = {
  '空': ' ', 'ただの文章': 'こんにちは', '別の JSON': '{"a":1}', '配列': '[]', 'null': 'null',
  '途中で切れた': text.slice(0, text.length / 2), '末尾が欠けた': text.slice(0, -1),
  '中身が書き換わった': wrap(w => { w.save.gold++; }), '検査値がない': wrap(w => { delete w.check; }), '中身がない': wrap(w => { delete w.save; }),
  '新しい包み': wrap(w => { w.format = 99; }), '新しい保存形式': edit(d => { d.v = 2; }), '新しい迷宮': edit(d => { d.mapVersion = 999; }), '新しいテーマ': edit(d => { d.themeVersion.A = 99; }),
  '仲間が配列でない': edit(d => { d.party = {}; }), '仲間の職業': edit(d => { d.party[0].cls = 'constructor'; }), '仲間の能力値': edit(d => { delete d.party[0].stats.str; }),
  '知らない品': edit(d => { d.bag.push({ id: 'nothing' }); }), '座標': edit(d => { d.x = 20; }), '階': edit(d => { d.location = 'dungeon'; d.floor = 11; }),
  '地図の長さ': edit(d => { d.known[1] = '01'; }), '所持金': edit(d => { d.gold = null; }), '設定': edit(d => { d.settings.policy = 'x'; }),
  '名前にタグ': edit(d => { d.party[0].name = '<img src=x onerror=alert(1)>'; }), '記録にタグ': edit(d => { d.stats.trips = '<b>'; }), '経歴にタグ': edit(d => { d.party[0].bio[0].text = '<b>'; }),
};
for (const [name, t] of Object.entries(reject)) assert.throws(() => importSave(t), SaveFileError, `断るはず：${name}`);
console.log(`壊れたデータ・新しい版 ${Object.keys(reject).length}種類をすべて断った`);

assert.equal(importSave(last).raw, last);          // ブラウザに保存されている形のまま
assert.equal(importSave(`\uFEFF${text}\r\n`).raw, last);
const old = importSave(edit(d => {                 // 古い版：あとから増えた項目がない
  d.mapVersion = 1;
  for (const k of ['themeVersion', 'reserve', 'stock', 'teleTried', 'elevators', 'bossId', 'bossFixed', 'nextId', 'rng', 'lairsFled']) delete d[k];
  for (const c of d.party) for (const k of ['spells', 'bio', 'bonus', 'bossKills']) delete c[k];
}));
assert.equal(old.mapChanged, true);
resume(old.raw);
console.log('保存そのままの形と、古い版のセーブを読み込んで続きを進めた');
