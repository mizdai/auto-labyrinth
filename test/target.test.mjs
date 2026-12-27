// お金が足りないときの目標の階：全滅するまでは地下5階まで足止めせず、全滅したあとは地下3階まで下げる
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { targetFloor, rebuilding, retraining } from '../src/ai.js';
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

test('目標の階を決める平均レベルは、転職1回につき2レベル高く見る', () => {
  const g = gameAt(14, 9, 1e6, 0);
  assert.equal(targetFloor(g), 9, '転職していなければ、平均14では地下10階（推奨15）に届かない');
  for (const c of g.party.slice(0, 2)) c.history = ['fighter'];
  assert.equal(targetFloor(g), 9, '2人の転職では、平均は14.7');
  g.party[2].history = ['fighter'];
  assert.equal(targetFloor(g), 10, '3人の転職で、平均が15に届く');
  g.party[1].history = [];
  g.party[2].history = ['fighter', 'priest'];
  assert.equal(targetFloor(g), 10, '2回転職した仲間は4レベル高く見る');
});

test('転職直後の仲間のレベルが低すぎれば、平均が足りていても浅い階で鍛え直す', () => {
  const g = gameAt(20, 9, 1e6, 0);
  Object.assign(g.party[0], { level: 1, history: ['fighter'] });
  assert.equal(targetFloor(g), 4, '最低レベルの判定では、転職1回のLv1を3と見る');
  assert.equal(retraining(g), true);
});

test('高レベルの1人と新人5人では、平均がつり上がっても、新人に無理な階へは下りない', () => {
  const g = gameAt(1, 9, 1e6, 1);
  g.party[0].level = 22;
  assert.equal(targetFloor(g), 1, 'Lv22は「いちばん低い仲間+6」のLv7と数え、平均は2');
  assert.equal(retraining(g), true);
  for (const c of g.party.slice(1)) c.level = 2;
  assert.equal(targetFloor(g), 2, '新人が育てば、下りる階も深くなる');
});
