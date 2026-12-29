// 気質：加入するときに決まって変わらないこと、戦い方の好みに表れること
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { makeGroup } from '../src/combat.js';
import { chooseActions } from '../src/ai.js';
import { changeClass } from '../src/character.js';
import { MONSTERS } from '../src/monsters.js';
import { SPELL_BY_ID } from '../src/data.js';
import { UTILITY } from '../src/utility.js';
import { TEMPERS, TEMPER_IDS, temperFor, taste } from '../src/temper.js';
import { exportSave, importSave } from '../src/savefile.js';

const all = (g) => [...g.party, ...g.reserve];

test('気質は6種類で、新しい仲間にまんべんなく付き、転職しても保存しても変わらない', () => {
  assert.equal(TEMPER_IDS.length, 6);
  const n = {};
  for (let s = 1; s <= 200; s++) { R.s = s; for (const c of Game.newGame({}, s).party) n[c.temper] = (n[c.temper] || 0) + 1; }
  for (const k of TEMPER_IDS) assert.ok(n[k] > 140 && n[k] < 260, `${k}：${n[k]}`);
  const g = Game.newGame({}, 5), was = g.party.map(c => c.temper);
  changeClass(g.party[0], 'fighter');
  assert.deepEqual(g.party.map(c => c.temper), was);
  assert.deepEqual(Game.deserialize(g.serialize()).party.map(c => c.temper), was);
});

test('気質ができる前の保存の仲間にも気質が付き、何度読み込んでも同じになる', () => {
  const json = readFileSync(new URL('./fixtures/save-20261226.json', import.meta.url), 'utf8');
  assert.ok(!json.includes('"temper"'));
  R.s = 1; const a = all(Game.deserialize(json)).map(c => c.temper);
  R.s = 99; const b = all(Game.deserialize(json)).map(c => c.temper);
  assert.deepEqual(a, b);
  assert.ok(a.every(k => TEMPERS[k]));
  const n = {};
  for (let seed = 1; seed <= 300; seed++) for (let id = 1; id <= 20; id++) { const k = temperFor(seed * 7919, id); n[k] = (n[k] || 0) + 1; }
  for (const k of TEMPER_IDS) assert.ok(n[k] > 850 && n[k] < 1150, `${k}：${n[k]}`);
});

test('知らない気質の入った書き出しは断る', async () => {
  const d = JSON.parse(Game.newGame({}, 1).serialize());
  await importSave(await exportSave(JSON.stringify(d)));
  d.party[0].temper = 'toString';
  await assert.rejects(importSave(await exportSave(JSON.stringify(d))), /仲間/);
});

test('好みの倍率は、当てはまる度合いと効きの強さに応じて掛かる', () => {
  const { attack } = TEMPERS.brave.likes;
  assert.equal(taste('brave', { attack: 1 }), attack);
  assert.ok(Math.abs(taste('brave', { attack: 0.5 }) - Math.sqrt(attack)) < 1e-9);
  assert.equal(taste('brave', { attack: 1 }, 0), 1);
  assert.equal(taste(undefined, { attack: 1 }), 1);
});

// 6人目が spells を使えるとき、同じ場面で選んだ行動（n 回分）
function picks(temper, spells, id = 'troll', count = 4, prep = () => {}) {
  const out = [];
  UTILITY.temperAll = temper;
  try {
    for (let seed = 1; seed <= 150; seed++) {
      R.s = seed;
      const g = Game.newGame({}, seed * 31 + 7);
      g.location = 'dungeon'; g.floor = 8;
      g.party.forEach((c, j) => { c.level = 15; c.hp = c.maxhp = 100; c.spells = j === 5 ? spells : []; c.mp.mage.fill(9); c.mp.priest.fill(9); });
      prep(g);
      const B = { groups: [makeGroup(MONSTERS[id], count)], round: 1, partyAC: 0, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
      const a = chooseActions(g, B).get(g.party[5]);
      out.push({ effect: a.spell ? SPELL_BY_ID[a.spell].effect : a.type, self: a.target === g.party[5] });
    }
  } finally { UTILITY.temperAll = null; }
  return out;
}
const count = (xs, ...effects) => xs.filter(x => effects.includes(x.effect)).length;

test('気質ごとに、好む行動を多く選ぶ', () => {
  // 選べる呪文を2つずつにして、好むほうを選ぶ回数を、気質なしのときと比べる
  const plain = (...a) => { UTILITY.temper = 0; try { return picks(null, ...a); } finally { UTILITY.temper = 1; } };
  const more = (temper, effect, ...scene) => {
    const a = count(picks(temper, ...scene), effect), b = count(plain(...scene), effect);
    assert.ok(a > b * 1.15 + 3, `${temper} ${effect}：${b}→${a}`);
  };
  more('brave', 'damage', ['hyouga', 'kekkai'], 'poisondragon', 2);
  more('careful', 'stone', ['hyouga', 'ishikure']);
  more('devoted', 'ward', ['raimei', 'kekkai'], 'poisondragon', 2);
  more('wild', 'deathAll', ['raimei', 'shinokaze']);
  more('calm', 'damage', ['raimei', 'shinokaze']);
});

test('傷ついたとき、臆病は自分を、献身は仲間を先に癒やす', () => {
  const hurt = (g) => { for (const c of g.party.slice(2)) c.hp = 45; };   // 自分よりも傷の深い仲間はいないが、同じ傷の仲間が3人いる
  const self = (k) => picks(k, ['ooiyashi'], 'poisondragon', 2, hurt).filter(x => x.effect === 'heal' && x.self).length;
  const t = self('timid'), d = self('devoted');
  assert.ok(t > 75 && d < 30, `臆病${t} 献身${d}`);
});

test('見立てのずれは、戦闘のあいだ仲間と魔物の種類ごとに変わらず、別の仲間とは違う', () => {
  R.s = 3;
  const g = Game.newGame({}, 5);
  g.location = 'dungeon'; g.floor = 8;
  for (const c of g.party) { c.level = 15; c.hp = c.maxhp = 100; }
  const B = { groups: [makeGroup(MONSTERS.troll, 3)], round: 1, partyAC: 0, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
  const hp = B.groups[0].units.map(u => u.hp);
  chooseActions(g, B);
  const first = JSON.stringify([...B.sight]);
  chooseActions(g, B);
  assert.equal(JSON.stringify([...B.sight]), first);
  assert.equal(new Set([...B.sight.values()].map(z => z.hp)).size, 6);
  assert.deepEqual(B.groups[0].units.map(u => u.hp), hp, '実際のHPは変わらない');
});

test('見立てがずれても、まったく効かない相手に、その呪文は使わない', () => {
  const keep = UTILITY.misread; UTILITY.misread = 1;
  try { assert.equal(count(picks('wild', ['ishikure'], Object.keys(MONSTERS).find(k => MONSTERS[k].flags.noStone && !MONSTERS[k].flags.boss)), 'stone'), 0); }
  finally { UTILITY.misread = keep; }
});
