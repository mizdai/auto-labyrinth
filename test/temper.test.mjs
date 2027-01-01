// 気質：加入するときに決まって変わらないこと、戦い方の好みに表れること
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { makeGroup, battle } from '../src/combat.js';
import { chooseActions } from '../src/ai.js';
import { changeClass } from '../src/character.js';
import { MONSTERS } from '../src/monsters.js';
import { SPELL_BY_ID } from '../src/data.js';
import { UTILITY } from '../src/utility.js';
import { TEMPERS, TEMPER_IDS, temperFor, taste, temperWords, TEMPER_LOG } from '../src/temper.js';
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

test('気質のログは、気質のせいで変わった行動と文が合うときだけ出る', () => {
  const a = (sort, fit = {}, sure = 1, finish = 0) => ({ sort, fit, sure, finish });
  const hit = a('attack', { attack: 1 }), parry = a('parry', {});
  const mine = a('guard', { guard: 1, self: 1 }), ours = a('guard', { guard: 1, self: 0.5, ally: 0.5 }), theirs = a('guard', { guard: 1, ally: 1 });
  const stop = a('bind', { bind: 1 }, 0.5);
  assert.equal(temperWords('brave', hit, ours), '守りより攻撃を優先した。');
  assert.equal(temperWords('brave', hit, stop), '足止めより攻撃を優先した。');
  assert.equal(temperWords('brave', hit, hit), null);
  assert.equal(temperWords('careful', stop, hit), '敵の足止めを優先した。');
  assert.equal(temperWords('timid', mine, hit), '自分の守りを優先した。');
  assert.equal(temperWords('timid', mine, theirs), '自分の守りを優先した。');
  assert.equal(temperWords('timid', ours, hit), '守りを優先した。');
  assert.equal(temperWords('timid', parry, hit), '攻撃をためらった。');
  assert.equal(temperWords('timid', a('parry', { guard: 1, self: 1 }), hit), '自分の守りを優先した。');   // 前列の防御
  assert.equal(temperWords('timid', stop, hit), null);   // 攻撃を避けて足止めに回っただけ
  assert.equal(temperWords('devoted', theirs, hit), '仲間の守りを優先した。');
  assert.equal(temperWords('devoted', mine, hit), null);
  assert.equal(temperWords('calm', hit, a('bind', { bind: 1, gamble: 0.6 }, 0.4)), '確実な手を選んだ。');
  assert.equal(temperWords('calm', parry, a('bind', { bind: 1, gamble: 0.6 }, 0.4)), '様子を見た。');
  assert.equal(temperWords('calm', a('attack', { attack: 1, gamble: 0.2 }, 0.7), a('bind', { bind: 1, gamble: 0.3 }, 0.6)), null);   // 確かさがほとんど同じ
  assert.equal(temperWords('wild', a('attack', { attack: 1, gamble: 0.6 }, 0.4), hit), '賭けに出た。');
  assert.equal(temperWords(undefined, hit, ours), null);
});

test('気質のログは、行動した仲間の行のすぐ前に、決めた回数まで出て、気質を切ると出ない', () => {
  const LINE = /^(勇猛な|慎重な|臆病な|献身的な|冷静な|奔放な)(.+?)は.*(優先した|ためらった|狙った|選んだ|賭けに出た|様子を見た)。$/;
  const was = { ...TEMPER_LOG };
  const fights = (battle1, member) => {
    Object.assign(TEMPER_LOG, { battle: battle1, member });
    let told = 0;
    for (let seed = 1; seed <= 60; seed++) {
      R.s = seed;
      const g = Game.newGame({}, seed * 31 + 7), lines = [];
      g.location = 'dungeon'; g.floor = 8;
      for (const c of g.party) { c.level = 15; c.hp = c.maxhp = 300; c.spells = ['homura', 'nemuri', 'mamori', 'katame', 'kagemi', 'iyashi', 'shibire', 'kekkai', 'hirumi']; c.mp.mage.fill(9); c.mp.priest.fill(9); }
      g.onLog = (t) => lines.push(t);
      for (const _ of battle(g, [makeGroup(MONSTERS.troll, 6), makeGroup(MONSTERS.titan, 3)], { noRun: true }));
      const at = lines.flatMap((t, i) => (LINE.test(t) ? [i] : []));
      const names = at.map(i => LINE.exec(lines[i])[2]);
      assert.ok(names.length <= battle1 && names.every(n => names.filter(x => x === n).length <= member), names.join());
      for (const i of at) {
        told++;
        const name = LINE.exec(lines[i])[2];
        assert.ok(lines[i + 1].startsWith(`${name}は`), `${lines[i]}／${lines[i + 1]}`);
        if (/ためらった|様子を見た/.test(lines[i])) assert.equal(lines[i + 1], `${name}は防御の態勢をとった。`);
      }
    }
    return told;
  };
  try {
    const once = fights(1, Infinity), each = fights(Infinity, 1), free = fights(Infinity, Infinity);
    assert.ok(once > 5 && each > once && free > each, `${once}・${each}・${free}`);
    UTILITY.temper = 0;
    assert.equal(fights(Infinity, Infinity), 0);
  } finally { UTILITY.temper = 1; Object.assign(TEMPER_LOG, was); }
});

test('臆病な仲間が自分だけの守りや速さの呪文を選んだときも、気質のログが出る', () => {
  const seen = { kagemi: 0, hayate: 0 };
  UTILITY.temperAll = 'timid';
  try {
    for (const id of Object.keys(seen)) for (let seed = 1; seed <= 60; seed++) {
      R.s = seed;
      const g = Game.newGame({}, seed * 31 + 7), c = g.party[0], lines = [];
      g.location = 'dungeon'; g.floor = 8;
      for (const x of g.party) { x.temper = 'timid'; x.level = 15; x.hp = x.maxhp = 100; x.spells = []; }
      c.spells = [id, 'homura']; c.mp.mage.fill(9);
      g.onLog = (t) => lines.push(t);
      for (const _ of battle(g, [makeGroup(MONSTERS.troll, 4)]));
      const i = lines.findIndex(t => t.startsWith(`臆病な${c.name}は自分の${id === 'kagemi' ? '守り' : '補助'}を優先した。`));
      if (i >= 0 && lines[i + 1] !== `${c.name}は防御の態勢をとった。`) { seen[id]++; assert.ok(lines[i + 1].includes(SPELL_BY_ID[id].name), lines[i + 1]); }
    }
  } finally { UTILITY.temperAll = null; }
  assert.ok(seen.kagemi > 0 && seen.hayate > 0, JSON.stringify(seen));
});
