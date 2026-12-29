// 通しプレイで、いまの決まりと有用度（src/utility.js）の難しさを比べる
// 使い方：node tools/playcmp.mjs <出力.jsonl> <開始seed> <seed数> '<版のJSON配列>'（1周ごとに1行を書き足す。書いてある周は飛ばす）
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { UTILITY } from '../src/utility.js';
if (!isMainThread) {
  const DEF = { ...UTILITY };
  parentPort.on('message', ({ v, seed }) => {
    Object.assign(UTILITY, DEF, v);
    R.s = seed;
    const g = Game.newGame({}, seed * 31 + 7), casts = {}, n = { dead: 0, stoned: 0, paralyzed: 0, bossTry: 0 }, wipesAt = {}, party = new Set();
    const log = g.log.bind(g);
    g.log = (t, kind, ...r) => {
      for (const c of g.party) party.add(c.id);
      if (/(は|！.+は)死んだ…|は毒で力尽きた/.test(t)) n.dead++;
      if (/は石になった！/.test(t)) n.stoned++;
      if (/は麻痺した！/.test(t)) n.paralyzed++;
      if (g.battle && g.battle.round > 0) {
        const m = kind === 'spell' ? /^(.+?)は〈(.+?)〉/.exec(t) : /^(.+?)は.+を攻撃。/.exec(t), c = m && g.party.find(x => x.name === m[1]);
        if (c && (kind === 'spell' || kind !== 'bad')) { const k = `${c.cls}:${kind === 'spell' ? m[2] : '打撃'}`; casts[k] = (casts[k] || 0) + 1; }
      }
      return log(t, kind, ...r);
    };
    const it = g.run(); let t = 0, w = 0;
    let last = null;
    for (; t < 120000 && !g.cleared; t++) { it.next(); if (g.battle && g.battle !== last) { last = g.battle; if (last.boss) n.bossTry++; } if (g.stats.wipes > w) { w = g.stats.wipes; wipesAt[n.floor || g.floor] = (wipesAt[n.floor || g.floor] || 0) + 1; } if (g.floor) n.floor = g.floor; }
    parentPort.postMessage({ name: v.name, seed, cleared: g.cleared, t, wipes: g.stats.wipes, lost: g.stats.deaths, battles: g.stats.battles, trips: g.stats.trips, members: party.size, ...n, wipesAt, casts });
  });
} else {
  const [out, s0, cnt, vs] = process.argv.slice(2), versions = JSON.parse(vs);
  const have = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map(l => { const d = JSON.parse(l); return d.name + ':' + d.seed; }) : []);
  const jobs = [];
  for (let s = +s0; s < +s0 + +cnt; s++) for (const v of versions) if (!have.has(v.name + ':' + s)) jobs.push({ v, seed: s });
  for (let i = 0; i < 4; i++) {
    const w = new Worker(new URL(import.meta.url));
    const next = () => { const j = jobs.shift(); if (j) w.postMessage(j); else w.terminate(); };
    w.on('message', r => { fs.appendFileSync(out, JSON.stringify(r) + '\n'); next(); });
    w.on('error', e => { throw e; });
    next();
  }
}
