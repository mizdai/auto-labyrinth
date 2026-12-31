// 転職を待つかどうか：治れば今の誰かと入れ替わって復帰する仲間が、寺院に残っているときだけ待つ
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { classChangePlan } from '../src/ai.js';
import { R } from '../src/rng.js';

// 全員Lv15の健康なパーティ。先頭の戦士は、侍の条件を満たしている
function setup() {
  R.s = 1;
  const g = Game.newGame({}, 1);
  ['fighter', 'fighter', 'thief', 'priest', 'mage', 'fighter'].forEach((cls, i) => Object.assign(g.party[i], { cls, level: 15, maxhp: 40, hp: 40, align: 'N', goal: 'none', history: [], learned: [] }));
  const f = g.party[0];
  Object.assign(f, { goal: 'samurai', stats: Object.fromEntries(Object.keys(f.stats).map(k => [k, 18])) });
  g.gold = 1_000_000;
  const fallen = (i, o) => ({ ...structuredClone(g.party[i]), id: 900, name: '安置', status: 'dead', hp: 0, ...o });
  return { g, f, fallen };
}
const planned = (g) => classChangePlan(g)?.c;

test('寺院に残る仲間がいなければ、転職する', () => { const { g, f } = setup(); assert.equal(planned(g), f); });

test('全員Lv15なら、Lv12の遺体が残っていても転職する', () => {
  for (const status of ['dead', 'ash', 'stoned', 'paralyzed']) {
    const { g, f, fallen } = setup();
    g.reserve = [1, 3, 4].map(i => fallen(i, { level: 12, status }));
    assert.equal(planned(g), f, status);
  }
});

test('Lv15の僧侶が倒れ、代わりがLv1の僧侶なら、治るまで転職を待つ', () => {
  const { g, f, fallen } = setup();
  g.reserve = [fallen(3, {})];
  Object.assign(g.party[3], { level: 1, maxhp: 8, hp: 8 });
  assert.equal(g.swapFor(g.reserve[0]), g.party[3]);
  assert.equal(planned(g), undefined);
  g.reserve = [];
  assert.equal(planned(g), f, '待つ理由がなくなれば転職する');
});
