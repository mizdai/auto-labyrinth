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
      const lines = tryLevelUp(c).filter(t => t.includes('覚えた'));
      const learned = knownSpells(c).filter(s => !before.has(s.id));
      assert.deepEqual(lines, learned.map(s => `〈${s.name}〉の呪文を覚えた！`));
      if (learned.length > 1) multi++;
    }
  }
  assert.ok(multi > 0, '2つ以上を同時に覚える場面がない');
});
