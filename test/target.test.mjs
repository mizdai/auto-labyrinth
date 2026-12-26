// お金が足りないときの目標の階：全滅するまでは地下5階まで足止めせず、全滅したあとは地下3階まで下げる
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { targetFloor, rebuilding } from '../src/ai.js';
import { R } from '../src/rng.js';

// 平均レベル level の6人で、deepest 階まで来た冒険
function gameAt(level, deepest, gold, wipes) {
  R.s = 1;
  const g = Game.newGame({}, 38);
  for (const c of g.party) c.level = level;
  Object.assign(g, { deepest, gold });
  g.stats.wipes = wipes;
  return g;
}

test('まだ全滅していなければ、お金がなくても地下5階までは進む', () => {
  assert.equal(targetFloor(gameAt(7, 3, 0, 0)), 4);
  assert.equal(rebuilding(gameAt(7, 3, 0, 0)), false);
  assert.equal(targetFloor(gameAt(8, 4, 0, 0)), 5);
  assert.equal(targetFloor(gameAt(9, 5, 0, 0)), 5, '地下6階からは足止めする');
  assert.equal(targetFloor(gameAt(12, 7, 0, 0)), 6, '深い階では、これまでどおり2階浅くする');
});

test('全滅したあとは、お金がなければ地下3階まで下げて立て直す', () => {
  assert.equal(targetFloor(gameAt(7, 3, 0, 1)), 3);
  assert.equal(rebuilding(gameAt(7, 3, 0, 1)), true);
  assert.equal(targetFloor(gameAt(8, 4, 0, 1)), 3);
  assert.equal(targetFloor(gameAt(8, 4, 1e6, 1)), 5, 'お金があれば下げない');
});
