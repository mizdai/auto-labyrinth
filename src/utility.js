// 戦闘中の行動（攻撃・足止め・守り・補助・回復）を、1つの物差し（有用度）で選ぶ
//
// 物差しは「この先、味方が受ける損失の見込み」（仲間1人の死＝1）。いまの敵を、手ごわいものから順に倒していくと考え、
//   損失 J ＝ Σ（魔物が1ターンに与える損失 ×（倒れるまでのターン − 動けないターン））
// とする。行動の有用度 ＝（いまの J − その行動のあとの J の見込み）− 呪文の回数の値打ち。
// 倒す・削る・止める・沈黙させる・弱らせるは、どれも J を減らす量として同じ単位になる。
// 守りと回復は、味方の側の見込み（AC・障壁・残りHP・動ける人数）を変えて J を見積もり直す。
// 効き目は呪文のデータ（effect・dice・target・成功率）と魔物の性質から出し、呪文ごとの特例は書かない。
import { diceAvg, R } from './rng.js';
import { SPELLS } from './data.js';
import { resistRate, RESIST_CUT_MAX } from './monsters.js';
import { canAct, isAlive } from './character.js';
import { taste, temperWords } from './temper.js';
import { CHAOS_ODDS, monsterThreat, meleeOdds, spellHitChance, statPct, BIND_TURNS, LOSS_OF, RECOVERY, WARD_MAX, WARD_MIN_GAIN, AC_BUFF_MAX, foeAcRoom, wardAdd, killResist, blowChance, PARRY_AC } from './combat.js';

export const UTILITY = {
  on: true,           // true：有用度で選ぶ／false：もとの決まりで選ぶ（比較用）
  swing: 0.2,         // 揺らぎの強さ。いちばん良い行動より、有用度がこの割合だけ低い行動は、選ばれやすさが約0.37倍になる
  guard: true,        // 守りと補助の呪文も有用度で選ぶ（false：もとの決まり。比較用）
  heal: true,         // 回復と治療の呪文も有用度で選ぶ（false：もとの決まり。比較用）
  cureKeep: 0.3,      // 治した石化・麻痺は、戦いのあとも得になる：その状態の損失のうち、この割合を足す
  mpCost: 0.1,        // 呪文1回の値打ち（仲間1人の死＝1）。残り回数が少ないほど高く見る
  spellShare: 0.5,    // これからのターンに、呪文を使える仲間が攻撃呪文を唱える割合の見積もり
  bindWorth: 0.15,    // 止めることの値打ち（倒せばずっと動けないが、止めるだけでは戦いが長引く）
  sleepKeep: 0.25,    // 眠りはその中でもさらに割り引く（仲間が殴ると覚める）
  misread: 0.4,       // 見立てのずれの大きさ：仲間は、敵のHPと効きにくさを、ずれた数字で見て選ぶ（0：正確。0.4なら、HPはおよそ0.67〜1.49倍、抵抗70%は51〜84%に見えるのがふつう）
  cutoff: 0.5,        // 有用度が、いちばん良い行動のこの割合に届かない行動は選ばない（揺らぎは、残った行動の中だけで働く。0：外さない）
  temper: 1,          // 気質の効きの強さ（0：気質なし、1：temper.js の表のとおり）
  temperAll: null,    // 測定用：全員をこの気質とみなす（temper.js の id）
  parryMin: 0.01,     // 前列が防御を考えるのは、このターンに打撃で倒される見込みが、これ以上減るときだけ（0だと、仲間が倒しきる見込みで打撃の得がなくなった前列が、無傷でも防御してしまう）
  horizon: 8,         // 見通す長さの上限（ターン）
};
// 眠りで休む番の平均：かけたターンは、相手がもう動いたあとのことが半分ほどあるので、続く長さより半ターン短い
const avgTurns = (kind) => (kind === 'asleep' ? 1 / RECOVERY.sleep - 0.5 : (BIND_TURNS[kind][0] + BIND_TURNS[kind][1]) / 2);
const SOFT_MELEE = 1.4, STONE_MELEE = 0.2;   // 眠り・麻痺の相手には打撃が約2.4倍、石の相手には約1.2倍（当たりやすさを含む）
const drainMean = (hp) => Math.max(0, hp - 4.5);   // 〈生命の収奪〉は1d8だけ残して吸い取る
const fearTurns = () => 0.75 / RECOVERY.fear;   // 怯え：半分の確率で動けず、動けてもダメージは半分なので、1ターンにつき0.75行動分。続く長さは平均で数える
// 行動の種類が、気質の好み（temper.js）のどれに当てはまるか。書いていない効果（攻撃・即死・祓う呪文）と打撃は attack
const KIND = {
  sleep: { bind: 1 }, paralyze: { bind: 1 }, stone: { bind: 1 }, silence: { bind: 1 }, fear: { bind: 1 }, debuff: { bind: 0.5 },
  chaos: { attack: 0.5, bind: 0.5 }, ac: { guard: 1 }, ward: { guard: 1 }, haste: { attack: 0.5 }, unresist: {}, heal: { heal: 1 }, fullheal: { heal: 1 }, cure: { heal: 1 },
};
const ATTACK = { attack: 1 }, PARRY = { guard: 1, self: 1 };   // 防御は、自分のための守り
// 気質のログ（temper.js の temperWords）のために、行動を大まかな種類に分ける
const sortOf = (a) => { const k = a.sp ? KIND[a.sp.effect] || ATTACK : ATTACK; return a.act.type === 'parry' ? 'parry' : a.sp?.effect === 'haste' ? 'haste' : ['attack', 'bind', 'guard', 'heal'].find(x => k[x] === 1) || 'other'; };
const NOTE_ODDS = 3;   // 気質のログを出す、選ばれる見込みの増え方
const temperOf = (c) => UTILITY.temperAll || c.temper;
// 見立て：仲間が、その種類の魔物を実際よりどれだけタフに（hp：倍率）、どれだけ呪文の効きにくい相手に（tough：ロジットのずれ）見ているか。
// 戦闘のあいだは変わらず、レベルや気質にもよらない。残りHPの割合（無傷か瀕死か）や、まったく効かない・抵抗のない相手は見誤らない
const clip = (z) => Math.max(-2, Math.min(2, z));
const gauss = () => clip(Math.sqrt(-2 * Math.log(1 - R.next())) * Math.cos(2 * Math.PI * R.next()));
function sightOf(B, c, mon) {
  const k = `${c.id}:${mon.id}`, all = B.sight ||= new Map();
  if (!all.has(k)) all.set(k, { hp: gauss(), tough: gauss() });
  const z = all.get(k);
  return { hp: Math.exp(z.hp * UTILITY.misread), tough: z.tough * UTILITY.misread * 2 };
}
const blur = (p, d) => (d && p > 0 && p < 1 ? 1 / (1 + (1 - p) / p * Math.exp(-d)) : p);   // 確率 p を、ロジットで d だけずらす
const HEALING = ['heal', 'fullheal', 'cure', 'revive'];

// 標準正規分布の上側確率（ダメージの合計が残りHP以上になる確率に使う）
const upper = (z) => 1 / (1 + Math.exp(1.702 * z));
const killP = (hp, mean, v) => (v > 0 ? upper((hp - 0.5 - mean) / Math.sqrt(v)) : mean >= hp ? 1 : 0);

export function makePlanner(game, B, groups, { usable, affects, mult }) {
  const party = game.party, H = UTILITY.horizon;
  // いまの魔物の見込み。s：残っている確率、h：残りHP、bs・bh：動けないターン（眠り・それ以外）、soft・stone：その状態の確率、sil：沈黙の確率
  // 味方の側の見込み。守りや回復の呪文は、ここを変えて損失を見積もり直す。up：治って動けるようになる仲間
  let V = { partyAC: B.partyAC, ward: B.ward || 0, resistCut: B.resistCut || 0, hp: new Map(party.map(c => [c, c.hp])), ac: new Map(party.map(c => [c, c._acBuff || 0])), haste: new Map(party.map(c => [c, c._haste || 0])), up: new Set() };
  const able = (c) => canAct(c) || V.up.has(c);
  const G = groups.map((g, i) => ({ g, i, threat: monsterThreat(game, B, g, i, V), ac: 0, rate: new Map() }));
  const U = [];
  for (const x of G) {
    x.units = x.g.units.filter(u => u.hp > 0).map(u => ({
      x, u, s: 1, h: u.hp, bs: u.asleep ? 1 / RECOVERY.sleep : 0, bh: Math.max(u.paralyzed || 0, u.stoned || 0, u.afraid ? fearTurns() : 0),
      soft: u.asleep > 0 || u.paralyzed > 0 ? 1 : 0, stone: u.stoned > 0 ? 1 : 0, sil: u.silenced ? 1 : 0,
    }));
    U.push(...x.units);
  }
  // いま選んでいる仲間の見立て（群れごと）。null なら実際のとおり
  let sight = null;
  const resist = (g) => blur(resistRate(g.mon, V.resistCut), sight ? sight.get(g).tough : 0);
  const chance = (c, sp, g) => blur(spellHitChance(V, sp, c, g), sight ? -sight.get(g).tough : 0);
  function seeAs(c) {
    if (sight) for (const v of U) v.h /= sight.get(v.x.g).hp;
    sight = c && UTILITY.misread ? new Map(G.map(x => [x.g, sightOf(B, c, x.g.mon)])) : null;
    if (sight) for (const v of U) v.h *= sight.get(v.x.g).hp;
    for (const x of G) x.rate = new Map();
  }
  const spellMean = (c, sp, g) => diceAvg(sp.dice) * (1 + statPct(c.stats.iq)) * (g.mon.flags.spellHalf ? 0.5 : 1);
  const spells = new Map(party.map(c => [c, canAct(c) && !c._silenced ? SPELLS.filter(sp => sp.combat && usable(c, sp)) : []]));

  // パーティが1ターンに、その群れの1体を何HP分削れるか（打撃＋攻撃呪文の見積もり）と、打撃1人分の大きさ
  function power(x, ac = x.ac) {
    let r = x.rate.get(ac);
    if (r) return r;
    const n = x.units.length, cap = x.units.reduce((t, u) => t + u.h, 0) / n;
    let melee = 0, blows = 0, magic = 0;
    party.forEach((c, i) => {
      if (!able(c)) return;
      if (i < 3) { const o = meleeOdds(B, c, x.g, ac, V.haste.get(c)); melee += o.mean * (1 - o.crit) + o.crit * Math.max(cap, o.mean); blows++; }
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
      D[i] = (v.h + p.blow / 2) / (p.all * (1 + p.melee * (SOFT_MELEE * v.soft * (1 - v.stone) + STONE_MELEE * v.stone)));
      order[i] = i;
    }
    order.length = n;
    order.sort((a, b) => T[b] / D[b] - T[a] / D[a]);
    let t = 0, J = 0;
    for (const i of order) {
      const v = U[i];
      t += v.s * D[i];
      const E = H * (1 - Math.exp(-t / H));
      // 沈黙はターンの終わりごとに解けうるので、見通すあいだのうち、沈黙している見込みの割合だけ効くと数える
      const sealed = v.sil ? v.x.threat(v.h, v.sil * Math.min(1, (1 - (1 - RECOVERY.silence) ** t) / RECOVERY.silence / E)) : T[i];
      J += v.s * sealed * Math.max(0, E - Math.max(v.bs * UTILITY.sleepKeep, v.bh) * UTILITY.bindWorth);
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
  const scare = (v, p) => { v.bh += p * Math.max(0, fearTurns() - v.bh); };
  function hit(c, sp, v) {
    const g = v.x.g, F = g.mon.flags;
    if (sp.effect === 'debuff' || !affects(sp, g)) return;
    const burn = (p) => {
      const m = spellMean(c, sp, g), k = m / diceAvg(sp.dice);
      hurt(v, p, m, sp.dice[0] * (sp.dice[1] ** 2 - 1) / 12 * k * k);
    };
    if (sp.effect === 'damage') return burn(1 - resist(g));
    if (sp.effect === 'drain') return hurt(v, 1 - resist(g), drainMean(v.h), 0);
    const p = chance(c, sp, g);
    switch (sp.effect) {
      case 'sleep': return bind(v, 'asleep', p);
      case 'paralyze': return bind(v, 'paralyzed', p);
      case 'stone': return bind(v, 'stoned', p);
      case 'fear': return scare(v, p);
      case 'silence': v.sil = 1 - (1 - v.sil) * (1 - p); return;
      case 'chaos': {
        const o = CHAOS_ODDS;
        burn(p * o.damage);
        kill(v, p * o.dead * (1 - killResist(g.mon)));
        if (!F.noSleep) bind(v, 'asleep', p * o.asleep);
        bind(v, 'paralyzed', p * o.paralyzed);
        v.sil = 1 - (1 - v.sil) * (1 - p * o.silenced);
        scare(v, p * o.afraid);
        if (!F.noStone) bind(v, 'stoned', p * o.stoned);
        return;
      }
      default: return kill(v, p);   // 即死・祓う呪文
    }
  }
  const strike = (o) => (v) => {
    const k = (1 + SOFT_MELEE * v.soft * (1 - v.stone)) * (1 + STONE_MELEE * v.stone);
    hurt(v, 1, o.mean * k, o.var * k * k, o.crit);
  };

  // 行動の候補 { act, on（相手になる魔物）, one（そのうち1体だけか）, f（1体への効き目）, acOn（ACを上げる [群れ, 量]）}
  const save = (us) => us.map(v => KEYS.map(k => v[k]));
  const restore = (us, m) => us.forEach((v, i) => KEYS.forEach((k, j) => { v[k] = m[i][j]; }));
  function after(a) {
    const m = save(a.on);
    for (const [x, d] of a.acOn || []) x.ac += d;
    let J = 0;
    const s0 = a.on.reduce((t, v) => t + v.s, 0);
    let s1 = 0;
    if (a.one) for (const v of a.on) { a.f(v); J += loss() / a.on.length; s1 += v.s; restore([v], [m[a.on.indexOf(v)]]); }
    else { for (const v of a.on) a.f(v); J = loss(); s1 = a.on.reduce((t, v) => t + v.s, 0); restore(a.on, m); }
    a.finish = s0 > 0 ? 1 - s1 / s0 : 0;   // 仕留められる見込み
    for (const [x, d] of a.acOn || []) x.ac -= d;
    return J;
  }
  // 選んだ行動の見込みを、次の仲間のために残す（1体だけなら、狙われる確率で薄める）
  function commit(a) {
    for (const [x, d] of a.acOn || []) x.ac += d;
    const n = a.one ? a.on.length : 1;
    for (const v of a.on) { const m = KEYS.map(k => v[k]); a.f(v); KEYS.forEach((k, j) => { v[k] = m[j] + (v[k] - m[j]) / n; }); }
  }
  // 味方の側の見込みを、W に替える
  function lookAs(W) {
    V = W;
    for (const x of G) { x.threat = monsterThreat(game, B, x.g, x.i, V); x.rate = new Map(); }
  }
  // 守り・補助・回復の呪文のあとの、味方の側の見込み（役に立たなければ null）。keep：戦いのあとも残る得
  function helped(c, sp, t) {
    const W = { ...V, keep: 0 };
    switch (sp.effect) {
      case 'ac':
        if (sp.target === 'party') {   // 上限に届くまで。打撃を受ける前列の誰も固くならないなら、唱えない
          if (!party.slice(0, 3).some(a => isAlive(a) && V.partyAC + V.ac.get(a) < AC_BUFF_MAX)) return null;
          W.partyAC = Math.min(AC_BUFF_MAX, V.partyAC + sp.amount);
          W.ac = new Map([...V.ac].map(([a, v]) => [a, Math.min(v, AC_BUFF_MAX - W.partyAC)]));
        } else {
          const room = AC_BUFF_MAX - V.partyAC - V.ac.get(t);
          if (V.ac.get(t) > 0 || room <= 0) return null;   // 1人の守りの呪文は、同じ仲間に重ねない
          W.ac = new Map(V.ac).set(t, Math.min(sp.amount, room));
        }
        return W;
      case 'haste':
        if (V.haste.get(t) > 0) return null;   // 重ならない
        W.haste = new Map(V.haste).set(t, sp.amount);
        return W;
      case 'ward':
        W.ward = Math.min(WARD_MAX, V.ward + wardAdd(c));
        return W.ward - V.ward >= WARD_MIN_GAIN - 1e-9 ? W : null;
      case 'unresist':
        if (V.resistCut >= RESIST_CUT_MAX || !G.some(x => x.g.mon.flags.resist)) return null;
        W.resistCut++;
        return W;
      case 'heal': case 'fullheal': case 'cure': {
        W.hp = new Map(V.hp);
        let ok = false;
        for (const a of sp.target === 'party' ? party.filter(isAlive) : [t]) {
          const up = sp.effect === 'cure' ? 0 : sp.effect === 'fullheal' ? Infinity : diceAvg(sp.dice);
          const h = Math.min(a.maxhp, V.hp.get(a) + up);
          if (h > V.hp.get(a)) { W.hp.set(a, h); ok = true; }
          const cures = sp.effect === 'fullheal' ? ['stoned', 'paralyzed'] : sp.cures || [];
          if (cures.includes(a.status) && !V.up.has(a)) {
            W.up = new Set(V.up).add(a); ok = true;
            W.keep = UTILITY.cureKeep * (a.status === 'stoned' ? LOSS_OF.stone : LOSS_OF.paralyze);
          }
        }
        return ok ? W : null;
      }
      default: return null;
    }
  }
  // 吸い取ったHPで、術者が癒える見込み（傷がなければ null）
  function drained(c, g, on) {
    const gain = Math.min(c.maxhp - V.hp.get(c), (1 - resist(g)) * on.reduce((s, v) => s + drainMean(v.h), 0) / on.length);
    return gain > 0 ? { ...V, hp: new Map(V.hp).set(c, V.hp.get(c) + gain) } : null;
  }
  // 味方1人への呪文の相手：癒やすなら傷の深い3人、治すなら動けない仲間、守るなら前列
  function alliesFor(sp, c) {
    if (sp.target === 'self') return [c];
    if (sp.target !== 'ally') return [null];
    const alive = party.filter(isAlive);
    if (sp.effect === 'ac') return party.slice(0, 3).filter(isAlive);
    if (sp.effect === 'haste') return party.slice(0, 3).filter(able);   // 打撃の届く、動ける仲間
    const sick = alive.filter(t => t.status === 'stoned' || t.status === 'paralyzed');
    if (sp.effect === 'cure') return sick;
    const hurt = alive.filter(t => V.hp.get(t) < t.maxhp * 0.8).sort((a, b) => V.hp.get(a) / a.maxhp - V.hp.get(b) / b.maxhp).slice(0, 3);
    // 自分を大事にする気質なら、もっと傷の深い仲間が3人いても、自分も候補に入れる
    if (V.hp.get(c) < c.maxhp * 0.8 && !hurt.includes(c) && taste(temperOf(c), { self: 1 }, UTILITY.temper) > 1) hurt.push(c);
    return sp.effect === 'fullheal' ? [...new Set([...hurt, ...sick])] : hurt;
  }
  // このターンに、前列の c が打撃で倒される見込み。ac：防御で下がるAC
  // 1打で倒れる確率と、何打も受けた合計で倒れる確率（1打でも当たる確率 × 当たったときの合計で倒れる確率）の、大きいほう
  function fallChance(c, ac) {
    const n = party.slice(0, 3).filter(isAlive).length, hp = V.hp.get(c), buff = V.partyAC + V.ac.get(c) + ac;
    let safe = 1, none = 1, mean = 0, vr = 0;
    for (const v of U) {
      if (v.x.i > 1) continue;   // 打撃が届くのは、前の2グループだけ
      const m = v.x.g.mon, q = blowChance(m, c, buff) * v.s * Math.max(0, 1 - v.bs - v.bh) / n;   // 当たって、しかも c が狙われる確率
      for (const a of m.atk) {
        const d = diceAvg(a), dv = a[0] * (a[1] ** 2 - 1) / 12;
        safe *= 1 - q * killP(hp, d, dv); none *= 1 - q;
        mean += q * d; vr += q * (dv + d * d) - (q * d) ** 2;
      }
    }
    const any = 1 - none;
    if (!(any > 0)) return 0;
    return Math.max(1 - safe, any * killP(hp, mean / any, (vr + mean * mean) / any - (mean / any) ** 2));
  }
  // 呪文1回の値打ち：残り回数が少ないほど、レベルが高いほど高い。同じ回数を回復にも使えるなら、その分も高く見る
  function cost(c, sp) {
    const left = c.mp[sp.school][sp.lv - 1];
    const heals = !HEALING.includes(sp.effect) && SPELLS.some(o => o.school === sp.school && o.lv === sp.lv && HEALING.includes(o.effect) && usable(c, o));
    return UTILITY.mpCost * mult * (0.4 + 0.1 * sp.lv) * 2 / (1 + left) * (heals ? 1.5 : 1);
  }

  // 呪文が、その相手に狙いどおり効く確率（打撃や守りは1とみなす）。〈災厄の嵐〉は、大ダメージが出る確率
  function sureness(c, sp, g) {
    if (!affects(sp, g)) return 1;   // AC を上げるだけの相手
    if (sp.effect === 'damage' || sp.effect === 'drain') return 1 - resist(g);
    return chance(c, sp, g) * (sp.effect === 'chaos' ? CHAOS_ODDS.damage : 1);
  }
  // 気質の好みを、得（gain）に掛ける。損になる行動は、好みでも得にはならない
  function flavor(c, cands) {
    if (!UTILITY.temper) return;
    const top = Math.max(1e-9, ...U.map(v => v.t));
    const each = (a, f) => a.on.reduce((s, v) => s + f(v), 0) / a.on.length;
    const mine = cands.filter(a => a.gain > 0);
    for (const a of mine) {
      a.sure = a.sp && a.on.length ? each(a, v => sureness(c, a.sp, v.x.g)) : 1;
      a.prize = a.gain / Math.max(0.05, a.sure);   // 当たったときの得
    }
    const prize = Math.max(...mine.map(a => a.prize));
    for (const a of mine) {
      if (a.act.type === 'parry') { a.plain = a.gain; a.fit = PARRY; a.gain *= taste(temperOf(c), PARRY, UTILITY.temper); continue; }
      const f = { ...(a.sp ? KIND[a.sp.effect] || ATTACK : ATTACK) };
      if (a.on.length) {
        f.gamble = (1 - a.sure) * a.prize / prize;
        f.finish = a.finish;
        f.danger = each(a, v => v.t) / top;
        if (a.W) f.self = 0.5;   // 吸い取って、自分も癒える
      } else if (a.act.target) f[a.act.target === c ? 'self' : 'ally'] = 1;
      else if (a.sp.target === 'self') f.self = 1;
      else f.self = f.ally = 0.5;
      a.plain = a.gain;   // 気質を掛ける前の得と、好みへの当てはまり（気質のログに使う）
      a.fit = f;
      a.gain *= taste(temperOf(c), f, UTILITY.temper);
    }
  }

  // それぞれの行動の選ばれやすさ（null：候補から外す）。val：行動の値打ちの見方
  function odds(cands, val) {
    const vs = cands.map(val), best = Math.max(...vs), gainful = (UTILITY.guard || UTILITY.heal) && best > 0;
    const scale = Math.max(1e-6, Math.abs(best)) * Math.max(1e-6, UTILITY.swing);
    return vs.map((v, i) => {
      // 損になる行動は、ほかに得な行動があれば候補から外す（候補が多いと、少しずつでも選ばれてしまうため）
      if (gainful && v <= 0 && cands[i].act.type === 'spell') return null;
      // 明らかに劣る行動は外し、ある程度理にかなった行動の中でだけ揺らがせる
      if (best > 0 && v < best * UTILITY.cutoff) return null;
      return Math.exp((v - best) / scale);
    });
  }
  // 気質がなければ別の手が一番で、選んだ手の選ばれる見込みも、気質のせいで NOTE_ODDS 倍以上になっていたときの、ログの文（それ以外は null）。
  // ただの揺らぎで選んだ手を、気質のせいにしないため。乱数は引かず、選び方にも触れない
  function temperNote(c, cands, pick, now) {
    if (!UTILITY.temper) return null;
    const plain = (a) => (a.plain == null ? a.v : a.plain - a.cost);
    const first = cands.reduce((x, a) => (plain(a) > plain(x) ? a : x));
    if (first === pick) return null;
    const share = (w) => w[cands.indexOf(pick)] / w.reduce((t, x) => t + x, 0);
    if (share(now) < share(odds(cands, plain)) * NOTE_ODDS) return null;
    const look = (a) => ({ sort: sortOf(a), fit: a.fit || {}, sure: a.sure ?? 1, finish: a.finish || 0 });
    return temperWords(temperOf(c), look(pick), look(first));
  }

  return function choose(c, inFront) {
    seeAs(c);
    const cands = [];
    const live = (x) => x.units.filter(v => v.s > 0.02);
    if (inFront) for (const x of G.slice(0, 2)) if (live(x).length) cands.push({ act: { type: 'fight', group: x.g }, on: live(x), one: true, f: strike(meleeOdds(B, c, x.g, x.ac, V.haste.get(c))), cost: 0 });
    for (const sp of B.surprise === 'party' ? [] : spells.get(c)) {
      // ACを上げる呪文：上限まであと何上げられるか（同じターンに仲間が上げる分も含めて数える）
      const acUp = (x) => (sp.effect === 'debuff' || sp.effect === 'fear' ? Math.min(sp.amount, Math.max(0, foeAcRoom(x.g) - x.ac)) : 0);
      const works = (x) => live(x).length && (affects(sp, x.g) || acUp(x) > 0);
      if (!['enemy', 'group', 'all'].includes(sp.target) || !G.some(works) || sp.effect === 'unresist') continue;
      const f = (v) => hit(c, sp, v);
      const sets = sp.target === 'all' ? [G.filter(works)] : G.filter(works).map(x => [x]);
      for (const xs of sets) {
        let on = xs.flatMap(live);
        if (sp.target === 'enemy' && sp.effect === 'stone' && on.some(v => !v.u.stoned)) on = on.filter(v => !v.u.stoned);
        cands.push({ sp, act: { type: 'spell', spell: sp.id, target: sp.target === 'all' ? undefined : xs[0].g }, on, one: sp.target === 'enemy', f, acOn: xs.map(x => [x, acUp(x)]).filter(([, d]) => d > 0), W: sp.effect === 'drain' ? drained(c, xs[0].g, on) : null, cost: cost(c, sp) });
      }
    }
    if (B.surprise !== 'party') for (const sp of spells.get(c)) if (HEALING.includes(sp.effect) ? UTILITY.heal : UTILITY.guard) for (const t of alliesFor(sp, c)) {
      const W = helped(c, sp, t);
      if (W) cands.push({ sp, act: { type: 'spell', spell: sp.id, target: t || undefined }, on: [], f: () => {}, W, cost: cost(c, sp) });
    }
    if (!inFront) cands.push({ act: { type: 'parry' }, on: [], f: () => {}, v: 0 });
    else if (B.surprise !== 'party') {   // 前列の防御：このターンに打撃で倒される見込みが減る分だけ、得になる（浅い傷なら、ほぼ0）
      const gain = fallChance(c, 0) - fallChance(c, PARRY_AC);
      if (gain >= UTILITY.parryMin) cands.push({ act: { type: 'parry' }, on: [], f: () => {}, gain, cost: 0 });
    }
    if (!cands.length) { seeAs(null); return { type: 'none' }; }   // 選べるものがなければ、ai.js の決まりに任せる
    const J0 = loss();
    U.forEach((v, i) => { v.t = T[i]; });
    const V0 = V;
    for (const a of cands) {
      if (a.v != null || a.gain != null) continue;
      if (a.W) lookAs(a.W);
      a.gain = J0 - after(a) + (a.W?.keep || 0);
      if (a.W) lookAs(V0);
    }
    flavor(c, cands);
    for (const a of cands) a.v ??= a.gain - a.cost;
    const w = odds(cands, a => a.v);
    cands.forEach((a, i) => { a.w = w[i]; });
    let pick = R.weighted(cands.filter(a => a.w !== null), a => a.w);
    if (UTILITY.probe) pick = UTILITY.probe(c, cands, pick, B) || pick;   // 測定用：選んだ行動を差し替える
    const note = temperNote(c, cands, pick, w);
    if (note) pick.act.note = note;
    seeAs(null);   // 行動の結果は、実際のとおりに見込む
    if (pick.W) lookAs(pick.W);
    commit(pick);
    return pick.act;
  };
}
