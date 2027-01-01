// 宝箱の中身：最上位（金色）が普通レア（水色）より多く出ない
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';

test('地下9・10階の宝箱でも、最上位（金色）は普通レア（水色）より少ない', () => {
  R.s = 1;
  const g = Game.newGame({}, 38);
  for (const floor of [9, 10]) {
    const n = { 1: 0, 2: 0 };
    for (let i = 0; i < 100_000; i++) { const it = g.dropItem(floor); if (it.rare) n[it.rare]++; }
    assert.ok(n[2] > 0 && n[2] < n[1], `地下${floor}階 金色 ${n[2]} 水色 ${n[1]}`);
  }
});

test('黄金の霊薬は、地下4階から最下層までの宝箱から出る', () => {
  const g = Game.newGame({}, 1);
  for (let floor = 1; floor <= 10; floor++) {
    let n = 0;
    for (let i = 0; i < 2000; i++) if (g.dropItem(floor).id === 'elixir') n++;
    assert.equal(n > 0, floor >= 4, `地下${floor}階で${n}個`);
  }
});
