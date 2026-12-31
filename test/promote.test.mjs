// 盗賊の苦無：鑑定のあと、装備を整える前に、盗賊が装備して忍者になる
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../src/game.js';
import { ITEMS } from '../src/items.js';
import { restarts, expFor, drainLevel, tryLevelUp } from '../src/character.js';
import { strengthLevel, partyLevel } from '../src/ai.js';
import { R } from '../src/rng.js';

const KNIFE = 'thiefkunai';
function setup({ goal, identified = true, cls = 'thief' } = {}) {
  R.s = 1;
  const g = Game.newGame({}, 1), c = g.party[0];
  for (const p of g.party) if (p.cls === 'thief' || p.cls === 'ninja') p.cls = 'fighter';
  Object.assign(c, { cls, align: 'N', level: 29, exp: expFor('thief', 29), goal });
  c.equip.weapon = { id: 'shadowknife', identified: true };
  g.gold = 200_000;
  g.bag = [{ id: KNIFE, identified }];
  const lines = []; g.onLog = (t) => lines.push(t);
  return { g, c, lines };
}
const run = (it) => { for (const _ of it); };

test('中立で能力値が足りない盗賊も、経験値も能力値もそのままで忍者になり、レベルは経験値に合わせて下がり、苦無は砕ける', () => {
  const { g, c, lines } = setup();
  const before = structuredClone({ exp: c.exp, stats: c.stats, maxhp: c.maxhp, age: c.age, align: c.align });
  const strength = strengthLevel(g) - partyLevel(g);
  run(g.promote());
  assert.equal(c.cls, 'ninja');
  assert.deepEqual({ exp: c.exp, stats: c.stats, maxhp: c.maxhp, age: c.age, align: c.align }, before);
  assert.equal(c.level, 22);
  assert.ok(expFor('ninja', 22) <= c.exp && c.exp < expFor('ninja', 23));
  assert.deepEqual(c.history, ['thief']);
  assert.equal(restarts(c), 0);
  assert.equal(strengthLevel(g) - partyLevel(g), strength);   // 経験値を保った転職は、強さの見積もりに上乗せしない
  assert.equal(g.bag.length, 0);
  assert.deepEqual(lines, [`${c.name}は盗賊の苦無を装備した。`, '盗賊の苦無に秘められた力が解き放たれた！', `${c.name}は忍者になった！`, 'レベル 29→22', '盗賊の苦無は砕け散った。']);
  assert.equal(Game.deserialize(g.serialize()).party[0].kept, 1);
});

test('忍者が装備できない品は、外して袋に入れ、1品ずつ知らせる', () => {
  const { g, c, lines } = setup();
  const two = [ITEMS.plate, ITEMS.helm2];
  c.equip.armor = { id: 'plate', identified: true };
  c.equip.helm = { id: 'helm2', identified: true };
  run(g.promote());
  assert.deepEqual(lines.filter(t => t.includes('装備できなくなった')).sort(), two.map(it => `${it.name}は装備できなくなったので、外した。`).sort());
  assert.deepEqual(g.bag.map(e => e.id).sort(), two.map(it => it.id).sort());
});

test('経験値が忍者の今のレベルに足りていれば、レベルは変わらず、レベルの行も出ない', () => {
  const { g, c, lines } = setup();
  c.exp = expFor('ninja', 29);
  run(g.promote());
  assert.equal(c.level, 29);
  assert.ok(!lines.some(t => t.startsWith('レベル')));
});

test('苦無で忍者になった仲間も、レベルを吸われたら、次のレベルアップで元に戻る', () => {
  const { g, c } = setup();
  run(g.promote());
  drainLevel(c, 1);
  assert.equal(c.level, 21);
  c.exp += 1; tryLevelUp(c);
  assert.equal(c.level, 22);
});

test('町では、鑑定→忍者になる→武器を外して装備を整える、の順に進む', () => {
  const { g, c, lines } = setup({ identified: false });
  run(g.town());
  const at = (re) => lines.findIndex(t => re.test(t));
  const order = [at(/短い刃物は、盗賊の苦無だった/), at(/は忍者になった！/), at(/影縫いの短刀を外し、素手で/), at(/^迷宮へ向かう/)];
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), String(order));
  assert.equal(c.cls, 'ninja');
});

test('「転職しない」盗賊には使わず、売らずに残す。使い手がいなくても1本は残し、余りは売る', () => {
  const a = setup({ goal: 'none' });
  run(a.g.promote()); run(a.g.shop());
  assert.equal(a.c.cls, 'thief');
  assert.ok(a.g.bag.some(e => e.id === KNIFE));
  assert.equal(a.c.equip.weapon.id, 'shadowknife');
  const b = setup({ cls: 'fighter' });
  b.g.bag.push({ id: KNIFE, identified: true });
  run(b.g.promote()); run(b.g.shop());
  assert.equal(b.g.bag.filter(e => e.id === KNIFE).length, 1);
});

test('外れた装備の行は、画面で重要なメッセージとして扱われる', () => {
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const important = new RegExp(/const IMPORTANT = \/(.+)\/;/.exec(src)[1]);
  assert.match('不落の盾は装備できなくなったので、外した。', important);
});
