// 鑑定のログ：誰が鑑定するかは見出しの1行だけに出し、あとは1品ずつ結果だけを出すこと
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { ITEMS, identifyFee } from '../src/items.js';
import { R } from '../src/rng.js';

// 司教を bishops 人にし、未鑑定の品を持たせて鑑定させる。rolls：司教の鑑定の成否（試す順）
function identifyLog({ bishops, items, rolls = [], gold = 1e6 }) {
  R.s = 1;
  const g = Game.newGame({}, 1);
  g.party.forEach((c, i) => { c.cls = i < bishops ? 'bishop' : 'fighter'; c.status = 'ok'; c.hp = c.maxHp; });
  g.bag = items.map(id => ({ id, identified: false, from: 1 }));
  g.gold = gold;
  g.visited.clear();
  const lines = [];
  g.onLog = (t) => lines.push(t);
  const chance = R.chance, queue = [...rolls];
  R.chance = () => queue.shift();
  try { for (const _ of g.identify()); } finally { R.chance = chance; }
  assert.equal(queue.length, 0, '司教が試した回数');
  return { lines, names: g.party.map(c => c.name), shop: `${g.towns.shop}を訪れた。` };
}
const [A, B] = ['potion', 'antidote'].map(id => ITEMS[id]);   // 消耗品は売らないので、売却の行が混ざらない
const found = (it) => `${it.unknown}は、${it.name}だった。`;
const failed = (it) => `${it.unknown}は、わからなかった…`;
const paid = (it) => `${found(it)}（${identifyFee(it)}G）`;

test('司教が失敗した品は、店主が鑑定する', () => {
  const { lines, names, shop } = identifyLog({ bishops: 1, items: [A.id, B.id], rolls: [true, false] });
  assert.deepEqual(lines, [`${names[0]}は鑑定を始めた。`, found(A), failed(B), shop, '店主に鑑定を依頼した。', paid(B)]);
});

test('司教が2人いれば、残った品だけを次の司教が鑑定し、残らなければ次の司教も店主も出ない', () => {
  const two = identifyLog({ bishops: 2, items: [A.id, B.id], rolls: [true, false, true] });
  assert.deepEqual(two.lines, [`${two.names[0]}は鑑定を始めた。`, found(A), failed(B), `${two.names[1]}は鑑定を始めた。`, found(B)]);
  const one = identifyLog({ bishops: 2, items: [A.id], rolls: [true] });
  assert.deepEqual(one.lines, [`${one.names[0]}は鑑定を始めた。`, found(A)]);
});

test('司教がいなければ、店主への依頼から始まる', () => {
  const { lines, shop } = identifyLog({ bishops: 0, items: [A.id, B.id] });
  assert.deepEqual(lines, [shop, '店主に鑑定を依頼した。', paid(A), paid(B), `鑑定料は2個で合計${identifyFee(A) + identifyFee(B)}Gだった。`]);
});

test('お金が足りず1個も頼めなければ、依頼の行は出ない', () => {
  const { lines, shop } = identifyLog({ bishops: 0, items: [A.id], gold: 0 });
  assert.deepEqual(lines, [shop, '所持金が少ないので、1個は鑑定をあきらめた。']);
});

test('未鑑定の品がなければ、何も出ない', () => {
  assert.deepEqual(identifyLog({ bishops: 1, items: [] }).lines, []);
});

test('売った品は、同じ品をまとめて高い順に1行ずつ出し、最後に合計を出す', () => {
  // 呪いの品は必ず不要で、1Gで売れる
  const [c1, c2] = Object.values(ITEMS).filter(it => it.cursed);
  const { lines } = identifyLog({ bishops: 0, items: [c1.id, c2.id, c1.id] });
  assert.deepEqual(lines.slice(-5), [`鑑定料は3個で合計${identifyFee(c1) * 2 + identifyFee(c2)}Gだった。`,
    '不要な品を売った。', `${c1.name}×2（2G）`, `${c2.name}（1G）`, '売値は3個で合計3Gだった。']);
});

test('売った品が1個なら、合計は出ない', () => {
  const junk = Object.values(ITEMS).find(it => it.cursed);
  const { lines } = identifyLog({ bishops: 1, items: [junk.id], rolls: [true] });
  assert.deepEqual(lines.slice(-2), ['不要な品を売った。', `${junk.name}（1G）`]);
});

test('売った品は高い順に並び、金額は同じ品の合計になる', () => {
  const g = Game.newGame({}, 1), lines = [];
  g.onLog = (t) => lines.push(t);
  const [lo, hi] = Object.values(ITEMS).filter(it => it.floor > 0 && !it.cursed && it.price > 1).sort((a, b) => a.price - b.price).filter((_, i, a) => i === 0 || i === a.length - 1);
  g.bag = [lo, hi, lo].map(it => ({ id: it.id, identified: true }));
  const before = g.gold, half = (it) => Math.floor(it.price / 2);
  for (const _ of g.logSales('不要な品を売った。', [...g.bag].map(e => g.sell(e))));
  const total = half(lo) * 2 + half(hi);
  assert.deepEqual(lines, ['不要な品を売った。', `${hi.name}（${half(hi)}G）`, `${lo.name}×2（${half(lo) * 2}G）`, `売値は3個で合計${total}Gだった。`]);
  assert.equal(g.gold - before, total);
  assert.equal(g.bag.length, 0);
});
