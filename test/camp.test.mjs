// 野営の手当て：呪文が残っている限り、途中で打ち切らずに続ける
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { campPlan } from '../src/ai.js';
import { SPELLS, SPELL_BY_ID } from '../src/data.js';
import { knowsSpell } from '../src/character.js';

test('野営では、呪文が残っていれば11回以上でも手当てを続ける', () => {
  R.s = 1;
  const g = Game.newGame({}, 38);
  const healer = g.party.find(c => c.cls === 'priest');
  assert.ok(healer, '僧侶がいる編成で確かめる');
  healer.level = 13;
  healer.mp.priest[0] = 30;
  for (const c of g.party) { c.maxhp = 100; c.hp = 40; }
  const before = healer.mp.priest[0];
  for (const _ of g.camp(1.0));
  assert.ok(before - healer.mp.priest[0] > 10, `唱えた回数 ${before - healer.mp.priest[0]}`);
  assert.equal(campPlan(g, 1.0), null, '野営のあとに、まだ唱えられる手当てが残っている');
});

// 僧侶の呪文を全部覚えた2人（前列と後列）がいるパーティ
function campParty() {
  R.s = 1;
  const g = Game.newGame({}, 38);
  for (const c of g.party) { c.maxhp = 100; c.hp = 100; c.poison = false; c.mp.priest = [0, 0, 0, 0, 0, 0, 0]; }
  const all = SPELLS.filter(s => s.school === 'priest').map(s => s.id);
  const front = g.party[0], back = g.party[5];
  for (const c of [front, back]) c.spells = [...new Set([...(c.spells || []), ...all])];
  assert.ok(knowsSpell(front, SPELL_BY_ID.kaifuku) && knowsSpell(back, SPELL_BY_ID.kaifuku));
  return { g, front, back, hurt: g.party[2] };
}
const planned = (g) => { const p = campPlan(g, 1.0); return p && [p[0], p[1].id, p[2]]; };

test('野営の回復は、傷が深くても低いレベルの呪文から使う', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 10;
  back.mp.priest = [1, 0, 2, 1, 0, 3, 0];
  const used = [];
  for (let p; (p = planned(g)) && used.length < 9;) { used.push(p[1]); back.mp.priest[SPELL_BY_ID[p[1]].lv - 1]--; }
  // レベル3の最後の1回は、毒に備えて後回しにする
  assert.deepEqual(used.slice(0, 4), ['iyashi', 'naoshi', 'ooiyashi', 'kaifuku']);
  assert.equal(used.at(-1), 'naoshi');
});

test('麻痺と毒は、残り回数の多い仲間が治す', () => {
  const { g, front, back, hurt } = campParty();
  front.mp.priest[2] = 1; back.mp.priest[2] = 4;
  hurt.poison = true;
  assert.deepEqual(planned(g), [back, 'gedoku', hurt]);
  hurt.poison = false; hurt.status = 'paralyzed';
  assert.deepEqual(planned(g), [back, 'hogushi', hurt]);
});

test('毒の仲間を<生命の恩寵>で癒やすときは、<解毒の祈り>を使わない', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 10; hurt.poison = true;
  back.mp.priest = [0, 0, 1, 0, 0, 3, 0];
  for (const _ of g.camp(1.0));
  assert.equal(hurt.hp, 100);
  assert.equal(hurt.poison, false);
  assert.equal(back.mp.priest[2], 1, '<解毒の祈り>の回数が減っている');
});

test('傷の手当てより、毒を治す回数を優先して残す', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 10; hurt.poison = true;
  back.mp.priest = [0, 0, 1, 0, 0, 0, 0];
  assert.deepEqual(planned(g), [back, 'gedoku', hurt]);
});

test('HPが足りて手当てを終えるときも、毒は治す', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 50; hurt.poison = true;
  back.mp.priest = [3, 0, 2, 0, 0, 0, 0];
  for (const _ of g.camp(1.0, () => true));
  assert.equal(hurt.poison, false);
  assert.equal(back.mp.priest[0], 3);
});

test('術者が1回ごとに入れ替わっても、ログは術者ごとに「◯回唱えた」にまとまる', () => {
  const { g, front, back, hurt } = campParty();
  hurt.hp = 10;
  front.mp.priest[0] = 5; back.mp.priest[0] = 4;
  const lines = [];
  g.onLog = (t) => lines.push(t);
  for (const _ of g.camp(1.0));
  assert.deepEqual(lines.filter(t => t.includes('唱えた')), [`${front.name}は<癒しの手>を5回唱えた。`, `${back.name}は<癒しの手>を4回唱えた。`]);
  assert.equal(front.mp.priest[0] + back.mp.priest[0], 0);
  const healed = lines.map(t => /のHPが(\d+)回復/.exec(t)).filter(Boolean).reduce((n, m) => n + +m[1], 0);
  assert.equal(hurt.hp, 10 + healed);
});

test('術者ごとに並べ直しても、HPは行に出た数だけ、その行と同時に増える', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { g, front, back, hurt } = campParty();
    R.s = seed;
    hurt.hp = 75;
    front.mp.priest[0] = 9; back.mp.priest[0] = 8;
    let hp = hurt.hp, line = '';
    g.onLog = (t) => { line = t; };
    for (const _ of g.camp(1.0)) {
      const m = /のHPが(\d+)回復/.exec(line);
      assert.equal(hurt.hp, m ? Math.min(100, hp + +m[1]) : hp, `シード${seed}：${line}`);
      hp = hurt.hp; line = '';
    }
  }
});
