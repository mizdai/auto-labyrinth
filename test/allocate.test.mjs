// 新人のボーナスポイントの割り振り
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, meetsReq } from '../src/character.js';
import { RACES, CLASSES, STATS } from '../src/data.js';

const each = (f) => {
  for (const race of Object.keys(RACES)) for (const cls of Object.keys(CLASSES)) for (const align of CLASSES[cls].align) {
    for (let bonus = 5; bonus <= 39; bonus++) { const st = allocate(race, cls, bonus, align); if (st) f(st, { race, cls, align, bonus }); }
  }
};
const sum = (st) => STATS.reduce((t, k) => t + st[k], 0);

test('ボーナスを過不足なく使い切り、職業の条件を満たす', () => {
  each((st, o) => {
    assert.equal(sum(st), sum(RACES[o.race].base) + o.bonus, JSON.stringify(o));
    assert.ok(meetsReq(st, o.cls), JSON.stringify(o));
  });
});

test('ほかに低い能力値があるうちは、15より上に振らない', () => {
  each((st, o) => {
    for (const k of STATS) {
      if (st[k] > Math.max(15, CLASSES[o.cls].req[k] || 0)) assert.ok(STATS.every(j => st[j] >= 15), `${JSON.stringify(o)} ${JSON.stringify(st)}`);
    }
  });
});

test('ボーナスが高ければ、盗賊と司教も低い能力値が底上げされる', () => {
  for (const [race, cls] of [['halfling', 'thief'], ['human', 'thief'], ['elf', 'bishop'], ['gnome', 'bishop']]) {
    const st = allocate(race, cls, 28, CLASSES[cls].align[0] === 'G' ? 'G' : 'N');
    assert.ok(STATS.every(k => st[k] >= 10), `${race} ${cls} ${JSON.stringify(st)}`);
  }
});
