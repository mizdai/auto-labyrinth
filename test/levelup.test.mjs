// レベルアップの表示：覚えた呪文は、1つにつき1行で知らせる
import test from 'node:test';
import assert from 'node:assert/strict';
import { R } from '../src/rng.js';
import { createCharacter, expNext, knownSpells, tryLevelUp } from '../src/character.js';

test('同時に覚えた呪文は、1つずつ別の行に出る', () => {
  let multi = 0;
  for (let seed = 1; seed <= 30; seed++) {
    R.s = seed;
    const c = createCharacter('mage');
    while (c.level < 9 && c.status !== 'lost') {
      const before = new Set(knownSpells(c).map(s => s.id));
      c.exp = expNext(c);
      const lines = tryLevelUp(c).map(([t]) => t).filter(t => t.includes('覚えた'));
      const learned = knownSpells(c).filter(s => !before.has(s.id));
      assert.deepEqual(lines, learned.map(s => `魔Lv${s.lv}〈${s.name}〉の呪文を覚えた！`));
      if (learned.length > 1) multi++;
    }
  }
  assert.ok(multi > 0, '2つ以上を同時に覚える場面がない');
});

test('画面に出す姿は、ログの行に合わせて1行ずつ変わり、最後の行でいまの仲間と同じになる', () => {
  let many = 0, old = 0;
  for (let seed = 1; seed <= 60; seed++) {
    R.s = seed;
    const c = createCharacter(seed % 2 ? 'mage' : 'fighter');
    c.exp = expNext({ ...c, level: 5 });   // 何レベルもまとめて上げる
    if (seed > 40) { c.age = 200; c.stats.vit = 4; }
    let { level, hp, maxhp } = c;
    const lines = tryLevelUp(c);
    lines.forEach(([text, look], i) => {
      const last = i === lines.length - 1, v = look || c;
      assert.equal(look === null, last);
      const up = /レベル(\d+)に上がった/.exec(text), grow = /^HP (\d+)→(\d+)/.exec(text);
      if (up) level = Number(up[1]);
      if (grow) { assert.equal(maxhp, Number(grow[1])); hp += grow[2] - grow[1]; maxhp = Number(grow[2]); }
      if (text.includes('老衰')) { hp = 0; old++; }
      assert.deepEqual([v.level, v.hp, v.maxhp, v.status === 'lost'], [level, hp, maxhp, text.includes('老衰')], text);
    });
    if (c.level > 2) many++;
  }
  assert.ok(many > 0 && old > 0, `${many}・${old}`);
});
