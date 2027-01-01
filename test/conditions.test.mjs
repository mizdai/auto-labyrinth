// 状態の表示：ステータス画面は全部、パーティ欄はいちばん重いものを1つ
import test from 'node:test';
import assert from 'node:assert/strict';
import { conditionsOf, rowOf } from '../src/character.js';
import { Game } from '../src/game.js';

test('状態異常は重い順に全部出し、倒れているときはそれだけを出す', () => {
  const c = Game.newGame({}, 1).party[0];
  const show = (o) => { const x = { ...c, status: 'ok', poison: false, _afraid: 0, _silenced: false, ...o }; return [conditionsOf(x).join('・'), rowOf(x).st]; };
  assert.deepEqual(show({}), ['', '']);
  assert.deepEqual(show({ poison: true }), ['毒', '毒']);
  assert.deepEqual(show({ status: 'paralyzed', poison: true }), ['麻痺・毒', '麻痺']);
  assert.deepEqual(show({ _afraid: 1, _silenced: true, poison: true }), ['恐怖・沈黙・毒', '恐怖']);
  assert.deepEqual(show({ status: 'dead', _afraid: 1, poison: true }), ['死亡', '死亡']);
});
