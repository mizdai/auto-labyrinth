// 玄室での逃走の繰り返しと全滅を数える
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
const seed = +(process.argv[2] || 1), maxTicks = +(process.argv[3] || 300000);
R.s = seed;
const g = Game.newGame({}, seed * 31 + 7);
let inLair = false, lairFlees = 0, repeatFlees = 0, wipes = 0, wipeInReturn = 0;
const fledAt = new Set();
g.onLog = (t) => {
  if (t === '玄室に入った。' || t.startsWith('帰り道はここしかない。') && !t.includes('唱えた')) inLair = true;
  if (t.endsWith('と遭遇した！') && !inLair) inLair = false;
  const fled = t === 'パーティは逃げ出した！' || t === '気づかれないうちに、パーティは引き返した。';
  if (fled && inLair) {
    lairFlees++;
    const key = `${g.floor}:${g.x},${g.y}:${g.stats.trips}`;
    if (fledAt.has(key)) repeatFlees++;
    fledAt.add(key);
  }
  if (t.startsWith('戦闘に勝利した') || fled) inLair = false;
  if (t.includes('全滅')) { wipes++; if (g.mode === 'return') wipeInReturn++; }
};
const it = g.run();
for (let i = 0; i < maxTicks && !g.cleared; i++) it.next();
console.log(JSON.stringify({ steps: g.stats.steps, turns: g.stats.turns || 0, seed, lairFlees, repeatFlees, wipes, wipeInReturn, deepest: g.deepest, cleared: g.cleared }));
