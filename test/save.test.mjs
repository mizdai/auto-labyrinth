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
  const swap = (ids) => [...new Set(ids.map(id => ({ kasumi: 'katame', katame: 'kasumi', gedoku: 'harai', harai: 'gedoku', shizuka: 'nirami', utatane: 'nemuri' })[id] || id))];   // 〈静寂の霧〉〈眠りの囁き〉は、なくしたので置き換わる
  const slots = (c) => JSON.stringify(maxSlots(c));
  const g = Game.deserialize(fixture());
  const cs = [...old.party, ...old.reserve];
  assert.ok(cs.some(c => c.spells?.includes('kasumi')), '確かめる呪文を覚えた仲間がいる');
  [...g.party, ...g.reserve].forEach((c, i) => { if (cs[i].spells) assert.deepEqual(c.spells, swap(cs[i].spells)); });
  const again = Game.deserialize(g.serialize());
  assert.deepEqual([...again.party, ...again.reserve].map(c => c.spells), [...g.party, ...g.reserve].map(c => c.spells));
  assert.deepEqual([...again.party].map(slots), [...g.party].map(slots));
});

test('〈解毒の祈り〉と〈亡者祓い〉のレベルを入れ替える前の保存は、片方だけ覚えていたら入れ替え、回数は変わらない', () => {
  const load = (spells, learned) => {
    const d = JSON.parse(fixture()), c = d.party[0];
    Object.assign(c, { cls: 'fighter', level: 5, spells, learned, mp: { mage: [0, 0, 0, 0, 0, 0, 0], priest: [0, 0, 1, 1, 0, 0, 0] } });
    d.spellSwap = true; delete d.cureSwap;
    return Game.deserialize(JSON.stringify(d));
  };
  const g = load(['naoshi', 'gedoku', 'seijin'], ['gedoku']), c = g.party[0];
  assert.deepEqual([c.spells, c.learned], [['naoshi', 'harai', 'seijin'], ['harai']]);
  assert.deepEqual(maxSlots(c).priest, [0, 0, 2, 1, 0, 0, 0]);
  assert.deepEqual(Game.deserialize(g.serialize()).party[0].spells, c.spells, '保存し直しても、もう一度は入れ替わらない');
  assert.deepEqual([...load(['gedoku', 'harai'], []).party[0].spells].sort(), ['gedoku', 'harai'], '両方覚えていれば、そのまま');
});

test('なくした〈静寂の霧〉は〈石化の睨み〉に置き換わり、Lv3の回数は消えない', () => {
  const d = JSON.parse(Game.newGame({}, 1).serialize()), [a, b] = d.party;
  a.spells = ['hibana', 'shizuka', 'homura']; b.spells = ['shizuka'];
  for (const c of [a, b]) { c.learned = ['shizuka']; c.mp.mage = [9, 9, 9, 0, 0, 0, 0]; }
  const g = Game.deserialize(JSON.stringify(d));
  assert.deepEqual(g.party[0].spells, ['hibana', 'nirami', 'homura']);
  assert.deepEqual(g.party[1].spells, ['nirami', 'homura']);
  for (const c of g.party.slice(0, 2)) {
    const max = maxSlots(c);
    assert.deepEqual(c.learned, ['nirami']);
    assert.ok(max.mage[1] > 0 && max.mage[2] > 0);
    assert.ok(c.mp.mage.every((v, i) => v <= max.mage[i]), '残りの回数が上限を超えている');
  }
});

test('なくした〈眠りの囁き〉は〈眠りの調べ〉に置き換わり、両方覚えていたら1つになる', () => {
  const d = JSON.parse(Game.newGame({}, 1).serialize()), [a, b] = d.party;
  a.spells = ['hibana', 'utatane']; b.spells = ['utatane', 'nemuri'];
  for (const c of [a, b]) { c.learned = []; c.mp.mage = [9, 0, 0, 0, 0, 0, 0]; }
  const g = Game.deserialize(JSON.stringify(d));
  assert.deepEqual(g.party[0].spells, ['hibana', 'nemuri']);
  assert.deepEqual(g.party[1].spells, ['nemuri']);
});
