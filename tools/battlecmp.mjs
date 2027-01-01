// 同じ戦闘を、いまの決まりと有用度（src/utility.js）の両方で戦わせて比べる
// 使い方：node tools/battlecmp.mjs collect <保存先.json> <開始seed> <seed数> <戦闘を残す割合>
//         node tools/battlecmp.mjs replay <保存先.json> <1戦あたりの回数> '<版のJSON配列>'
// 版の例：[{"name":"今","on":false},{"name":"有用度","on":true,"swing":0.1}]
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Game } from '../src/game.js';
import { R, Rng } from '../src/rng.js';
import { battle } from '../src/combat.js';
import { MONSTERS } from '../src/monsters.js';
import { UTILITY } from '../src/utility.js';

function collect(seed, rate) {
  const out = [], pickR = new Rng(seed + 12345);
  R.s = seed;
  const g = Game.newGame({}, seed * 31 + 7);
  let cur = null;
  Object.defineProperty(g, 'battle', { get: () => cur, set(B) {
    cur = B;
    if (B && g.location === 'dungeon' && (B.boss || pickR.chance(rate))) out.push(JSON.stringify({
      seed, floor: g.floor, mode: g.mode, party: g.party, bag: g.bag, gold: g.gold, settings: g.settings, dungeonWard: g.dungeonWard, dungeonAC: g.dungeonAC,
      opts: { boss: B.boss, lair: B.lair, noRun: B.noRun }, groups: B.groups.map(x => ({ id: x.mon.id, units: x.units })), rng: R.s }));
  } });
  const it = g.run();
  for (let t = 0; t < 120000 && !g.cleared; t++) it.next();
  return out;
}

const DEFAULTS = { ...UTILITY };
const BAD = ['dead', 'ash', 'stoned', 'paralyzed'];
function play(json, k, v) {
  Object.assign(UTILITY, DEFAULTS, v);   // 前の版の設定を残さない
  const d = JSON.parse(json), casts = {};
  const game = { ...d, location: 'dungeon', reserve: [], stats: { battles: 0 }, battle: null, log(t, kind) {
    if (kind !== 'spell') { const m = /^(.+?)は.+を攻撃。/.exec(t); const c = m && d.party.find(x => x.name === m[1]); if (c) casts[c.cls + ':打撃'] = (casts[c.cls + ':打撃'] || 0) + 1; return; }
    const m = /^(.+?)は[魔僧]Lv\d〈(.+?)〉/.exec(t), c = d.party.find(x => x.name === m[1]);
    if (c) casts[c.cls + ':' + m[2]] = (casts[c.cls + ':' + m[2]] || 0) + 1;
  } };
  const n = (f) => d.party.filter(f).length;
  const dead0 = n(c => BAD.slice(0, 2).includes(c.status)), bad0 = n(c => BAD.slice(2).includes(c.status));
  const share = () => d.party.reduce((s, c) => s + (BAD.slice(0, 2).includes(c.status) ? 0 : c.hp / c.maxhp), 0) / d.party.length;
  const mp = () => d.party.reduce((s, c) => s + [...c.mp.mage, ...c.mp.priest].reduce((a, b) => a + b, 0), 0);
  const hp0 = share(), mp0 = mp();
  R.s = (d.rng ^ Math.imul(k + 1, 0x9E3779B1)) >>> 0;
  const it = battle(game, d.groups.map(x => ({ mon: MONSTERS[x.id], units: x.units })), d.opts);
  let r, turns = 0;
  do { r = it.next(); if (game.battle) turns = game.battle.round; } while (!r.done);
  return { m: [n(c => BAD.slice(0, 2).includes(c.status)) - dead0, n(c => BAD.slice(2).includes(c.status)) - bad0, (hp0 - share()) * 100, mp0 - mp(), turns, r.value.result === 'wipe' ? 1 : 0, r.value.result === 'fled' ? 1 : 0, r.value.result === 'win' ? 1 : 0], casts };
}
export const COLS = ['死亡', '石化麻痺', 'HP損失%', '呪文回数', 'ターン', '全滅', '逃走', '勝利'];

if (!isMainThread) {
  const { kind, items, arg, versions } = workerData;
  const out = kind === 'collect' ? items.map(s => collect(s, arg)) : items.map(js => versions.map(v => Array.from({ length: arg }, (_, k) => play(js, k, v))));
  parentPort.postMessage(out);
} else {
  const [kind, file, a, b, c] = process.argv.slice(2);
  const run = async (data, items) => {
    const N = 4, parts = Array.from({ length: N }, (_, i) => items.filter((_, j) => j % N === i));
    const res = await Promise.all(parts.map(p => new Promise((ok, ng) => { const w = new Worker(new URL(import.meta.url), { workerData: { ...data, items: p } }); w.on('message', ok); w.on('error', ng); })));
    return items.map((_, j) => res[j % N][Math.floor(j / N)]);
  };
  if (kind === 'collect') {
    const r = await run({ kind, arg: +c }, Array.from({ length: +b }, (_, i) => +a + i));
    fs.writeFileSync(file, r.flat().join('\n'));
    console.log(r.flat().length, '戦');
  } else {
    const items = fs.readFileSync(file, 'utf8').split('\n'), versions = JSON.parse(b), reps = +a;
    const r = await run({ kind, arg: reps, versions }, items);
    const info = items.map(x => JSON.parse(x));
    const bands = [['地下1〜3階', x => x.floor <= 3 && !x.opts.boss], ['地下4〜6階', x => x.floor >= 4 && x.floor <= 6 && !x.opts.boss], ['地下7〜10階', x => x.floor >= 7 && !x.opts.boss], ['迷宮の主', x => x.opts.boss]];
    for (const [name, f] of bands) {
      const idx = info.map((x, i) => (f(x) ? i : -1)).filter(i => i >= 0);
      if (!idx.length) continue;
      console.log(`\n${name}（${idx.length}戦×${reps}回）\n${'版'.padEnd(14)}${COLS.join('\t')}`);
      const mean = (vi, k) => idx.map(i => r[i][vi].reduce((s, x) => s + x.m[k], 0) / reps);
      versions.forEach((v, vi) => {
        console.log(v.name.padEnd(14) + COLS.map((_, k) => {
          const xs = mean(vi, k), avg = xs.reduce((s, x) => s + x, 0) / xs.length;
          if (!vi) return avg.toFixed(3);
          const b0 = mean(0, k), ds = xs.map((x, i) => x - b0[i]), md = ds.reduce((s, x) => s + x, 0) / ds.length;
          const se = Math.sqrt(ds.reduce((s, x) => s + (x - md) ** 2, 0) / ds.length / ds.length);
          return avg.toFixed(3) + (Math.abs(md) > 1.96 * se ? (md > 0 ? '↑' : '↓') : '=');
        }).join('\t'));
      });
    }
    if (process.env.CASTS) fs.writeFileSync(process.env.CASTS, JSON.stringify(versions.map((v, vi) => { const t = {}; for (const x of r) for (const y of x[vi]) for (const [k, n] of Object.entries(y.casts)) t[k] = (t[k] || 0) + n; return { name: v.name, t }; })));
  }
}
