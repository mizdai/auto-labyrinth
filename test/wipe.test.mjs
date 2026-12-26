// 全滅：亡骸は城下町へ運ばれるが、深い階ほど見つからないことがある
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';

const TRIALS = 2000;

// floor 階で全滅を繰り返し、亡骸が見つからなかった割合を返す
function lossRate(floor) {
  R.s = 1;
  const g = Game.newGame({}, 38);
  let lost = 0;
  for (let i = 0; i < TRIALS; i++) {
    Object.assign(g, { floor, location: 'dungeon', gold: 100 });
    for (const c of g.party) { c.status = 'dead'; c.hp = 0; }
    const deaths = g.stats.deaths;
    for (const _ of g.wipe());
    const n = g.party.filter(c => c.status === 'lost').length;
    assert.equal(g.stats.deaths - deaths, n, '失われた人数の記録がずれている');
    assert.ok(g.party.every(c => c.status === 'dead' || c.status === 'lost'));
    assert.equal(g.gold, 75);
    assert.equal(g.location, 'town');
    lost += n;
  }
  return lost / (TRIALS * g.party.length);
}

test('全滅すると、1人につき階の深さ×0.5%の確率で亡骸が見つからない', () => {
  for (const floor of [1, 5, 10]) {
    const rate = lossRate(floor);
    assert.ok(Math.abs(rate - floor * 0.005) < 0.01, `地下${floor}階：${rate}`);
  }
});

test('亡骸が見つからなかった仲間は、寺院のあとパーティから外れる', () => {
  R.s = 1;
  const g = Game.newGame({}, 38);
  g.gold = 0;
  for (const c of g.party) c.status = 'dead';
  const gone = g.party[2];
  gone.status = 'lost';
  for (const _ of g.temple());
  assert.ok(!g.party.includes(gone) && !g.reserve.includes(gone));
});
