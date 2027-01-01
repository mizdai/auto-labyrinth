// 迷宮の主に挑む条件：平均レベルに加えて、全員がレベル13以上（転職の回数は足さない）
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { restoreMP } from '../src/character.js';

// 地下10階にいる、HPも呪文も満タンの6人
function gameAt(levels, settings = {}) {
  R.s = 1;
  const g = Game.newGame({}, 38);
  g.party.forEach((c, i) => { c.level = levels[i]; restoreMP(c); });
  Object.assign(g, { deepest: 10, floor: 10 });
  Object.assign(g.settings, settings);
  return g;
}

test('平均が足りていても、レベル13に届かない仲間がいれば挑まない', () => {
  assert.equal(gameAt([20, 20, 20, 20, 20, 13]).bossReady(), true);
  assert.equal(gameAt([20, 20, 20, 20, 20, 12]).bossReady(), false);
  assert.equal(gameAt([100, 3, 3, 3, 3, 3], { dest: '10' }).bossReady(), false, '開始の階に地下10階を指定しても同じ');
});

test('レベル13の判定に、転職の回数は足さない', () => {
  const g = gameAt([20, 20, 20, 20, 20, 12]);
  g.party[5].history = ['fighter', 'mage'];
  assert.equal(g.bossReady(), false);
});

test('全員がレベル13以上でも、平均が足りなければ挑まない', () => {
  assert.equal(gameAt([13, 13, 13, 13, 13, 13]).bossReady(), false);
});

test('作戦が「強気」でも、レベル13は下げない', () => {
  assert.equal(gameAt([16, 16, 16, 16, 16, 13], { policy: 'bold' }).bossReady(), true);
  assert.equal(gameAt([20, 20, 20, 20, 20, 12], { policy: 'bold' }).bossReady(), false);
});
