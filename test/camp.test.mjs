// 野営の手当て：呪文が残っている限り、途中で打ち切らずに続ける
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { campPlan } from '../src/ai.js';

test('野営では、呪文が残っていれば11回以上でも手当てを続ける', () => {
  R.s = 1;
  const g = Game.newGame({}, 38);
  const healer = g.party.find(c => c.cls === 'priest');
  assert.ok(healer, '僧侶がいる編成で確かめる');
  healer.level = 13;
  healer.mp.priest[0] = 30;
  for (const c of g.party) { c.maxhp = 100; c.hp = 40; }
  const before = healer.mp.priest[0];
  for (const _ of g.camp(1.0));
  assert.ok(before - healer.mp.priest[0] > 10, `唱えた回数 ${before - healer.mp.priest[0]}`);
  assert.equal(campPlan(g, 1.0), null, '野営のあとに、まだ唱えられる手当てが残っている');
});
