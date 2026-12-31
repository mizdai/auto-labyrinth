// 失われた冒険者の記録：抜けた理由ごとの残り方と、保存
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RESERVE_MAX, LOST_MAX } from '../src/game.js';
import { exportSave, importSave } from '../src/savefile.js';
import { R } from '../src/rng.js';

const start = () => { R.s = 5; const g = Game.newGame({}, 5); g.stats.trips = 1; return g; };
const drain = (it) => { for (const _ of it); };
const last = (c) => c.bio.at(-1).text;
const copy = (c, o) => ({ ...structuredClone(c), ...o });

test('倒れた階を覚え、蘇生に失敗したら記録に移る。生き返ったら階は消える', () => {
  const g = start(), [a, b] = g.party;
  g.location = 'dungeon'; g.floor = 3;
  for (const c of [a, b]) { c.status = 'dead'; c.hp = 0; }
  g.markFallen();
  g.floor = 4; g.markFallen();
  assert.deepEqual([a.fell, b.fell, g.party[2].fell], [3, 3, undefined]);
  b.status = 'ok'; b.hp = 1; g.markFallen();
  assert.equal(b.fell, undefined);
  a.status = 'lost'; g.loseMembers();
  assert.deepEqual([g.lost.map(c => c.id), g.party.length, g.stats.deaths, last(a)], [[a.id], 5, 1, '地下3階で倒れ、蘇生に失敗して失われる']);
  g.loseMembers();
  assert.deepEqual([g.lost.length, g.stats.deaths], [1, 1], '二重に数えている');
});

test('老衰は、前に倒れた階を引きずらずに記録する', () => {
  const g = start(), c = g.party[0];
  Object.assign(c, { status: 'lost', hp: 0, oldAge: true, fell: 6 });
  g.loseMembers();
  assert.deepEqual([g.lost[0].fell, last(c)], [undefined, '老衰で亡くなる']);
});

test('控えがあふれたとき、葬られた仲間は記録に入り、引退した仲間は入らない', () => {
  const g = start(), base = g.party[0];
  g.gold = 0;
  const strong = Array.from({ length: RESERVE_MAX }, (_, i) => copy(base, { id: 900 + i, name: `強者${i}`, level: 20, exp: 0, status: 'dead', hp: 0 }));
  const weak = [copy(base, { id: 950, name: '死者', status: 'dead', hp: 0, fell: 2 }), copy(base, { id: 951, name: '石像', status: 'stoned' }), copy(base, { id: 952, name: '引退者' })];
  g.reserve = [...weak, ...strong];
  drain(g.temple());
  assert.equal(g.reserve.length, RESERVE_MAX);
  assert.deepEqual(g.lost.map(c => [c.name, c.buried, last(c)]).sort(), [['死者', 'dead', '地下2階で倒れ、墓地に葬られる'], ['石像', 'stoned', '石化したまま墓地に葬られる']].sort());
  assert.deepEqual([g.stats.buried, g.stats.deaths], [2, 0]);
});

test('記録は保存と書き出しに残り、上限を超えたら古い順に消える', async () => {
  const g = start(), base = g.party[0];
  g.reserve = Array.from({ length: LOST_MAX + 2 }, (_, i) => copy(base, { id: 1000 + i, status: 'lost', hp: 0, fell: 1 }));
  g.loseMembers();
  assert.deepEqual([g.lost.length, g.lost[0].id, g.stats.deaths], [LOST_MAX, 1002, LOST_MAX + 2]);
  const json = g.serialize();
  assert.equal(Game.deserialize(json).serialize(), json);
  assert.equal((await importSave(await exportSave(json))).data.lost.length, LOST_MAX);
  const old = JSON.parse(json); delete old.lost; delete old.stats.buried;
  const o = Game.deserialize(JSON.stringify(old));
  assert.deepEqual([o.lost, o.stats.buried], [[], 0], '記録ができる前の保存');
});
