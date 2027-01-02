// 死亡した回数（経歴に出す）：死ぬたびに1増え、同じ死を二重に数えない
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../src/game.js';
import { damageChar } from '../src/combat.js';
import { createCharacter, die, expNext, tryLevelUp } from '../src/character.js';
import { exportSave, importSave } from '../src/savefile.js';
import { R } from '../src/rng.js';

const drain = (it) => { for (const _ of it); };

test('ダメージで死ぬと1回。倒れている間や、灰になったあとは増えず、生き返ってまた死ぬと2回', () => {
  const g = Game.newGame({}, 5), c = g.party[0];
  assert.equal(c.died, 0);
  damageChar(g, c, 999); damageChar(g, c, 999); die(c);
  assert.deepEqual([c.status, c.hp, c.died], ['dead', 0, 1]);
  c.status = 'ash'; die(c);
  assert.equal(c.died, 1);
  c.status = 'ok'; c.hp = 1;
  damageChar(g, c, 1);
  assert.equal(c.died, 2);
});

test('全滅では、まだ死んでいない仲間だけが増え、石化・麻痺した仲間は増えない', () => {
  const g = Game.newGame({}, 5), [a, b, c, d] = g.party;
  g.location = 'dungeon'; g.floor = 1;
  die(a); b.status = 'asleep'; c.status = 'stoned'; d.status = 'paralyzed';
  drain(g.wipe());
  assert.deepEqual(g.party.map(x => x.died), [1, 1, 0, 0, 1, 1]);
});

test('老衰も1回と数える', () => {
  for (let seed = 1; seed <= 200; seed++) {
    R.s = seed;
    const c = createCharacter('fighter');
    Object.assign(c, { age: 90 }); c.stats.vit = 3;
    for (let i = 0; i < 10 && c.status !== 'lost'; i++) { c.exp = expNext(c); tryLevelUp(c); }
    if (c.status === 'lost') { assert.deepEqual([c.oldAge, c.hp, c.died], [true, 0, 1]); return; }
  }
  assert.fail('老衰が起きない');
});

test('数え始める前の保存は、いま倒れている分だけ数えて始め、失われた仲間は不明のまま。保存と書き出しに残る', async () => {
  const d = JSON.parse(readFileSync(new URL('./fixtures/save-20261226.json', import.meta.url), 'utf8'));
  d.party.forEach((c, i) => { delete c.died; c.status = ['ok', 'dead', 'ash', 'stoned'][i] || 'ok'; });
  d.lost = [{ ...d.party[0], id: 9000, status: 'lost', hp: 0 }];
  const g = Game.deserialize(JSON.stringify(d));
  assert.deepEqual([...g.party.slice(0, 4), g.lost[0]].map(c => c.died), [0, 1, 1, 0, undefined]);
  g.party[0].died = 7;
  const json = g.serialize();
  assert.equal(Game.deserialize(json).party[0].died, 7);
  assert.equal((await importSave(await exportSave(json))).data.party[0].died, 7);
});
