// 試作：攻撃と足止めを、1つの物差し（有用度）で選ぶ
//
// 物差しは「この先、味方が受ける損失の見込み」（仲間1人の死＝1）。いまの敵を、手ごわいものから順に倒していくと考え、
//   損失 J ＝ Σ（魔物が1ターンに与える損失 ×（倒れるまでのターン − 動けないターン））
// とする。行動の有用度 ＝（いまの J − その行動のあとの J の見込み）− 呪文の回数の値打ち。
// 倒す・削る・止める・封じる・弱らせるは、どれも J を減らす量として同じ単位になる。
// 効き目は呪文のデータ（effect・dice・target・成功率）と魔物の性質から出し、呪文ごとの特例は書かない。
import { diceAvg, R } from './rng.js';
import { SPELLS } from './data.js';
import { resistRate } from './monsters.js';
import { canAct } from './character.js';
import { monsterThreat, meleeOdds, spellHitChance, statPct, BIND_TURNS } from './combat.js';

export const UTILITY = {
  on: false,          // true：有用度で選ぶ／false：これまでの決まりで選ぶ
  swing: 0.1,         // 揺らぎの強さ。いちばん良い行動より、有用度がこの割合だけ低い行動は、選ばれやすさが約0.37倍になる
  mpCost: 0.1,        // 呪文1回の値打ち（仲間1人の死＝1）。残り回数が少ないほど高く見る
  spellShare: 0.5,    // これからのターンに、呪文を使える仲間が攻撃呪文を唱える割合の見積もり
  bindWorth: 0.15,    // 止めることの値打ち（倒せばずっと動けないが、止めるだけでは戦いが長引く）
  sleepKeep: 0.25,    // 眠りはその中でもさらに割り引く（仲間が殴ると覚める）
  horizon: 8,         // 見通す長さの上限（ターン）
};
const avgTurns = (kind) => (BIND_TURNS[kind][0] + BIND_TURNS[kind][1]) / 2;
const SOFT_MELEE = 1.4, STONE_MELEE = 0.4;   // 眠り・麻痺の相手には打撃が約2.4倍、石の相手には約0.6倍（当たりやすさを含む）
const FEAR_TURNS = 1;                        // 怯え：2〜3ターン、半分の確率で動けない ≒ 1行動分
const HEALING = ['heal', 'fullheal', 'cure', 'revive'];

// 標準正規分布の上側確率（ダメージの合計が残りHP以上になる確率に使う）
const upper = (z) => 1 / (1 + Math.exp(1.702 * z));
const killP = (hp, mean, v) => (v > 0 ? upper((hp - 0.5 - mean) / Math.sqrt(v)) : mean >= hp ? 1 : 0);

export function makePlanner(game, B, groups, { usable, affects, mult }) {
  const party = game.party, H = UTILITY.horizon;
  // いまの魔物の見込み。s：残っている確率、h：残りHP、bs・bh：動けないターン（眠り・それ以外）、soft・stone：その状態の確率、sil：呪文封じの確率
  const G = groups.map((g, i) => ({ g, threat: monsterThreat(game, B, g, i), ac: 0, rate: new Map() }));
  const U = [];
  for (const x of G) {
    x.units = x.g.units.filter(u => u.hp > 0).map(u => ({
      x, u, s: 1, h: u.hp, bs: u.asleep || 0, bh: Math.max(u.paralyzed || 0, u.stoned || 0, u.afraid > 0 ? Math.min(FEAR_TURNS, u.afraid / 2) : 0),
      soft: u.asleep > 0 || u.paralyzed > 0 ? 1 : 0, stone: u.stoned > 0 ? 1 : 0, sil: u.silenced ? 1 : 0,
    }));
    U.push(...x.units);
  }
  const resist = (g) => resistRate(g.mon, B.resistCut);
  const spellMean = (c, sp, g) => diceAvg(sp.dice) * (1 + statPct(c.stats.iq)) * (g.mon.flags.spellHalf ? 0.5 : 1);
  const spells = new Map(party.map(c => [c, canAct(c) && !c._silenced ? SPELLS.filter(sp => sp.combat && usable(c, sp)) : []]));

  // パーティが1ターンに、その群れの1体を何HP分削れるか（打撃＋攻撃呪文の見積もり）と、打撃1人分の大きさ
  function power(x, ac = x.ac) {
    let r = x.rate.get(ac);
    if (r) return r;
    const n = x.units.length, cap = x.units.reduce((t, u) => t + u.h, 0) / n;
    let melee = 0, blows = 0, magic = 0;
    party.forEach((c, i) => {
      if (!canAct(c)) return;
      if (i < 3) { const o = meleeOdds(B, c, x.g, ac); melee += o.mean * (1 - o.crit) + o.crit * Math.max(cap, o.mean); blows++; }
      let best = 0;
      for (const sp of spells.get(c)) {
        if (sp.effect !== 'damage' || !affects(sp, x.g)) continue;
        best = Math.max(best, Math.min(cap, spellMean(c, sp, x.g)) * (1 - resist(x.g)) * (sp.target === 'enemy' ? 1 : Math.min(3, n)));
      }
      magic += best * UTILITY.spellShare * (i < 3 ? 0.5 : 1);
    });
    r = { all: Math.max(0.5, melee + magic), melee: melee / Math.max(0.5, melee + magic), blow: blows ? melee / blows : 1 };
    x.rate.set(ac, r);
    return r;
  }

  // 損失の見込み J。減らし方の良い順（1ターンの損失 ÷ 倒すのにかかるターン）に倒すと考える
  const T = [], D = [], order = [];
  function loss() {
    const n = U.length;
    for (let i = 0; i < n; i++) {
      const v = U[i], p = power(v.x);
      T[i] = v.x.threat(v.h, v.sil);
      // 倒すときの余りのダメージのぶん、平均で一撃の半分だけ余計にかかる（残りHPがわずかでも、倒すには1人分の手番が要る）
      D[i] = (v.h + p.blow / 2) / (p.all * (1 + p.melee * (SOFT_MELEE * v.soft * (1 - v.stone) - STONE_MELEE * v.stone)));
      order[i] = i;
    }
    order.length = n;
    order.sort((a, b) => T[b] / D[b] - T[a] / D[a]);
    let t = 0, J = 0;
    for (const i of order) {
      const v = U[i];
      t += v.s * D[i];
      J += v.s * T[i] * Math.max(0, H * (1 - Math.exp(-t / H)) - Math.max(v.bs * UTILITY.sleepKeep, v.bh) * UTILITY.bindWorth);
    }
    return J;
  }

  // 1体への効き目を、重み w（狙われる確率）で見込みに混ぜる
  const KEYS = ['s', 'h', 'bs', 'bh', 'soft', 'stone', 'sil'];
  const kill = (v, p) => { v.s *= 1 - p; };
  const hurt = (v, p, mean, vr, crit = 0) => {   // p：効く確率
    const k = 1 - (1 - killP(v.h, mean, vr)) * (1 - crit);
    v.h = Math.max(1, v.h - p * (1 - k) * Math.min(mean, v.h));
    if (v.bs) { v.bs *= 1 - p; if (!(v.u.paralyzed > 0)) v.soft *= 1 - p; }   // ダメージで眠りは覚める
    kill(v, p * k);
  };
  const bind = (v, kind, p) => {
    const k = kind === 'asleep' ? 'bs' : 'bh';
    v[k] += p * Math.max(0, avgTurns(kind) - v[k]);
    if (kind === 'stoned') v.stone = 1 - (1 - v.stone) * (1 - p); else v.soft = 1 - (1 - v.soft) * (1 - p);
  };
  const scare = (v, p) => { v.bh += p * Math.max(0, FEAR_TURNS - v.bh); };
  function hit(c, sp, v) {
    const g = v.x.g, F = g.mon.flags;
    if (sp.effect === 'debuff' || !affects(sp, g)) return;
    if (sp.effect === 'damage') {
      const m = spellMean(c, sp, g), k = m / diceAvg(sp.dice);
      return hurt(v, 1 - resist(g), m, sp.dice[0] * (sp.dice[1] ** 2 - 1) / 12 * k * k);
    }
    if (sp.effect === 'drain') return hurt(v, 1 - resist(g), v.h / 2, 0);
    const p = spellHitChance(B, sp, c, g);
    switch (sp.effect) {
      case 'sleep': return bind(v, 'asleep', p);
      case 'paralyze': return bind(v, 'paralyzed', p);
      case 'stone': return bind(v, 'stoned', p);
      case 'fear': return scare(v, p);
      case 'silence': v.sil = 1 - (1 - v.sil) * (1 - p); return;
      case 'chaos':   // combat.js の chaosKind と同じ割合
        if (!F.noSleep) bind(v, 'asleep', p * 0.25);
        bind(v, 'paralyzed', p * 0.2);
        v.sil = 1 - (1 - v.sil) * (1 - p * 0.25);
        scare(v, p * 0.22);
        if (!F.noStone) bind(v, 'stoned', p * 0.08);
        return;
      default: return kill(v, p);   // 即死・祓う呪文
    }
  }
  const strike = (o) => (v) => {
    const k = (1 + SOFT_MELEE * v.soft * (1 - v.stone)) * (1 - STONE_MELEE * v.stone);
    hurt(v, 1, o.mean * k, o.var * k * k, o.crit);
  };

  // 行動の候補 { act, on（相手になる魔物）, one（そのうち1体だけか）, f（1体への効き目）, ac（ACを上げる群れと量）}
  const save = (us) => us.map(v => KEYS.map(k => v[k]));
  const restore = (us, m) => us.forEach((v, i) => KEYS.forEach((k, j) => { v[k] = m[i][j]; }));
  function after(a) {
    const m = save(a.on);
    for (const x of a.acOn || []) x.ac += a.ac;
    let J = 0;
    if (a.one) for (const v of a.on) { a.f(v); J += loss() / a.on.length; restore([v], [m[a.on.indexOf(v)]]); }
    else { for (const v of a.on) a.f(v); J = loss(); restore(a.on, m); }
    for (const x of a.acOn || []) x.ac -= a.ac;
    return J;
  }
  // 選んだ行動の見込みを、次の仲間のために残す（1体だけなら、狙われる確率で薄める）
  function commit(a) {
    for (const x of a.acOn || []) x.ac += a.ac;
    const n = a.one ? a.on.length : 1;
    for (const v of a.on) { const m = KEYS.map(k => v[k]); a.f(v); KEYS.forEach((k, j) => { v[k] = m[j] + (v[k] - m[j]) / n; }); }
  }
  // 呪文1回の値打ち：残り回数が少ないほど、レベルが高いほど高い。同じ回数を回復にも使えるなら、その分も高く見る
  function cost(c, sp) {
    const left = c.mp[sp.school][sp.lv - 1];
    const heals = SPELLS.some(o => o.school === sp.school && o.lv === sp.lv && HEALING.includes(o.effect) && usable(c, o));
    return UTILITY.mpCost * mult * (0.4 + 0.1 * sp.lv) * 2 / (1 + left) * (heals ? 1.5 : 1);
  }

  return function choose(c, inFront) {
    const cands = [];
    const live = (x) => x.units.filter(v => v.s > 0.02);
    if (inFront) for (const x of G.slice(0, 2)) if (live(x).length) cands.push({ act: { type: 'fight', group: x.g }, on: live(x), one: true, f: strike(meleeOdds(B, c, x.g, x.ac)), cost: 0 });
    for (const sp of B.surprise === 'party' ? [] : spells.get(c)) {
      const works = (x) => live(x).length && (affects(sp, x.g) || sp.effect === 'debuff' || sp.effect === 'fear');
      if (!['enemy', 'group', 'all'].includes(sp.target) || !G.some(works) || sp.effect === 'unresist') continue;
      const acUp = sp.effect === 'debuff' || sp.effect === 'fear' ? sp.amount : 0;
      const f = (v) => hit(c, sp, v);
      const sets = sp.target === 'all' ? [G.filter(works)] : G.filter(works).map(x => [x]);
      for (const xs of sets) {
        let on = xs.flatMap(live);
        if (sp.target === 'enemy' && sp.effect === 'stone' && on.some(v => !v.u.stoned)) on = on.filter(v => !v.u.stoned);
        cands.push({ act: { type: 'spell', spell: sp.id, target: sp.target === 'all' ? undefined : xs[0].g }, on, one: sp.target === 'enemy', f, ac: acUp, acOn: acUp ? xs : [], cost: cost(c, sp) });
      }
    }
    if (!inFront) cands.push({ act: { type: 'parry' }, on: [], f: () => {}, v: 0 });
    if (!cands.length) return { type: 'parry' };
    const J0 = loss();
    for (const a of cands) if (a.v == null) a.v = J0 - after(a) - a.cost;
    const best = Math.max(...cands.map(a => a.v)), scale = Math.max(1e-6, Math.abs(best)) * Math.max(1e-6, UTILITY.swing);
    let pick = R.weighted(cands, a => Math.exp((a.v - best) / scale));
    if (UTILITY.probe) pick = UTILITY.probe(c, cands, pick, B) || pick;   // 測定用：選んだ行動を差し替える
    commit(pick);
    return pick.act;
  };
}
