// AI：プレイヤーの代わりにすべての判断を行う
import { SPELLS, SPELL_BY_ID, TEMPLE_COST } from './data.js';
import { resistRate, RESIST_CUT_MAX } from './monsters.js';
import { ITEMS, BAG_MAX } from './items.js';
import { R, diceAvg } from './rng.js';
import { canEquip, isAlive, isHealthy, canAct, canCast, mpRatio, maxSlots, restarts } from './character.js';
import { UTILITY, makePlanner } from './utility.js';
import { enemyPressure, WARD_MAX, WARD_MIN_GAIN, meleeYield, spellHitChance, acRoom } from './combat.js';

// 方針ごとのパラメータ
export const POLICIES = {
  careful: { name: '慎重', retreatHp: 0.6, levelMargin: 2, spellThreshold: 0.5, runDanger: 1.4 },
  normal:  { name: '普通', retreatHp: 0.45, levelMargin: 0, spellThreshold: 0.8, runDanger: 2.0 },
  bold:    { name: '強気', retreatHp: 0.3, levelMargin: -2, spellThreshold: 1.2, runDanger: 3.5 },
};
export const SPELL_USE = {
  save: { name: '温存', mult: 1.6 },
  normal: { name: '普通', mult: 1.0 },
  full: { name: '全力', mult: 0.4 },
};

// 瀕死：HPがこの割合を下回る仲間。戦闘中の薬と回復、野営の薬、帰還の判断で使う。パーティ欄の数字が赤になる境目も同じ
export const DYING_HP = 0.25;
export const policy = (game) => POLICIES[game.settings.policy] || POLICIES.normal;
const liveUnits = (g) => g.units.filter(u => u.hp > 0);

function groupThreat(g) {
  const m = g.mon;
  let t = m.lv * 1.2;
  if (m.flags.breath) t *= 1.6;
  if (m.flags.mage || m.flags.priest) t *= 1.3 + Math.max(m.flags.mage || 0, m.flags.priest || 0) * 0.1;
  if (m.flags.drain || m.flags.stone || m.flags.paralyze || m.flags.crit) t *= 1.4;
  return t * liveUnits(g).reduce((s, u) => s + u.hp / u.max, 0);
}
export function danger(game, B) {
  const threat = B.groups.reduce((s, g) => s + groupThreat(g), 0);
  const power = game.party.filter(canAct).reduce((s, c) => s + c.level * (c.hp / c.maxhp), 0) + 1;
  return threat / power;
}

// 呪文の使いどころを決める危険度。Lvで見た危険度と、敵の攻撃力（1ターンに失うHPの割合の見積もり）で見た危険度の、高いほうを使う。
// 高いほうを取るので、攻撃の弱い敵が相手のときの節約は変わらない。逃走と回復の判断は、これまでどおり danger で決める
const PRESSURE_K = 4;   // 1ターンに残りHPの2割を失う見込みで、危険度0.8（「普通」が呪文を使い始める値）にあたる
const spellDanger = (game, B, dg) => Math.max(dg, enemyPressure(game, B) * PRESSURE_K);

const HEALS = ['iyashi', 'naoshi', 'ooiyashi', 'kaifuku'].map(id => SPELL_BY_ID[id]);
// ---- 帰還の呪文（〈帰還の祈り〉・〈転移の門〉）の温存 ----
// どちらもレベル6で、同じレベル6の呪文（〈生命の恩寵〉・〈業火〉）と回数を共有している。
// 迷宮の中では、パーティ全体で帰還の呪文を最低1回分残す。非常時と城下町では温存しない。
let reserveCtx = null;   // { game, emergency }
function returnSlots(game) {
  let n = 0;
  for (const m of game.party) {
    if (!canAct(m)) continue;
    const ms = maxSlots(m);
    if (ms.priest[5] > 0) n += m.mp.priest[5];   // 〈帰還の祈り〉
    if (ms.mage[5] > 0) n += m.mp.mage[5];       // 〈転移の門〉
  }
  return n;
}
function reserveOK(c, sp) {
  const ctx = reserveCtx;
  if (!ctx || ctx.emergency || ctx.game.location !== 'dungeon') return true;
  if (sp.lv !== 6 || sp.effect === 'return') return true;
  const total = returnSlots(ctx.game);
  if (total === 0) return true;                  // そもそも唱えられる人がいない
  return total - 1 >= 1;                         // 唱えたあとも1回分残るなら使ってよい
}
const usable = (c, sp) => canCast(c, sp) && reserveOK(c, sp);

export function bestHeal(c, need) {
  let best = null;
  for (const sp of HEALS) {
    if (!usable(c, sp)) continue;
    const amount = sp.effect === 'fullheal' ? 999 : diceAvg(sp.dice);
    if (!best) { best = sp; continue; }
    const bestAmt = best.effect === 'fullheal' ? 999 : diceAvg(best.dice);
    // 必要量を満たす最小の呪文、満たせなければ最大の呪文
    if (bestAmt < need ? amount > bestAmt : (amount >= need && amount < bestAmt)) best = sp;
  }
  return best;
}

// 無効率の判定を受ける呪文（攻撃・即死・石化・亡者祓い・行動阻害）で、その敵に効く見込みがあるか
export function affects(s, g) {
  if (!s.combat) return false;
  const f = g.mon.flags;
  switch (s.effect) {
    case 'damage': return !s.only || !!f.undead;
    case 'silence': return !!(f.mage || f.priest) && liveUnits(g).some(u => !u.silenced);
    case 'sleep': return !f.boss && !f.noSleep;
    case 'stone': return !f.boss && !f.noStone;
    case 'death': return !f.boss && g.mon.lv <= s.maxLv;
    case 'dispel': return !f.boss && !!f.undead;
    case 'banish': return !f.boss && g.mon.type === 'demon';
    case 'paralyze': case 'fear': case 'deathOne': case 'deathGroup': case 'deathAll': case 'chaos': case 'drain': return !f.boss;
    default: return false;
  }
}
function damageSpells(c, kinds) {
  return SPELLS.filter(s => s.effect === 'damage' && !s.only && kinds.includes(s.target) && usable(c, s));
}

// 1体を石にして止める呪文の代わりに、打撃を選ぶ確率。打撃で削れるHPの割合と、呪文が効く確率（止めても倒したことにはならないので、重みは半分）の比で決める
const STONE_WORTH = 0.5;
export function strikeChance(B, c, g, units, sp) {
  const hit = units.reduce((t, u) => t + meleeYield(B, c, g, u), 0) / units.length;
  return hit / (hit + spellHitChance(B, sp, c, g) * STONE_WORTH);
}

// 早期撤退を選ぶ確率。動ける仲間が3分の2以下、または複数グループを相手に高位の範囲攻撃を使い切っているときは、危険度を1.2倍に見る
const BIG_SPELLS = ['raimei', 'gouka', 'metsubou', 'tenbatsu'].map(id => SPELL_BY_ID[id]);
function earlyRunChance(party, groups, dg) {
  const able = party.filter(canAct);
  const few = able.length <= party.length * 2 / 3;
  const dry = groups.length >= 2 && BIG_SPELLS.some(sp => able.some(c => knowsSpell(c, sp)))
    && !BIG_SPELLS.some(sp => able.some(c => usable(c, sp)));
  const d = dg * (few || dry ? 1.2 : 1);
  return Math.min(0.4, Math.max(0, 0.2 * (d - 2)));
}

// 逃げると決めたときに、仲間ごとの行動の代わりに返す（逃走はパーティ全体の行動）
export const RUN = 'run';

// 戦闘中の行動選択
function chooseActionsInner(game, B) {
  const party = game.party;
  const P = policy(game);
  const useMult = B.noRun ? SPELL_USE.full.mult : (SPELL_USE[game.settings.spellUse] || SPELL_USE.normal).mult;
  const dg = danger(game, B);
  const acts = new Map();
  const groups = B.groups.filter(g => liveUnits(g).length);
  if (!groups.length) return acts;
  const avgHp = party.filter(isAlive).reduce((s, c) => s + c.hp / c.maxhp, 0) / Math.max(1, party.filter(isAlive).length);

  // 逃走判断。動けない仲間（死亡・灰・石化・麻痺。戦闘の前からの分も含む）は、HP 0%として平均に入れる
  // （HPの残った動けない仲間をそのまま数えると、戦えるのが1人だけでも「まだ戦える」と見てしまう）。眠りはすぐ覚めるので、HPどおりに数える
  const runHp = party.reduce((s, c) => s + (isHealthy(c) ? c.hp / c.maxhp : 0), 0) / Math.max(1, party.length);
  const tired = game.mode === 'return' ? 0.7 : 1;
  if (!B.noRun && ((dg > P.runDanger * tired && runHp < 0.5) || (dg > 0.8 && runHp < 0.3))) {
    if (party.some(canAct)) return RUN;
  }
  // 早期撤退：手ごわい相手なら、傷つく前でも退くことがある。
  // 味方が動ける最初のターンに一度だけ決める（強敵に挑む機会を残すため、確率は最大40%）。
  // 不意打ちのターンも同じ。ここを飛ばすと、先制で攻撃したあと、傷もないのに次のターンで逃げ出すことになる
  // 退くと決めたら、回り込まれても次のターンにまた逃げる。相手が手ごわくなくなったら（早期撤退の確率が0になったら）戦いに戻り、もう早期撤退はしない
  if (!B.noRun && (!B.earlyChecked || B.leaving)) {
    const p = earlyRunChance(party, groups, dg);
    B.leaving = p > 0 && party.some(canAct) && (B.leaving || R.chance(p));
    B.earlyChecked = true;
    if (B.leaving) return RUN;
  }

  const healTargets = new Set();
  // 呪文を使い始める危険度。この戦闘で仲間が倒れたか、平均HPが6割を切ったら半分に下げる。
  // 打撃の効きにくい（半減する）敵がいるときも、危険度の見積もりに硬さが入っていないぶん下げる
  const crisis = avgHp < 0.6 || party.some(c => !isAlive(c) && B.aliveAtStart.includes(c.id));
  const spellBar = P.spellThreshold * useMult * (crisis ? 0.5 : 1) / (groups.some(g => g.mon.flags.physHalf) ? 1.5 : 1);
  const sdg = spellDanger(game, B, dg);
  const gate = sdg >= spellBar || B.boss || groups.reduce((s, g) => s + liveUnits(g).length, 0) >= 5 && sdg >= spellBar * 0.5;
  const strongest = [...groups].sort((a, b) => groupThreat(b) - groupThreat(a))[0];
  let buffed = B.partyAC > (B.baseAC || 0) || !party.slice(0, 3).some(c => isAlive(c) && acRoom(B, c) > 0);   // 上限に届いていれば、もう唱えない
  let groupSpellsCast = new Set();
  const guarded = new Set();   // このターンに〈魔力の衣〉〈魔力の盾〉をかけることにした仲間

  // 有用度で選ぶとき、呪文を選ばなかった仲間の守りの呪文（条件は、下の決まりと同じ）
  const defend = (c, inFront) => {
    if (inFront) {
      if (!(c._acBuff > 0) && acRoom(B, c) > 0 && usable(c, SPELL_BY_ID.kagemi)) { acts.set(c, { type: 'spell', spell: 'kagemi' }); guarded.add(c); return true; }
      return false;
    }
    const buff = buffed ? null : usable(c, SPELL_BY_ID.kasumi) ? 'kasumi' : usable(c, SPELL_BY_ID.mamori) ? 'mamori' : null;
    if (buff) { acts.set(c, { type: 'spell', spell: buff }); buffed = true; return true; }
    const weakFront = usable(c, SPELL_BY_ID.katame) && party.slice(0, 3).filter(t => canAct(t) && !(t._acBuff > 0) && acRoom(B, t) > 0 && !guarded.has(t)).sort((a, b) => b.hp / b.maxhp - a.hp / a.maxhp)[0];
    if (weakFront) { acts.set(c, { type: 'spell', spell: 'katame', target: weakFront }); guarded.add(weakFront); return true; }
    return false;
  };
  // 攻撃と足止めを、有用度で選ぶ（utility.js）。回復・守り・補助は、これまでの決まりのまま
  const plan = UTILITY.on ? makePlanner(game, B, groups, { usable, affects, mult: useMult * P.spellThreshold / POLICIES.normal.spellThreshold }) : null;
  party.forEach((c, idx) => {
    if (!canAct(c)) return;
    const inFront = idx < 3;
    let strike = null, note;   // 有用度で選んだ打撃の相手と、気質のログの文（utility.js の temperNote）
    // 沈黙しているあいだは、呪文を選ばない（打撃・防御・道具だけ）
    const healRule = !plan || !UTILITY.heal, guardRule = !plan || !UTILITY.guard;   // 回復・守りと補助を、もとの決まりで選ぶか
    if (!c._silenced && healRule) {
    // 1. 回復：3人以上が深手なら、味方全体の回復
    const badlyHurt = party.filter(t => isAlive(t) && t.hp < t.maxhp * 0.55);
    if (badlyHurt.length >= 3 && usable(c, SPELL_BY_ID.mimegumi) && !healTargets.has('party')) {
      acts.set(c, { type: 'spell', spell: 'mimegumi' }); healTargets.add('party'); for (const t of badlyHurt) healTargets.add(t); return;
    }
    const hurt = party.filter(t => isAlive(t) && !healTargets.has(t) && t.hp < t.maxhp * (useMult > 1 ? DYING_HP : 0.5)).sort((a, b) => a.hp / a.maxhp - b.hp / b.maxhp)[0];
    if (hurt) {
      const sp = bestHeal(c, hurt.maxhp - hurt.hp);
      if (sp && (dg > 0.25 || hurt.hp < hurt.maxhp * DYING_HP)) { acts.set(c, { type: 'spell', spell: sp.id, target: hurt }); healTargets.add(hurt); return; }
    }
    // 麻痺の治療
    const para = party.find(t => t.status === 'paralyzed' && !healTargets.has(t));
    if (para && usable(c, SPELL_BY_ID.hogushi) && dg > 0.3) { acts.set(c, { type: 'spell', spell: 'hogushi', target: para }); healTargets.add(para); return; }
    // 石化の治療
    const stone = party.find(t => t.status === 'stoned' && !healTargets.has(t));
    if (stone && usable(c, SPELL_BY_ID.kaifuku) && dg > 0.3) { acts.set(c, { type: 'spell', spell: 'kaifuku', target: stone }); healTargets.add(stone); return; }

    }
    if (!c._silenced && guardRule) {
    // 2. 攻撃呪文
    if (gate) {
      // 障壁：呪文を使う魔物や息を吐く魔物には〈魔導の結界〉を、序盤に張る（重ねるのは、軽減がまだ WARD_MIN_GAIN 以上増えるときだけ）
      const casts = groups.some(g => (g.mon.flags.mage || 0) >= 3 || (g.mon.flags.priest || 0) >= 4), breathes = groups.some(g => g.mon.flags.breath);
      if (B.round <= 3 && (casts || breathes) && WARD_MAX - (B.ward || 0) >= WARD_MIN_GAIN - 1e-9 && !groupSpellsCast.has('ward') && usable(c, SPELL_BY_ID.kekkai)) {
        acts.set(c, { type: 'spell', spell: 'kekkai' }); groupSpellsCast.add('ward'); return;
      }
      // 抵抗を下げる：いまの無効率が50%以上の敵がいて、その敵に効く呪文を唱えられる仲間がほかにいるとき
      const resistant = (B.resistCut || 0) < RESIST_CUT_MAX && groups.some(g => resistRate(g.mon, B.resistCut) >= 0.5 - 1e-9
        && party.some(t => t !== c && canAct(t) && !t._silenced && SPELLS.some(s => affects(s, g) && usable(t, s))));
      if (resistant && B.round <= 3 && !groupSpellsCast.has('unresist') && usable(c, SPELL_BY_ID.yaburi)) {
        acts.set(c, { type: 'spell', spell: 'yaburi' }); groupSpellsCast.add('unresist'); return;
      }
    }
    }
    if (plan) {
      const act = plan(c, inFront);
      if (act.type === 'spell' || (act.type === 'parry' && inFront)) { acts.set(c, act); return; }   // 後列の防御は、下で薬を使うかを見てから決める
      if (act.type === 'fight') strike = act.group;
      note = act.note;
      if (guardRule && gate && !c._silenced && B.round <= 2 && defend(c, inFront)) return;
    }
    if (!c._silenced && !plan) {
    if (gate) {
      // 不死を祓う
      const und = groups.find(g => g.mon.flags.undead && !groupSpellsCast.has(g) && liveUnits(g).length >= 2);
      if (und && usable(c, SPELL_BY_ID.harai)) { acts.set(c, { type: 'spell', spell: 'harai', target: und }); groupSpellsCast.add(und); return; }
      // 敵全体
      const allSp = damageSpells(c, ['all']).sort((a, b) => diceAvg(b.dice) - diceAvg(a.dice))[0];
      // 全体攻撃でも大して削れない打たれ強い相手には、怯ませる・即死を優先する
      const unitHpAvg = groups.reduce((t, g) => t + liveUnits(g).reduce((x, u) => x + u.hp, 0), 0) / Math.max(1, groups.reduce((t, g) => t + liveUnits(g).length, 0));
      const allTooWeak = allSp && diceAvg(allSp.dice) < unitHpAvg * 0.4 && !B.boss;
      const unitCount = groups.reduce((t, g) => t + liveUnits(g).length, 0);
      if (!B.boss && unitCount >= 5 && (allTooWeak || unitCount >= 7) && usable(c, SPELL_BY_ID.shinokaze)) {
        acts.set(c, { type: 'spell', spell: 'shinokaze' }); return;
      }
      // 手ごわい群れが多いときは、序盤に敵全体を乱す（ボス本体には効かないので、ボス戦では取り巻きがいるときだけ）
      const chaosTargets = groups.filter(g => !g.mon.flags.boss).reduce((t, g) => t + liveUnits(g).length, 0);
      if (B.round <= 2 && chaosTargets >= 4 && sdg > spellBar * 1.2 && !groupSpellsCast.has('chaos') && usable(c, SPELL_BY_ID.midare)) {
        acts.set(c, { type: 'spell', spell: 'midare' }); groupSpellsCast.add('chaos'); return;
      }
      if (allTooWeak && groups.length >= 2 && B.round <= 2 && usable(c, SPELL_BY_ID.osore) && groups.some(g => !(g.acMod > 0))) {
        acts.set(c, { type: 'spell', spell: 'osore' }); for (const g of groups) groupSpellsCast.add(g); return;
      }
      if (allSp && (groups.length >= 2 || B.boss) && !allTooWeak) { acts.set(c, { type: 'spell', spell: allSp.id }); return; }
      // 沈黙（強い術者がいる場合）
      const casterGs = groups.filter(g => (g.mon.flags.mage || 0) + (g.mon.flags.priest || 0) >= 3 && !groupSpellsCast.has(g) && liveUnits(g).some(u => !u.silenced) && !g.mon.flags.boss);
      if (casterGs.length >= 2 && sdg > spellBar && usable(c, SPELL_BY_ID.shizumari)) {
        acts.set(c, { type: 'spell', spell: 'shizumari' }); for (const g of casterGs) groupSpellsCast.add(g); return;
      }
      const casterG = casterGs[0];
      if (casterG) {
        const sil = canCast(c, SPELL_BY_ID.shizume) ? 'shizume' : null;
        if (sil && sdg > spellBar * 1.2) { acts.set(c, { type: 'spell', spell: sil, target: casterG }); groupSpellsCast.add(casterG); return; }
      }
      // 即死（グループ）
      const deathG = groups.filter(g => g.mon.lv <= 8 && liveUnits(g).length >= 3 && !groupSpellsCast.has(g)).sort((a, b) => groupThreat(b) - groupThreat(a))[0];
      if (deathG && usable(c, SPELL_BY_ID.shinigami) && deathG.mon.lv >= 4) { acts.set(c, { type: 'spell', spell: 'shinigami', target: deathG }); groupSpellsCast.add(deathG); return; }
      // 強い1体（残り2体以下の強敵）には、効く相手を選んで一撃で仕留める呪文
      const tough = (g) => ['undead', 'demon', 'insect', 'golem'].includes(g.mon.type) || g.mon.flags.undead;
      const bigOne = groups.filter(g => liveUnits(g).length <= 2 && !g.mon.flags.boss && g.mon.lv >= c.level * 0.6).sort((a, b) => groupThreat(b) - groupThreat(a))[0];
      if (bigOne) {
        if (bigOne.mon.flags.undead && usable(c, SPELL_BY_ID.joubutsu)) { acts.set(c, { type: 'spell', spell: 'joubutsu', target: bigOne }); return; }
        if (bigOne.mon.type === 'demon' && usable(c, SPELL_BY_ID.akumabarai)) { acts.set(c, { type: 'spell', spell: 'akumabarai', target: bigOne }); return; }
        if (!tough(bigOne) && usable(c, SPELL_BY_ID.inochitori)) { acts.set(c, { type: 'spell', spell: 'inochitori', target: bigOne }); return; }
      }
      // 攻撃呪文の一撃では倒しきれない強敵は、石にして止める
      if (bigOne && !bigOne.mon.flags.noStone && !groupSpellsCast.has(bigOne) && usable(c, SPELL_BY_ID.nirami)) {
        const free = liveUnits(bigOne).filter(u => !u.paralyzed && !u.stoned);
        const hit = Math.max(0, ...damageSpells(c, ['enemy', 'group']).map(s => diceAvg(s.dice)));
        if (free.length && hit < free.reduce((t, u) => t + u.hp, 0) / free.length * 0.8) {
          // 前列で殴れる仲間は、打撃の見込みが高いほど、石化より打撃を選びやすい
          const strike = inFront && groups.indexOf(bigOne) < 2 && R.chance(strikeChance(B, c, bigOne, free, SPELL_BY_ID.nirami));
          acts.set(c, strike ? { type: 'fight', group: bigOne } : { type: 'spell', spell: 'nirami', target: bigOne });
          if (!strike) groupSpellsCast.add(bigOne);
          return;
        }
      }
      // HPの多い強敵からは生命力を吸い取る（自分が傷ついているときや、効きにくい相手に）
      if (bigOne && usable(c, SPELL_BY_ID.suitori)) {
        const hpAvg = liveUnits(bigOne).reduce((t, u) => t + u.hp, 0) / liveUnits(bigOne).length;
        if (hpAvg >= 50 && (c.hp < c.maxhp * 0.7 || tough(bigOne))) { acts.set(c, { type: 'spell', spell: 'suitori', target: bigOne }); return; }
      }
      // 即死（グループ・成功率低め）：ほかに有効な手がない強い群れに
      const deathG2 = groups.filter(g => liveUnits(g).length >= 3 && !groupSpellsCast.has(g) && !g.mon.flags.boss).sort((a, b) => groupThreat(b) - groupThreat(a))[0];
      if (deathG2 && usable(c, SPELL_BY_ID.shinotsukai) && deathG2.mon.lv >= 6) { acts.set(c, { type: 'spell', spell: 'shinotsukai', target: deathG2 }); groupSpellsCast.add(deathG2); return; }
      // 打たれ強い群れ（呪文の一撃で倒しきれない）は、石化・麻痺で止める
      const ctrlG = groups.filter(g => liveUnits(g).length >= 2 && !g.mon.flags.boss && !groupSpellsCast.has(g) && g.mon.lv >= 4).sort((a, b) => groupThreat(b) - groupThreat(a))[0];
      if (ctrlG) {
        const best = damageSpells(c, ['group']).sort((a, b) => diceAvg(b.dice) - diceAvg(a.dice))[0];
        const avgHp = liveUnits(ctrlG).reduce((t, u) => t + u.hp, 0) / liveUnits(ctrlG).length;
        const weakDamage = !best || diceAvg(best.dice) < avgHp * 0.8;
        const ctrl = usable(c, SPELL_BY_ID.ishikure) && !ctrlG.mon.flags.noStone && liveUnits(ctrlG).some(u => !u.stoned) ? 'ishikure' : usable(c, SPELL_BY_ID.shibire) && liveUnits(ctrlG).some(u => !u.paralyzed && !u.stoned) ? 'shibire' : null;
        if (ctrl && weakDamage) { acts.set(c, { type: 'spell', spell: ctrl, target: ctrlG }); groupSpellsCast.add(ctrlG); return; }
      }
      // グループ攻撃
      const grpSp = damageSpells(c, ['group']).sort((a, b) => diceAvg(b.dice) - diceAvg(a.dice))[0];
      const multiG = groups.filter(g => liveUnits(g).length >= 2 && !groupSpellsCast.has(g)).sort((a, b) => groupThreat(b) - groupThreat(a))[0];
      if (grpSp && multiG) { acts.set(c, { type: 'spell', spell: grpSp.id, target: multiG }); groupSpellsCast.add(multiG); return; }
      // 眠り（低レベル時）
      const sleepG = groups.filter(g => !g.mon.flags.noSleep && liveUnits(g).length >= 2 && !groupSpellsCast.has(g) && liveUnits(g).some(u => !u.asleep)).sort((a, b) => groupThreat(b) - groupThreat(a))[0];
      if (sleepG && canCast(c, SPELL_BY_ID.nemuri) && !grpSp && sdg > spellBar) { acts.set(c, { type: 'spell', spell: 'nemuri', target: sleepG }); groupSpellsCast.add(sleepG); return; }
      // 敵を弱らせる（序盤に、前列が殴りやすくなるように）
      if (B.round <= 2 && !inFront && sdg >= spellBar * 1.2) {
        const unweakened = groups.filter(g => !(g.acMod > 0) && !groupSpellsCast.has(g));
        if (unweakened.length >= 2 && usable(c, SPELL_BY_ID.osore)) { acts.set(c, { type: 'spell', spell: 'osore' }); for (const g of unweakened) groupSpellsCast.add(g); return; }
        const tgt = unweakened.sort((a, b) => groupThreat(b) - groupThreat(a))[0];
        const deb = usable(c, SPELL_BY_ID.hirumi) ? 'hirumi' : usable(c, SPELL_BY_ID.yamikumo) ? 'yamikumo' : null;
        if (tgt && deb) { acts.set(c, { type: 'spell', spell: deb, target: tgt }); groupSpellsCast.add(tgt); return; }
      }
      // 眠りが効く強敵1体には、眠り
      const sleeper = groups.find(g => liveUnits(g).length === 1 && !g.mon.flags.noSleep && !g.mon.flags.boss && !liveUnits(g)[0].asleep && g.mon.lv >= c.level * 0.8 && !groupSpellsCast.has(g));
      if (sleeper && usable(c, SPELL_BY_ID.nemuri)) { acts.set(c, { type: 'spell', spell: 'nemuri', target: sleeper }); groupSpellsCast.add(sleeper); return; }
      // 前列に出た呪文使いは、序盤に自分の守りを固める
      if (inFront && B.round <= 2 && !(c._acBuff > 0) && acRoom(B, c) > 0 && usable(c, SPELL_BY_ID.kagemi)) { acts.set(c, { type: 'spell', spell: 'kagemi' }); guarded.add(c); return; }
      // 単体攻撃（強敵に）
      const single = damageSpells(c, ['enemy', 'group']).sort((a, b) => diceAvg(b.dice) - diceAvg(a.dice))[0];
      if (single && (strongest.mon.lv >= c.level * 0.5 || B.boss) && (!inFront || sdg > spellBar * 1.5)) { acts.set(c, { type: 'spell', spell: single.id, target: strongest }); return; }
      // 守りの呪文
      if (!buffed && B.round <= 2) {
        const buff = usable(c, SPELL_BY_ID.kasumi) ? 'kasumi' : usable(c, SPELL_BY_ID.mamori) ? 'mamori' : null;
        if (buff && !inFront) { acts.set(c, { type: 'spell', spell: buff }); buffed = true; return; }
      }
      // 前列の仲間を固める（このターンに、もう衣か盾をかけることにした仲間は除く）
      if (B.round <= 2 && usable(c, SPELL_BY_ID.katame)) {
        const weakFront = party.slice(0, 3).filter(t => canAct(t) && !(t._acBuff > 0) && acRoom(B, t) > 0 && !guarded.has(t)).sort((a, b) => b.hp / b.maxhp - a.hp / a.maxhp)[0];
        if (weakFront && !inFront) { acts.set(c, { type: 'spell', spell: 'katame', target: weakFront }); guarded.add(weakFront); return; }
      }
    }
    }
    // 3. 打撃 or 防御
    if (inFront) {
      // 前列は最初の2グループのうち、脅威の高い方を狙う
      const reach = groups.slice(0, 2).sort((a, b) => groupThreat(b) / liveUnits(b).length - groupThreat(a) / liveUnits(a).length);
      acts.set(c, { type: 'fight', group: strike || reach[0], note });
    } else {
      // 後列：回復役がおらず瀕死の味方がいれば傷薬
      const dying = party.find(t => isAlive(t) && t.hp < t.maxhp * DYING_HP);
      const pi = dying ? healPotion(game, dying) : -1;
      if (pi >= 0 && !healTargets.has(dying)) { acts.set(c, { type: 'item', item: game.bag[pi].id, target: dying }); healTargets.add(dying); return; }
      // 手の空いた後列は、麻痺・石化した仲間も薬で治す（危険度の目安は、呪文で治すときと同じ）
      if (dg > 0.3) for (const t of party) {
        const i = ['paralyzed', 'stoned'].includes(t.status) && !healTargets.has(t) ? curePotion(game, t.status) : -1;
        if (i >= 0) { acts.set(c, { type: 'item', item: game.bag[i].id, target: t }); healTargets.add(t); return; }
      }
      acts.set(c, { type: 'parry', note });
    }
  });
  return acts;
}

// --- 薬 ---（どちらも、袋の中の位置を返す。なければ -1。未鑑定の薬は使わない）
const potionsFor = (game, ok) => game.bag.flatMap((e, i) => (e.identified && ITEMS[e.id].use && ok(ITEMS[e.id].use) ? [i] : []));
// 傷に合う回復薬：平均の回復量で、HPを半分まで戻せる薬のうちいちばん弱いもの。どれでも届かなければ、いちばん強いもの。
// 全快の薬は、戦闘の外では、ほかの回復薬があれば取っておく（save）
export function healPotion(game, t, save = false) {
  const mean = (i) => { const sp = ITEMS[game.bag[i].id].use; return sp.effect === 'fullheal' ? Infinity : diceAvg(sp.dice); };
  let own = potionsFor(game, sp => sp.effect === 'heal' || sp.effect === 'fullheal').sort((a, b) => mean(a) - mean(b));
  if (save && own.some(i => mean(i) < Infinity)) own = own.filter(i => mean(i) < Infinity);
  return own.find(i => mean(i) >= t.maxhp * 0.5 - t.hp) ?? own.at(-1) ?? -1;
}
// 毒（'poison'）・麻痺（'paralyzed'）・石化（'stoned'）を治す薬。全快の薬は、ほかに治す薬のない石化にだけ使う
export const curePotion = (game, ill) => potionsFor(game, sp => (ill === 'stoned' ? sp.effect === 'fullheal' : sp.effect === 'cure' && sp.cures.includes(ill)))[0] ?? -1;

// --- 迷宮での判断 ---
export function partyLevel(game) {
  const al = game.party.filter(isAlive);
  return al.length ? al.reduce((s, c) => s + c.level, 0) / al.length : 0;
}
// 迷宮の主に挑むかを決めるときの平均レベル：転職してもHPと呪文は残るので、レベル1からやり直した転職1回につき1レベル高く見る
export function strengthLevel(game) {
  const al = game.party.filter(isAlive);
  return al.length ? al.reduce((s, c) => s + c.level + restarts(c), 0) / al.length : 0;
}
// その階に挑むのに必要な平均レベル（seasonedLevel の平均と比べる）
export function recommendedLevel(floor) { return [0, 1, 3, 5, 7, 8, 9, 11, 12, 13, 15][floor] || 15; }
// 下りる階を決めるときのレベル（平均・最低とも）：転職した仲間はHPと呪文を引き継いでいるので、レベル1からやり直した転職1回につき2レベル高く見る
const seasonedLevel = (c) => c.level + 2 * restarts(c);
// その階に連れて行ける最低レベル（全員がこれ以上であること）
export function minimumLevel(floor) { return Math.max(1, recommendedLevel(floor) - 4); }
// 平均を出すとき、いちばん低い仲間よりこれを超えて高い分は数えない。
// 全滅のあと高レベルの1人だけが残り、ほかが新人ばかりのとき、平均だけが高くなって新人に無理な階へ下りるのを防ぐ
const LEVEL_GAP_MAX = 6;
export function readyFor(game, floor) {
  const margin = policy(game).levelMargin;
  const al = game.party.filter(isAlive);
  const levels = al.map(seasonedLevel);
  const weakest = al.length ? Math.min(...levels) : 0;
  const counted = levels.map(v => Math.min(v, weakest + LEVEL_GAP_MAX));
  const avg = al.length ? counted.reduce((s, v) => s + v, 0) / al.length : 0;
  return avg >= recommendedLevel(floor) + margin && weakest >= minimumLevel(floor) + Math.min(0, margin);
}
// 行き先の設定（game.settings.dest）：'auto'（おまかせ：安全に行ける最深部）・'random'（到達済みの階からランダム）・
// 数字（開始の階：まずその階へ行き、そこからはおまかせと同じく、安全に行ける階まで下りていく。開始の階は安全かどうかに関係なく指定どおり）
export function targetFloor(game) {
  const dest = game.settings.dest || 'auto';
  const deepest0 = game.deepest || 1;
  if (/^\d+$/.test(dest)) return Math.max(Math.max(1, Math.min(+dest, deepest0)), autoTargetFloor(game));
  if (dest === 'random' && game.tripTarget) return Math.min(game.tripTarget, deepest0);
  return autoTargetFloor(game);
}
// レベルだけで決まる目標の階（お金のことは考えない）
function levelTargetFloor(game) {
  let f = 1;
  const deepest = game.deepest || 1;
  while (f < Math.min(10, deepest + 1) && readyFor(game, f + 1)) f++;
  return f;
}
function autoTargetFloor(game) {
  const f = levelTargetFloor(game);
  // 貧乏で浅くするときも、この階より浅くはしない。もともとこれより浅いときはそのまま
  const min = game.stats.wipes ? POOR_FLOOR_MIN : POOR_FLOOR_MIN_UNBEATEN;
  return Math.max(Math.min(f, min), f - povertyMargin(game));
}
// お金が足りないせいで、目標の階を浅くしているか（表示用：「態勢を整える」）
export function rebuilding(game) {
  return targetFloor(game) < levelTargetFloor(game) && povertyMargin(game) > 0;
}
// 貧乏でも、この階までは足止めしない（1〜2階は稼ぎが少なすぎて、かえって抜け出せない）。
// まだ一度も全滅していないうちは5階まで進む（蘇生代が貯まるのを待って、育ちすぎたまま3階に留まらないように）。
// 全滅したあとも5階まで許すと、立て直せずに新人を雇い続ける周が出るので、3階までに戻す
const POOR_FLOOR_MIN = 3, POOR_FLOOR_MIN_UNBEATEN = 5;
// 貧乏なあいだは慎重に：パーティの半分を蘇生できるだけのお金（全員分の蘇生代の半額）がなければ、目標の階を浅くする。
// その半分もなければ2階、それ以上あれば1階浅く（下限は POOR_FLOOR_MIN・POOR_FLOOR_MIN_UNBEATEN）。全滅しにくい階で稼ぎ、蘇生代が貯まったら元の深さに戻る
export function povertyMargin(game) {
  const need = game.party.reduce((s, c) => s + TEMPLE_COST.dead * c.level, 0) / 2;
  if (game.gold >= need) return 0;
  return game.gold >= need / 2 ? 1 : 2;
}

export function partyCondition(game) {
  const al = game.party.filter(isAlive);
  const hp = al.reduce((s, c) => s + c.hp, 0) / Math.max(1, al.reduce((s, c) => s + c.maxhp, 0));
  const healers = game.party.filter(c => canAct(c) && maxSlots(c).priest.some(v => v > 0));
  const healMP = healers.length ? healers.reduce((s, c) => s + mpRatio(c), 0) / healers.length : 0;
  const casters = game.party.filter(c => canAct(c) && maxSlots(c).mage.some(v => v > 0));
  const mageMP = casters.length ? casters.reduce((s, c) => s + mpRatio(c), 0) / casters.length : 1;
  const bad = game.party.some(c => c.status === 'dead' || c.status === 'ash' || c.status === 'stoned' || c.status === 'paralyzed');
  const able = game.party.filter(canAct).length;
  return { hp, healMP, mageMP, bad, able, hasHealer: healers.length > 0 };
}

// 野営で唱えられる癒やしの呪文がなく、HPの合計がこの割合を切っていたら、地上へ引き返す
const HEAL_OUT_HP = 0.65;
// 地上へ引き返す理由（なければ null）。ログの「〇〇。地上へ引き返す。」と、情報欄の目標（game.js の goalText）に使う
const NEED_CURE = '仲間の治療が必要だ';
export function shouldReturn(game) {
  const P = policy(game);
  const c = partyCondition(game);
  if (c.able <= 3) return '仲間を多く失った';
  if (c.bad && game.floor >= 1) return NEED_CURE;
  const lowLv = partyLevel(game) < 4;
  if (c.hp < (lowLv ? Math.max(P.retreatHp, 0.65) : P.retreatHp)) return '傷が深い';
  const healAvail = game.party.some(x => canAct(x) && bestHeal(x, 1)) || healPotion(game, game.party[0]) >= 0;
  if (!healAvail && game.party.some(x => isAlive(x) && x.hp < x.maxhp * DYING_HP)) return '瀕死の仲間がいる';
  if (c.hasHealer && c.healMP < 0.15 && c.hp < 0.8) return '回復の呪文が尽きた';
  // 残りMPには攻撃の呪文なども混ざるので、癒やしの呪文を実際に唱えられるかも見る
  if (c.hasHealer && c.hp < HEAL_OUT_HP && !canHealInCamp(game)) return '回復の呪文が尽きた';
  if (c.mageMP < 0.1 && game.floor >= 3 && c.hp < 0.9) return '戦うための呪文が尽きた';
  // 回復も攻撃も呪文がほぼ空なら、階やHPに関係なく戻る（呪文は宿屋でしか戻らない）
  if (c.hasHealer && c.healMP < 0.15 && c.mageMP < 0.15) return '戦うための呪文が尽きた';
  // 袋がいっぱいで、未鑑定の品を抱えているなら、売りに戻る（町を出たときすでにいっぱいだった場合は、戻っても片付かないので戻らない）
  if (game.bag.length >= BAG_MAX && !game.bagFullAtStart && game.bag.some(e => !e.identified)) return '持ち物がいっぱいだ';
  if (game.party.some(x => x.poison) && !game.party.some(x => canCast(x, SPELL_BY_ID.gedoku)) && curePotion(game, 'poison') < 0) return NEED_CURE;
  // レベル上げ：宿屋で上がるはずのレベルがたまっていたら戻る
  {
    const al = game.party.filter(isAlive);
    const avg = partyLevel(game);
    const pending = (x) => { let n = 0; while (n < 30 && x.exp >= expFor(x.cls, x.level + n + 1)) n++; return n; };
    const ready = al.filter(x => pending(x) > 0);
    // 低レベルの補充メンバーの育成はいつでも。たまったレベルの消化は、目標の階に対してまだ十分強くないときだけ
    const strongEnough = avg >= recommendedLevel(targetFloor(game)) + 3;
    // 「遅れている仲間」は、平均より3以上低く、かつ平均の7割以下（職業ごとの上がり方の差では反応しない）。
    // その仲間に2レベル分たまったら戻る（1レベルごとに戻ると往復が多すぎるため）
    const lagging = (x) => x.level <= Math.min(avg - 3, avg * 0.7);
    if (ready.some(x => lagging(x) && pending(x) >= 2) || (!strongEnough && ready.some(x => pending(x) >= 3))) return '十分な経験を積んだ';
  }
  return null;
}
import { expNext as nextExp, expFor, meetsReq, knowsSpell, roleOf } from './character.js';
import { CLASSES } from './data.js';

// 野営での回復計画：[caster, spell, target] を返す
// hurtBelow: この割合未満のHPの仲間を回復対象にする
// 順番：蘇生 → 石化 → 麻痺 → HP → 毒。毒はHPのあとに治す（〈生命の恩寵〉で癒やせば毒も消えるので、先に治すと〈解毒の祈り〉が無駄になる）
function campPlanInner(game, hurtBelow, atInn) {
  const party = game.party;
  // 蘇生
  for (const t of party) {
    if (t.status === 'dead' || t.status === 'ash') {
      const caster = party.find(c => canCast(c, SPELL_BY_ID.tamakaeshi)) || (t.status === 'dead' ? party.find(c => canCast(c, SPELL_BY_ID.yomigaeri)) : null);
      if (caster) return [caster, caster.mp.priest[6] > 0 && canCast(caster, SPELL_BY_ID.tamakaeshi) ? SPELL_BY_ID.tamakaeshi : SPELL_BY_ID.yomigaeri, t];
    }
  }
  const petrified = party.find(t => t.status === 'stoned');
  if (petrified) {
    const caster = mostSlots(party.filter(c => usable(c, SPELL_BY_ID.kaifuku)), SPELL_BY_ID.kaifuku);
    if (caster) return [caster, SPELL_BY_ID.kaifuku, petrified];
  }
  const palsied = party.find(t => t.status === 'paralyzed');
  if (palsied) {
    const caster = mostSlots(party, SPELL_BY_ID.hogushi);
    if (caster) return [caster, SPELL_BY_ID.hogushi, palsied];
  }
  // 回復：最も減っている味方
  const poisoned = party.filter(t => t.poison && isAlive(t));
  const hurt = party.filter(t => isAlive(t) && t.status !== 'stoned' && t.hp < t.maxhp * hurtBelow).sort((a, b) => a.hp / a.maxhp - b.hp / b.maxhp)[0];
  if (hurt) {
    const heal = atInn ? innHeal(party, hurt.maxhp - hurt.hp) : campHeal(party, poisoned.length);
    // 〈解毒の祈り〉の回数が毒の仲間の人数に足りなければ、毒も治る〈生命の恩寵〉は毒の仲間へ先に回す（瀕死の仲間がいれば、そちらが先）
    if (heal && !atInn && heal[1] === SPELL_BY_ID.kaifuku && poisoned.length > cureSlots(party) && hurt.hp >= hurt.maxhp * DYING_HP)
      return [...heal, [...poisoned].sort((a, b) => a.hp / a.maxhp - b.hp / b.maxhp)[0]];
    if (heal) return [...heal, hurt];
  }
  if (poisoned.length) {
    const caster = mostSlots(party, SPELL_BY_ID.gedoku);
    if (caster) return [caster, SPELL_BY_ID.gedoku, poisoned[0]];
    // 〈解毒の祈り〉が尽きていれば、〈生命の恩寵〉で治す（帰還の呪文の1回分は残す）
    const last = atInn ? null : mostSlots(party.filter(c => usable(c, SPELL_BY_ID.kaifuku)), SPELL_BY_ID.kaifuku);
    if (last) return [last, SPELL_BY_ID.kaifuku, poisoned[0]];
  }
  return null;
}
// 野営で唱えられる癒やしの呪文が残っているか（帰還の呪文に残す1回分と、毒の仲間を治す〈解毒の祈り〉の分は数えない）
function canHealInCamp(game) {
  reserveCtx = { game, emergency: false };
  try { return !!campHeal(game.party, game.party.filter(t => t.poison && isAlive(t)).length); } finally { reserveCtx = null; }
}
// 石化した仲間を、野営で治せるか（〈生命の恩寵〉を唱えられる仲間か、黄金の霊薬があるか）
export const canCureStone = (game) => game.party.some(t => t.status === 'stoned') && (game.party.some(c => canCast(c, SPELL_BY_ID.kaifuku)) || curePotion(game, 'stoned') >= 0);
// 倒れた・石化した・麻痺した仲間を、いま野営の呪文で治せるか
export function canCureFallen(game) {
  const plan = campPlan(game, 0);
  return !!plan && plan[2].status !== 'ok';
}
// その呪文を唱えられる仲間のうち、残り回数がいちばん多い人（同じなら隊列で前の人）
function mostSlots(party, sp) {
  let best = null;
  for (const c of party) if (canCast(c, sp) && (!best || c.mp[sp.school][sp.lv - 1] > best.mp[sp.school][sp.lv - 1])) best = c;
  return best;
}
// 〈解毒の祈り〉を、パーティ全体であと何回唱えられるか
function cureSlots(party) {
  const { gedoku } = SPELL_BY_ID;
  return party.reduce((n, c) => n + (canCast(c, gedoku) ? c.mp.priest[gedoku.lv - 1] : 0), 0);
}
// 野営で唱える回復の呪文：高位の呪文は戦闘用に残し、全員の中でいちばん低いレベルから使う。同じレベルなら、残り回数の多い人が唱える。
// 〈解毒の祈り〉と回数を共有するレベル（〈生命の祝福〉のLv4）は、いま毒を受けている人数分には手をつけない。毒の仲間がいなくても、最後の1回は後回しにする
function campHeal(party, poisoned) {
  const { gedoku } = SPELL_BY_ID;
  const cures = cureSlots(party);
  let spare = null;
  for (const sp of HEALS) {
    const shares = (c) => sp.lv === gedoku.lv && canCast(c, gedoku);
    const casters = party.filter(c => usable(c, sp) && !(shares(c) && cures <= poisoned));
    const free = casters.filter(c => !(shares(c) && cures <= 1));
    const caster = mostSlots(free, sp);
    if (caster) return [caster, sp];
    if (casters.length) spare = [mostSlots(casters, sp), sp];
  }
  return spare;
}

// 宿屋で唱える回復の呪文：休めば回数が戻るので温存せず、傷に見合う大きさのものを使う。
// 小さい呪文から使うと、8割までしか癒えない仲間が増えて、休む週が延びる
function innHeal(party, need) {
  let best = null, bestScore = 0;
  for (const c of party) {
    const sp = bestHeal(c, need);
    if (!sp) continue;
    const score = 10 - sp.lv + c.mp.priest[sp.lv - 1] * 0.1;
    if (score > bestScore) { best = [c, sp]; bestScore = score; }
  }
  return best;
}

// 戦闘の行動選択（帰還の呪文の温存つき）。仲間ごとの行動の Map か、逃げるなら RUN を返す。全滅しそうなとき・ボス戦では温存しない
export function chooseActions(game, B) {
  const party = game.party;
  const alive = party.filter(isAlive);
  const avgHp = alive.reduce((t, c) => t + c.hp / c.maxhp, 0) / Math.max(1, alive.length);
  const emergency = B.boss || party.filter(canAct).length <= 2 || avgHp < 0.3 || danger(game, B) > policy(game).runDanger;
  reserveCtx = { game, emergency };
  try {
    const acts = chooseActionsInner(game, B);
    if (acts === RUN) return RUN;
    // 不意打ちのターンは呪文を唱えられない。前衛は殴りかかり、後衛は身を守る
    if (B.surprise === 'party') {
      for (const [c, a] of acts) {
        if (a.type !== 'spell') continue;
        acts.set(c, party.indexOf(c) < 3 ? { type: 'fight', group: B.groups.find(g => liveUnits(g).length) } : { type: 'parry' });
      }
      return acts;
    }
    if (!emergency && game.location === 'dungeon') {
      // 同じターンに何人もレベル6の呪文を選んで、温存分まで使ってしまわないように
      const total = returnSlots(game);
      let allowance = total > 0 ? total - 1 : Infinity;
      for (const [c, a] of acts) {
        if (a.type !== 'spell') continue;
        const sp = SPELL_BY_ID[a.spell];
        if (sp.lv !== 6 || sp.effect === 'return') continue;
        const ms = maxSlots(c);
        const sharesReturn = (sp.school === 'priest' && ms.priest[5] > 0) || (sp.school === 'mage' && ms.mage[5] > 0);
        if (!sharesReturn) continue;
        if (allowance > 0) { allowance--; continue; }
        acts.set(c, party.indexOf(c) < 3 ? { type: 'fight', group: B.groups.find(g => liveUnits(g).length) } : { type: 'parry' });
      }
    }
    return acts;
  } finally { reserveCtx = null; }
}

// 野営・宿屋での回復計画（帰還の呪文の温存つき）。パーティが瀕死のときは温存しない
export function campPlan(game, hurtBelow = 0.8, atInn = false) {
  const alive = game.party.filter(isAlive);
  const avgHp = alive.reduce((t, c) => t + c.hp / c.maxhp, 0) / Math.max(1, alive.length);
  reserveCtx = { game, emergency: avgHp < 0.3 };
  try { return campPlanInner(game, hurtBelow, atInn); } finally { reserveCtx = null; }
}

// ================= 転職 =================
// 転職するのは、次の条件をすべて満たすときだけ（1回の帰還で1人まで）
// (a) 得をする転職：まだ覚えていない系統の呪文を覚えられる、呪文を持ったまま前衛職（侍・君主・忍者）になれる、
//     盗賊から忍者になる、鑑定できる仲間がいなければ司教になる。前衛から後衛へは移らず、一度就いた職業には戻らない
// (b) 今の職業で育ち切ってから：呪文を使う職業はその系統の呪文を全部覚えてから、それ以外はLv10以上
// (c') 立て直し中でない：治れば今の誰かと入れ替わる仲間が寺院に安置されたままでない、全員が健康、お金が平均Lv×300G以上
// (d) 転職したばかりの仲間（Lv10未満）がいない
// (e) 前列向きの仲間が減らない（3人いれば3人を保つ）、回復役1人が残り、罠を外せる仲間がいれば残る
const SICK = ['dead', 'ash', 'stoned', 'paralyzed'];
const FRONT_CLASSES = ['fighter', 'samurai', 'lord', 'ninja'];
// bishopSwap：両方の呪文を覚えた仲間を司教にし、覚えきっていない司教を控えに回す入れ替え。
// シミュレーションで全滅数は変わらず、クリアが約4%遅くなるだけだったので止めている
export const CC_RULES = { bishopSwap: false };

// ================= 友好的な魔物への対応 =================
// 性格が変われば就ける職業（転職の条件は満たしているが、性格だけが合わない）がある仲間
// ---- 目標の職業（プレイヤーが仲間ごとに設定） ----
// 'auto'（おまかせ：AIが選ぶ）・'none'（転職しない）・職業のキー（その職業の条件を満たしたら転職する）
export const goalOf = (c) => c.goal || 'auto';
// 目標に選べる職業か：今の性格で就けるか、善と悪のあいだで性格が変われば就ける（中立は性格が変わらない）
export function goalReachable(c, k) {
  if (k === c.cls) return false;
  const al = CLASSES[k].align;
  if (al.includes(c.align)) return true;
  return c.align !== 'N' && al.includes(c.align === 'G' ? 'E' : 'G');
}
// 目標の職業に就くために、性格を to に変えたいか
function goalWantsAlign(c, to) {
  const g = goalOf(c);
  if (!CLASSES[g] || !isAlive(c)) return false;
  return !CLASSES[g].align.includes(c.align) && CLASSES[g].align.includes(to);
}
function wantsAlign(c, to) {
  if (c.align === to || !isAlive(c)) return false;
  const held = new Set([c.cls, ...(c.history || [])]);
  return ['lord', 'samurai', 'ninja'].some(k => !held.has(k) && meetsReq(c.stats, k)
    && CLASSES[k].align.includes(to) && !CLASSES[k].align.includes(c.align));
}
// 新人の性格を決める。基本は pref（パーティで多いほうの性格）。
// ただし、上位職（君主・侍・忍者）の条件にあと少し（足りない能力値が合計4以下、1つあたり3以下）で届き、
// その上位職が pref では就けないなら、その上位職に就ける性格にする（中立で済むなら中立：善とも悪とも組みやすい）。
// 能力値はレベルアップで伸びるので、この程度の不足なら転職できる見込みが高い
export function recruitAlign(c, pref) {
  const allowed = CLASSES[c.cls].align;
  const base = allowed.includes(pref) ? pref : c.align;
  for (const k of ['lord', 'samurai', 'ninja']) {
    if (k === c.cls || CLASSES[k].align.includes(base)) continue;
    let sum = 0, max = 0;
    for (const [st, v] of Object.entries(CLASSES[k].req)) { const d = Math.max(0, v - c.stats[st]); sum += d; max = Math.max(max, d); }
    if (sum > 4 || max > 3) continue;
    const opts = [...CLASSES[k].align].filter(a => allowed.includes(a));
    if (opts.length) return opts.includes('N') ? 'N' : opts[0];
  }
  return base;
}

// 'fight'（襲う）か 'leave'（立ち去る）。状況で決まる場合はそれに従い、そうでなければ性格の傾きで確率を決めて選ぶ
//  - 帰還中・傷が深い・倒れた仲間がいる・相手がパーティより格上 → 立ち去る
//  - 悪の仲間が多いほど襲いやすい（全員善で15%、全員悪で65%）
//  - 善に変われば上位職に就ける悪の仲間がいれば立ち去りやすく、悪に変われば忍者になれる善の仲間がいれば襲いやすい
export function friendlyChoice(game, group) {
  const al = game.party.filter(isAlive);
  const cond = partyCondition(game);
  if (game.mode === 'return' || cond.hp < 0.6 || cond.bad) return 'leave';
  if (group.mon.lv > partyLevel(game)) return 'leave';
  // 設定で対応を決めていれば、それに従う（目標の職業のための性格変更より優先）
  const fp = game.settings.friendly || 'auto';
  if (fp === 'fight') return 'fight';
  if (fp === 'leave') return 'leave';
  if (fp === 'random') return R.chance(0.5) ? 'fight' : 'leave';
  // 目標の職業のために性格を変えたい仲間がいれば、その方向に決める（善にしたい仲間と悪にしたい仲間が両方いれば、いつもどおり）
  const wantE = al.some(c => goalWantsAlign(c, 'E')), wantG = al.some(c => goalWantsAlign(c, 'G'));
  if (wantE && !wantG) return 'fight';
  if (wantG && !wantE) return 'leave';
  const evil = al.filter(c => c.align === 'E').length / Math.max(1, al.length);
  let p = 0.15 + 0.5 * evil;
  if (al.some(c => wantsAlign(c, 'G'))) p -= 0.4;
  if (al.some(c => wantsAlign(c, 'E'))) p += 0.3;
  return R.chance(Math.max(0.05, Math.min(0.9, p))) ? 'fight' : 'leave';
}
// 転職のための品（〈盗賊の苦無〉）を使う仲間を決める。使わないなら null（品は袋に残る）。
// 目標の職業が「おまかせ」かその職業の使い手がいれば、すぐに使う（いちばんレベルの高い仲間）。「転職しない」やほかの職業にしている仲間には使わない
export function promoteTarget(game, item) {
  return game.party.filter(c => c.status === 'ok' && canEquip(c, item) && ['auto', item.promote].includes(goalOf(c)))
    .sort((a, b) => b.level - a.level)[0] || null;
}
export function classChangePlan(game) {
  const P = game.party;
  if (P.length < 6 || P.some(c => c.status !== 'ok')) return null;
  const avg = partyLevel(game);
  // 治れば今の誰かと入れ替わって復帰する仲間が、寺院に安置されたままなら見送る（代わりが十分に育っていれば待たない）
  if (game.reserve.some(c => SICK.includes(c.status) && game.swapFor(c))) return null;
  if (game.gold < avg * 300) return null;
  const cands = [];
  // 目標の職業が決まっている仲間：その職業の条件（能力値・性格）を満たしたら、ほかの条件（育ち切ったか・
  // 転職したばかりの仲間がいるか）を待たずに転職する。立て直し中（上の2つ）と役割の確認（下）は守る
  for (const c of P) {
    const g = goalOf(c);
    if (CLASSES[g] && g !== c.cls && meetsReq(c.stats, g) && CLASSES[g].align.includes(c.align)) cands.push({ c, cls: g, v: 100 });
  }
  const retraining = P.some(c => c.history && c.history.length && c.level < 10);
  if (!retraining) {
  const hasBishop = P.some(x => x.cls === 'bishop');
  for (const c of P) {
    if (c.cls === 'ninja' || goalOf(c) !== 'auto') continue;
    const held = new Set([c.cls, ...(c.history || [])]);
    const ok = (k) => !held.has(k) && meetsReq(c.stats, k) && CLASSES[k].align.includes(c.align);
    const allOf = (school) => SPELLS.filter(s => s.school === school).every(s => knowsSpell(c, s));
    // (b) 育ち切ったか：呪文を使う職業はその系統の呪文を全部覚えてから、それ以外はLv10以上
    const schools = Object.keys(CLASSES[c.cls].spells);
    if (schools.length ? !schools.every(allOf) : c.level < 10) continue;
    const isFront = roleOf(c) === 'front';
    for (const to of ['lord', 'samurai', 'ninja', 'priest', 'mage', 'bishop']) {
      if (!ok(to)) continue;
      const toFront = FRONT_CLASSES.includes(to);
      if (isFront && !toFront) continue;                    // 前衛から後衛には移らない
      if (c.cls === 'thief' && to !== 'ninja') continue;    // 盗賊は罠を外せる忍者にだけ
      let v = 0;
      for (const sc of Object.keys(CLASSES[to].spells)) if (!allOf(sc)) v += 3;  // まだ覚えていない系統の呪文を覚えられる
      if (toFront && !isFront) v += 2;                      // 呪文を持ったまま前衛になれる
      if (to === 'ninja' && c.cls === 'thief') v += 3;      // 盗賊から忍者へ
      if (to === 'bishop' && !hasBishop) v += 2;            // 鑑定できる仲間がいない
      if (v >= 2) cands.push({ c, cls: to, v });
    }
  }
  // 魔術と僧侶の呪文を両方覚えた仲間がいて、司教がまだ両方を覚えきっていなければ、
  // その仲間を司教にして、今の司教は控えに回す
  if (CC_RULES.bishopSwap) {
    const knowsAll = (x) => SPELLS.every(s => knowsSpell(x, s));
    const halfBishop = P.filter(x => x.cls === 'bishop' && !knowsAll(x) && goalOf(x) === 'auto').sort((a, b) => a.level - b.level)[0];
    if (halfBishop) for (const c of P) {
      if (goalOf(c) !== 'auto' || c.cls === 'bishop' || (c.history || []).includes('bishop') || !knowsAll(c)) continue;
      if (!meetsReq(c.stats, 'bishop') || !CLASSES.bishop.align.includes(c.align)) continue;
      cands.push({ c, cls: 'bishop', v: 4, bench: halfBishop });
    }
  }
  }
  cands.sort((a, b) => b.v - a.v || b.c.level - a.c.level);
  for (const { c, cls, bench, v } of cands) {
    const after = (x) => (x === c ? { ...x, cls } : x);
    const P = game.party.filter(x => x !== bench);
    const front = P.filter(x => roleOf(after(x)) === 'front').length;
    const healer = P.some(x => x === c ? (CLASSES[cls].spells.priest || maxSlots(c).priest.some(v => v > 0)) : maxSlots(x).priest.some(v => v > 0));
    const trap = P.some(x => ['thief', 'ninja'].includes(after(x).cls));
    const frontBefore = P.filter(x => roleOf(x) === 'front').length;
    const trapBefore = P.some(x => ['thief', 'ninja'].includes(x.cls));
    // 目標の職業への転職（v=100）は、前列の人数は問わない（回復役と罠を外せる仲間だけは守る）
    if ((v === 100 || front >= Math.min(3, frontBefore)) && healer && (trap || !trapBefore)) return { c, cls, bench };
  }
  return null;
}
