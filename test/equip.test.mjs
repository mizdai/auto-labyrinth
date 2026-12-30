// 装備の選び方：点数の順番と、町での着け替え
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { itemScore } from '../src/character.js';
import { ITEMS } from '../src/items.js';
import { R } from '../src/rng.js';

const newGame = () => { R.s = 1; return Game.newGame({}, 1); };

test('装身具の点数は、月光の指輪・聖遺物の首飾り・若葉の指輪・翡翠の指輪の順に高い', () => {
  const c = newGame().party[0], s = ['moonring', 'amulet', 'ringheal', 'ringguard'].map(id => itemScore(c, ITEMS[id]));
  assert.deepEqual(s, [10, 9, 8, 3]);
});

// 首飾りのほうが点数が低くなる前の保存データには、首飾りを着けたまま、袋に月光の指輪を残している仲間がいる
test('首飾りを着けた仲間は、袋の月光の指輪に町で着け替える', () => {
  const g0 = newGame();
  for (const c of g0.party) c.equip.acc = { id: 'amulet', identified: true };
  g0.bag = [{ id: 'moonring', identified: true }];
  g0.gold = 0;
  const g = Game.deserialize(g0.serialize());
  const lines = []; g.onLog = (t) => lines.push(t);
  for (const _ of g.shop());
  assert.deepEqual(g.party.map(c => c.equip.acc.id), ['moonring', ...Array(g.party.length - 1).fill('amulet')]);
  assert.ok(lines.includes(`${g.party[0].name}は月光の指輪を装備した。`));
  assert.deepEqual(g.bag.filter(e => ['moonring', 'amulet'].includes(e.id)), []);   // 外した首飾りは売る
});
