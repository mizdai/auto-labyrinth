// 宝箱：開けた瞬間がわかるように、「宝箱を開けた。」「罠を外した！」と同時に絵が開き、中身の行より前にひと呼吸おく
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';

test('宝箱の絵は、開けた行・罠を外した行と同時に開き、その行は重要なメッセージとして出る', () => {
  R.s = 1;
  const g = Game.newGame({}, 1), seen = { '宝箱を開けた。': 0, '罠を外した！': 0 };
  const it = g.run();
  while (g.location !== 'dungeon') it.next();   // 迷宮に入るまで進めて、仲間の装備をそろえる
  for (let i = 0; i < 200; i++) {
    for (const c of g.party) { c.status = 'ok'; c.hp = c.maxhp; c.poison = false; }
    g.bag = [];
    let lines = [];
    g.onLog = (text, cls, fx) => lines.push([text, fx]);
    for (const s of g.chest(true)) {
      for (const [text, fx] of lines) for (const k of Object.keys(seen)) if (text.endsWith(k)) {
        seen[k]++;
        assert.ok(g.chestView.open, `「${text}」が出ても、絵が閉じている`);
        assert.ok(fx?.important, `「${text}」が重要なメッセージになっていない`);
        assert.equal(lines.at(-1)[0], text, 'ほかの行が、間をあけずに続いている');
      }
      lines = [];
    }
  }
  assert.ok(Object.values(seen).every(n => n > 0), JSON.stringify(seen));
});
