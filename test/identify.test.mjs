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
const failed = (it) => `${it.unknown}は、鑑定に失敗した…`;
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

test('鑑定料の合計と、不要な品の売却は、1行ずつ出る', () => {
  const junk = Object.values(ITEMS).find(it => it.cursed);   // 呪いの品は必ず不要で、1Gで売れる
  const { lines } = identifyLog({ bishops: 0, items: [junk.id, junk.id] });
  assert.deepEqual(lines.slice(-2), [`鑑定料は2個で合計${identifyFee(junk) * 2}Gだった。`, '不要な品を2個売り、2Gを得た。']);
});
