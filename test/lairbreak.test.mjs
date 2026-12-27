// 玄室を倒し尽くしたあと、魔物を復活させるために上の階へ往復するときの動き
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { getFloor, W } from '../src/dungeon.js';
import { targetFloor } from '../src/ai.js';

const HOME = 8;
// 地下8階の玄室を倒し尽くし、at の場所に立っているところ。戻って次の1歩を踏み出すまでの、階の移動を記録する
function trip(at, { hideDown = false } = {}) {
  R.s = 5;
  const g = Game.newGame({}, 162);
  for (const c of g.party) { c.level = 12; c.hp = c.maxhp = 3000; }
  g.gold = 500000; g.deepest = HOME; g.location = 'dungeon'; g.floor = HOME;
  g.elevators = [1, 2, 3, 4, 5, 6, 7, 8]; g.shortcuts = [7, 8];
  g.encounterRate = () => 0;
  for (const f of [HOME - 1, HOME]) g.knownMap(f).fill(1);
  const F = getFloor(g.seed, HOME), up = getFloor(g.seed, HOME - 1);
  if (hideDown) g.knownMap(HOME - 1)[up.down.y * W + up.down.x] = 0;
  g.x = F[at].x; g.y = F[at].y;
  g.lairsCleared = F.lairs.map(l => l.id);
  assert.equal(targetFloor(g), HOME);
  const moves = [];
  g.onLog = () => {};
  const it = g.run();
  for (let i = 0, floor = g.floor; i < 200 && !(moves.length >= 2 && g.stats.steps > moves[1].steps); i++) {
    it.next();
    if (g.floor !== floor) { floor = g.floor; moves.push({ floor, x: g.x, y: g.y, steps: g.stats.steps }); }
  }
  return { g, F, up, moves };
}

for (const hideDown of [false, true]) {
  test(`転移装置で上がったら、歩かずに転移装置で戻り、往復は1回で終わる（上の階の下り階段が${hideDown ? '未発見' : '発見済み'}）`, () => {
    const { g, F, up, moves } = trip('elevator', { hideDown });
    assert.deepEqual(moves.map(m => m.floor), [HOME - 1, HOME]);
    assert.deepEqual([moves[0].x, moves[0].y], [up.elevator.x, up.elevator.y]);
    assert.deepEqual([moves[1].x, moves[1].y], [F.elevator.x, F.elevator.y]);
    assert.equal(moves[1].steps, moves[0].steps);
    assert.equal(g.lairBreak, null);
  });
}

test('上り階段の方が近ければ、階段で上がって階段で戻る', () => {
  const { F, up, moves } = trip('up');
  assert.deepEqual(moves.map(m => m.floor), [HOME - 1, HOME]);
  assert.deepEqual([moves[0].x, moves[0].y], [up.down.x, up.down.y]);
  assert.deepEqual([moves[1].x, moves[1].y], [F.up.x, F.up.y]);
});
