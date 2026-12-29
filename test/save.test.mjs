// 保存と再開：遊んでいる人の進み具合が、更新で失われないこと
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game, SAVE_KEY } from '../src/game.js';
import { R } from '../src/rng.js';
import { maxSlots } from '../src/character.js';
import { checkGame } from './lib/check.mjs';

const fixture = () => readFileSync(new URL('./fixtures/save-20261226.json', import.meta.url), 'utf8');
const advance = (g, n) => { const it = g.run(); for (let i = 0; i < n; i++) { it.next(); checkGame(g); } };

test('保存して読み込むと、同じ内容に戻る', () => {
  R.s = 3;
  const g = Game.newGame({}, 3 * 31 + 7), it = g.run();
  const places = new Set();
  let n = 0;
  for (let t = 1; t <= 12_000; t++) {
    it.next();
    if (t % 97 || g.battle || g.chestView) continue;
    const json = g.serialize();
    assert.equal(Game.deserialize(json).serialize(), json, `${t}手目の保存が元に戻らない`);
    places.add(g.location); n++;
  }
  assert.ok(n > 30 && places.size === 2, `城下町と迷宮の両方で試せていない（${n}回・${[...places]}）`);
});

// 迷宮の作りを変えたとき（MAP_VERSION・THEME_VERSION）は、城下町から再開してよい。仲間・お金・記録は残ること
test('これまでの版で保存した冒険を、読み込んで続けられる', () => {
  const d = JSON.parse(fixture()), g = Game.deserialize(fixture());
  assert.deepEqual(g.party.map(c => [c.name, c.cls, c.level, c.exp, c.equip]), d.party.map(c => [c.name, c.cls, c.level, c.exp, c.equip]));
  assert.deepEqual(g.reserve.map(c => c.name), d.reserve.map(c => c.name));
  assert.deepEqual([g.gold, g.bag, g.deepest, g.seed], [d.gold, d.bag, d.deepest, d.seed]);
  assert.equal(g.stats.battles, d.stats.battles);
  advance(g, 5000);
  assert.ok(g.stats.battles > d.stats.battles, '再開してから、戦闘が一度も起きていない');
});

test('迷宮の作りが変わる前の保存は、地図だけ消して城下町から再開する', () => {
  const d = { ...JSON.parse(fixture()), mapVersion: 1 };
  assert.equal(d.location, 'dungeon');
  const g = Game.deserialize(JSON.stringify(d));
  assert.deepEqual([g.location, g.floor, g.known, g.elevators, g.shortcuts], ['town', 0, {}, [], []]);
  assert.deepEqual([g.gold, g.deepest, g.party.length], [d.gold, d.deepest, d.party.length]);
  advance(g, 3000);
});

test('あとから増えた項目がない古い保存も読み込める', () => {
  const d = JSON.parse(fixture());
  for (const k of ['reserve', 'stock', 'lairsCleared', 'lairsFled', 'themeVersion', 'shortcuts', 'elevators', 'teleTried', 'bossSensed', 'bossId', 'bossFixed', 'lastBossName',
    'dungeonWard', 'dungeonAC', 'dungeonFloat', 'victoryPending', 'markPending', 'tripTarget', 'cycleFloor', 'mode', 'settings', 'logs', 'nextId', 'rng']) delete d[k];
  R.s = 1;
  advance(Game.deserialize(JSON.stringify(d)), 3000);
});

// この名前を変えると、遊んでいる全員の冒険が最初からになる
test('保存先の名前は変わっていない', () => assert.equal(SAVE_KEY, 'autoLabyrinth.save.v1'));

test('〈守護の祝福〉と〈魔力の盾〉の系統を入れ替える前の保存は、覚えた呪文も1度だけ入れ替える', () => {
  const old = JSON.parse(fixture());
  const swap = (ids) => ids.map(id => ({ kasumi: 'katame', katame: 'kasumi' })[id] || id);
  const slots = (c) => JSON.stringify(maxSlots(c));
  const g = Game.deserialize(fixture());
  const cs = [...old.party, ...old.reserve];
  assert.ok(cs.some(c => c.spells?.includes('kasumi')), '確かめる呪文を覚えた仲間がいる');
  [...g.party, ...g.reserve].forEach((c, i) => { if (cs[i].spells) assert.deepEqual(c.spells, swap(cs[i].spells)); });
  const again = Game.deserialize(g.serialize());
  assert.deepEqual([...again.party, ...again.reserve].map(c => c.spells), [...g.party, ...g.reserve].map(c => c.spells));
  assert.deepEqual([...again.party].map(slots), [...g.party].map(slots));
});
