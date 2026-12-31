// 盗賊の苦無：鑑定のあと、装備を整える前に、盗賊が装備して忍者になる
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { ITEMS } from '../src/items.js';
import { restarts } from '../src/character.js';
import { strengthLevel, partyLevel } from '../src/ai.js';
import { R } from '../src/rng.js';

const KNIFE = 'thiefkunai';
function setup({ goal, identified = true, cls = 'thief' } = {}) {
  R.s = 1;
  const g = Game.newGame({}, 1), c = g.party[0];
  for (const p of g.party) if (p.cls === 'thief' || p.cls === 'ninja') p.cls = 'fighter';
  Object.assign(c, { cls, align: 'N', level: 29, exp: 5_000_000, goal });
  c.equip.weapon = { id: 'shadowknife', identified: true };
  g.gold = 200_000;
  g.bag = [{ id: KNIFE, identified }];
  const lines = []; g.onLog = (t) => lines.push(t);
  return { g, c, lines };
}
const run = (it) => { for (const _ of it); };

test('中立で能力値が足りない盗賊も、レベルも能力値もそのままで忍者になり、苦無は砕ける', () => {
  const { g, c, lines } = setup();
  const before = structuredClone({ level: c.level, exp: c.exp, stats: c.stats, maxhp: c.maxhp, age: c.age, align: c.align });
  const strength = strengthLevel(g) - partyLevel(g);
  run(g.promote());
  assert.equal(c.cls, 'ninja');
  assert.deepEqual({ level: c.level, exp: c.exp, stats: c.stats, maxhp: c.maxhp, age: c.age, align: c.align }, before);
  assert.deepEqual(c.history, ['thief']);
  assert.equal(restarts(c), 0);
  assert.equal(strengthLevel(g) - partyLevel(g), strength);   // レベルを保った転職は、強さの見積もりに上乗せしない
  assert.equal(g.bag.length, 0);
  assert.deepEqual(lines, [`${c.name}は盗賊の苦無を装備した。`, '盗賊の苦無に秘められた力が解き放たれた！', `${c.name}は忍者になった！`, '盗賊の苦無は砕け散った。']);
  assert.equal(Game.deserialize(g.serialize()).party[0].kept, 1);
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
