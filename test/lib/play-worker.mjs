// 1つのシードで、始まりから制覇まで通しで遊ばせる（playthrough.test.mjs から並列に動かす）
import { parentPort, workerData } from 'node:worker_threads';
import { Game } from '../../src/game.js';
import { BOSSES } from '../../src/combat.js';
import { R } from '../../src/rng.js';
import { checkGame } from './check.mjs';

const { seed, maxTicks, reloadEvery } = workerData;
R.s = seed;
// 迷宮の主のセリフや討伐の行が、重要なメッセージの印（important）を付けて出ているか
const STORY = [...Object.values(BOSSES).flatMap(b => b.intro), 'この先から、とてつもなく邪悪な気配が漂ってくる…。', '首にかかった呪いが、帰還の呪文を拒んでいる…。'];
const story = new Set(), unmarked = new Set();
const watch = (g) => { g.onLog = (text, cls, fx) => { if (STORY.includes(text)) (fx?.important ? story : unmarked).add(text); }; };
let g = Game.newGame({}, seed * 31 + 7);
watch(g);
let it = g.run();
let t = 0, reloads = 0, due = false;
try {
  for (; t < maxTicks && !g.cleared; t++) {
    it.next();
    checkGame(g);
    // reloadEvery 手ごとに、保存して読み込み直す（画面と同じく、戦闘中と宝箱の途中は避ける）
    if (reloadEvery && t && t % reloadEvery === 0) due = true;
    if (due && !g.battle && !g.chestView) {
      due = false; reloads++;
      g = Game.deserialize(g.serialize());
      watch(g);
      it = g.run();
    }
  }
  parentPort.postMessage({ cleared: g.cleared, t, reloads, deepest: g.deepest, battles: g.stats.battles, wipes: g.stats.wipes, story: [...story], unmarked: [...unmarked] });
} catch (e) {
  const tail = g.logs.slice(-8).map(l => l.text).join('\n');
  throw new Error(`シード${seed}・${t}手目で異常：${e.stack}\n直前のログ：\n${tail}`);
}
