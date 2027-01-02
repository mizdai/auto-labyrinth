// 戦闘処理（ジェネレーター。yield ごとに1メッセージ分の時間が進む）
import { R, diceAvg } from './rng.js';
import { MONSTERS, monstersForFloor, MON_HIT_LV, specialRate, breathRate, castRate, resistRate, RESIST_CUT, RESIST_CUT_MAX } from './monsters.js';
import { SPELLS, SPELL_BY_ID, spellLabel, CLASSES, ALIGN_NAMES } from './data.js';
import { ITEMS } from './items.js';
import {
  isAlive, canAct, charAC, hitBonus, numAttacks, weaponDice, strBonus, initBonus,
  statusResist, drainLevel, maxSlots, shiftAlignment,
} from './character.js';
import { chooseActions, RUN, friendlyChoice, affects, partyLevel } from './ai.js';
import { TEMPERS, TEMPER_LOG } from './temper.js';
import { MAX_FLOOR } from './dungeon.js';
// ログに添える「誰が行動し、誰が影響を受けたか」（画面で行を光らせるのに使う）。
// a：行動した者、t：[[影響を受けた者, 種類]]。者は仲間 {p: id} か魔物のグループ {g}。種類は dmg・heal・st（状態異常）・buff
const P = (c) => ({ p: c.id }), G = (g) => ({ g });
// u：その行で結果を伝える魔物たち [[魔物, その行の前に動けなかったか]]。画面は、この行が出るまで前の姿のまま見せる（untoldUnits）
const FX = (a, t = [], u = []) => ({ a, t, u });
const END = { end: true };   // 戦闘の終わりの行：行動した者の印を消す

// 友好的なことがある魔物の種別（話の通じる相手）
const FRIENDLY_TYPES = ['human', 'humanoid', 'caster'];
const FRIENDLY_CHANCE = 0.2;

// 中層（地下2〜7階）の手ごたえ：強い魔物の選ばれやすさ（重みの指数）と、2グループ目が出る確率の上乗せ。
// AIは十分に育ってから下りるので、何もしないと中層が簡単すぎて地下8階で急に難しくなる。その段差をならす
const STRONG_BIAS = [1, 1, 1.2, 1.2, 2.2, 2.4, 2.4, 2.0, 1, 1, 1.5];
const EXTRA_GROUP = [0, 0, 0.04, 0.12, 0.14, 0.16, 0.16, 0.10, 0, 0, 0.08];
// 1つ下の階の魔物の一覧から選ぶ確率（同じ遭遇の中ではまとめて切り替える）
const LOOKAHEAD = [0, 0, 0.1, 0.25, 0.5, 0.45, 0.45, 0.25, 0, 0, 0];
// 階ごとの「上位の魔物の群れを1体増やす」設定：対象の魔物Lvの範囲と確率
const HEAVY_PACK = { 5: { lv: [6, 7], p: 0.25 }, 6: { lv: [7, 8], p: 0.40 } };
const diceMax = (d) => d[0] * d[1] + (d[2] || 0);
export function makeEncounter(floor, opts = {}) {
  const ahead = LOOKAHEAD[floor] || 0;
  const pool = monstersForFloor(ahead && R.chance(ahead) ? floor + 1 : floor, opts.seed);
  const bias = STRONG_BIAS[floor] || 1, extra = EXTRA_GROUP[floor] || 0;
  let nGroups = 1;
  if (R.chance((floor <= 2 ? 0.08 : 0.15 + floor * 0.04) + extra)) nGroups++;
  if (floor >= 3 && R.chance(floor * 0.03)) nGroups++;
  if (opts.lair && floor >= 2) nGroups = Math.min(4, nGroups + 1);
  const groups = [];
  const used = new Set();
  for (let i = 0; i < nGroups; i++) {
    let cand = pool.filter(m => !used.has(m.id));
    if (!cand.length) break;
    // 深い階ほど強い敵が出やすい
    const m = R.weighted(cand, mm => Math.pow(1 + Math.max(0, mm.lv - floor * 0.6), bias));
    used.add(m.id);
    let n = Math.max(1, Math.min(9, R.roll(m.group)));
    if (opts.lair) n = Math.min(9, n + 1);
    // 地下5〜6階：上位の魔物の群れを、ときどき1体多くする（探索中にレベルが先行しやすい階の手ごたえを保つ）
    const up = HEAVY_PACK[floor];
    if (up && m.lv >= up.lv[0] && m.lv <= up.lv[1] && diceMax(m.group) > 1 && R.chance(up.p)) n = Math.min(9, n + 1);
    groups.push(makeGroup(m, n));
  }
  return groups;
}
export function makeGroup(m, n) {
  const units = [];
  for (let i = 0; i < n; i++) { const hp = Math.max(1, R.roll(m.hp)); units.push({ hp, max: hp, asleep: 0, paralyzed: 0, stoned: 0, silenced: false }); }
  return { mon: m, units };
}
// ラスボスは最後尾。手前の2グループのどちらかを倒すまで、打撃は届かない
// 迷宮の主：ゲームごとに1体（制覇したあとの再戦でも変わらない）。取り巻きと、現れたときの言葉
export const BOSSES = {
  abysslord: { escort: [['greaterdemon', 2], ['deathknight', 2], ['lich', 1]],
    intro: ['禍々しい気配が満ちている…。', '「よくぞここまで来た。だがお前たちの旅はここで終わる」'] },
  ancientdragon: { escort: [['elderdragon', 3], ['firedrake', 3], ['titan', 1]],
    intro: ['熱を帯びた風が吹きつけてくる…。', '巨大な影が身を起こし、地の底を揺るがす咆哮が響いた！'] },
  undeadking: { escort: [['phantom', 4], ['deathknight', 4], ['lich', 4]],
    intro: ['凍てつくような死の気配が満ちている…。', '「また生者が来たか。その命、我が列に加えてやろう」'] },
};
export const BOSS_IDS = Object.keys(BOSSES);
export function bossEncounter(id = 'abysslord') {
  const b = BOSSES[id] || BOSSES.abysslord;
  return [...b.escort.map(([m, n]) => makeGroup(MONSTERS[m], n)), makeGroup(MONSTERS[BOSSES[id] ? id : 'abysslord'], 1)];
}

export const liveUnits = (g) => g.units.filter(u => u.hp > 0);
// まだ出ていないログの行（fxs：その fx を出る順に並べたもの）が結果を伝える魔物 → いまの画面で動けない姿か
export function untoldUnits(fxs) {
  const untold = new Map();
  for (const fx of fxs) for (const [u, was] of fx?.u || []) if (!untold.has(u)) untold.set(u, was);
  return untold;
}
// 画面に出す魔物：生きているものと、倒れたことを伝える行がまだ出ていないもの。shownAble はそのうち動けるもの
export const shownUnits = (g, untold) => g.units.filter(u => u.hp > 0 || untold.has(u));
export const shownAble = (g, untold) => shownUnits(g, untold).filter(u => !(untold.has(u) ? untold.get(u) : looksBound(u)));
export const liveGroups = (B) => B.groups.filter(g => liveUnits(g).length > 0);
const partyAble = (party) => party.filter(canAct);
const front = (party) => party.slice(0, 3);

// 遭遇の行の「下忍3体」。迷宮の主には数を付けない
function groupLabel(g) { return g.mon.flags.boss ? g.mon.name : `${g.mon.name}${liveUnits(g).length}体`; }

// 知恵（与える攻撃呪文のダメージ）と信仰（受ける攻撃呪文のダメージ）の効き方：10を基準に、1につき2%（18で16%、3で-14%）
export const statPct = (v) => (v - 10) * 0.02;

// 冒険者の呪文の結果は、グループごとに、効いた数の行（「ウォーロック2体は眠りに落ちた。」）と、効かなかった数の行（「ウォーロック1体には効かなかった。」）を続けて示す。
// 体数は、そのグループで狙った相手（aimed）が1体だけなら書かない
const counted = (g, n, aimed) => `${g.mon.name}${aimed > 1 ? `${n}体` : ''}`;
const logMissed = (game, g, n, aimed) => { if (n > 0) game.log(`${counted(g, n, aimed)}には効かなかった。`); };
// 狙った魔物：aimed は Map（グループ → 魔物の配列）。was は、唱える前に動けなかったか
const aimAt = (gs, unitsOf = liveUnits) => { const aimed = new Map(gs.map(g => [g, unitsOf(g)])), bound = new Map([...aimed.values()].flat().map(u => [u, looksBound(u)])); return { aimed, was: u => bound.get(u) }; };
// hit は Map（グループ → 効いた魔物の配列）
const logHit = (game, g, us, aimed, did, kind, was) => game.log(`${counted(g, us.length, aimed)}${did}。`, '', FX(null, [[G(g), kind]], us.map(u => [u, was(u)])));
const logHits = (game, { aimed, was }, hit, did, kind) => { for (const [g, us] of hit) logHit(game, g, us, aimed.get(g).length, did, kind, was); };
const logResults = (game, { aimed, was }, hit, did, kind) => {
  for (const [g, all] of aimed) {
    const us = hit.get(g) || [];
    if (us.length) logHit(game, g, us, all.length, did, kind, was);
    logMissed(game, g, all.length - us.length, all.length);
  }
};
const addHit = (hit, g, u) => hit.set(g, [...(hit.get(g) || []), u]);

// ターンの終わりごとに、自然に治る確率（敵も味方も同じ。平均は、かかったターンも数えて、沈黙4ターン・恐怖2.5ターン・眠り2ターン）
export const RECOVERY = { silence: 0.25, fear: 0.4, sleep: 0.5 };
// 動けなかった魔物が自然に治ったときの文
const FREED = [['asleep', 'は目を覚ました。'], ['paralyzed', 'の麻痺が治った。'], ['stoned', 'の石化が治った。']];

// 「素早い」魔物（swift）の、行動順の補正
const SWIFT_INIT = 3;
// 「鈍い」魔物（slow）は、行動順の値からこれを引く
const SLOW_INIT = 3;

// 戦闘本体。result: 'win' | 'fled' | 'wipe' を B.result に入れる
export function* battle(game, groups, opts = {}) {
  const party = game.party;
  const B = { groups, round: 0, monAC: 0, partyAC: game.dungeonAC || 0, baseAC: game.dungeonAC || 0, result: null, exp: 0, gold: 0, boss: !!opts.boss, lair: !!opts.lair, noRun: !!opts.noRun || !!opts.boss, ward: game.dungeonWard || 0 };
  game.battle = B;
  B.aliveAtStart = party.filter(isAlive).map(c => c.id);   // 戦闘が始まったときに生きていた仲間（この戦闘で倒れたかを見分ける）
  B.order = game.party.map(c => c.id);   // 戦闘開始時の隊列（倒れた仲間が回復したら、この位置に戻す）
  for (const c of party) { c._silenced = false; c._acBuff = 0; c._haste = 0; c._afraid = 0; }
  game.log(groups.map(groupLabel).join('\n') + (B.boss ? ' と対峙した！' : ' と遭遇した！'), 'enc');   // グループごとに改行し、1つの行としてまとめて出す
  yield 2;

  // 友好的な相手
  const g0 = groups[0].mon;
  // 襲うか立ち去るかはAIが決め、その選択で仲間の性格が変わることがある。
  // 判定は先頭のグループだけで行う（複数グループでも、玄室でも起きる。ボス戦と最下層では起きない）
  if (!opts.boss && game.floor < MAX_FLOOR && FRIENDLY_TYPES.includes(g0.type) && R.chance(FRIENDLY_CHANCE)) {
    game.log(`${g0.name}たちは友好的なようだ。`);
    yield 1;
    const act = friendlyChoice(game, groups[0]);
    game.log(act === 'fight' ? 'パーティは襲いかかった！' : 'パーティは立ち去った。');
    yield 1;
    for (const c of party) {
      if (shiftAlignment(c, act)) { game.log(`${c.name}の性格が${ALIGN_NAMES[act === 'fight' ? 'G' : 'E']}から${ALIGN_NAMES[c.align]}に変わった。`, 'sys'); yield 1; }
    }
    // 立ち去ったときは、戦わずに済んだ（peace）。逃げたときと違って、1歩下がらず、玄室も片付いた扱い
    if (act === 'leave') { B.result = 'peace'; game.battle = null; return B; }
  }

  // 不意打ち判定
  const sr = R.next();
  let surprise = null;
  if (!opts.boss && sr < 0.1) surprise = 'party';
  else if (!opts.boss && sr > 0.92) surprise = 'monster';
  if (surprise === 'party') { game.log('魔物たちはまだこちらに気づいていない！'); yield 1; }
  if (surprise === 'monster') { game.log('魔物に不意を突かれた！'); yield 1; }

  while (!B.result) {
    B.round++;
    B.parried = new Set();   // このターンに防御している仲間
    // ターンの切れ目。ここで一度区切らないと、この行を出している間に次の行動の結果（敵が倒れるなど）が画面に出てしまう
    game.log(`── ${B.round}ターン目 ──`, 'turn');
    yield 1;
    const acts = [];
    B.surprise = surprise;   // 不意打ちのターンは、先手を取った側も呪文を唱えられない（ブレスは吐ける）
    if (surprise !== 'monster') {
      const choices = chooseActions(game, B);
      // 逃走は行動順に入れず、パーティ全体の行動として、敵味方の誰よりも先に決める。失敗したら、このターンは敵だけが動く
      if (choices === RUN) { yield* tryRun(game, B); if (B.result) break; }
      else for (const c of party) if (canAct(c) && choices.has(c)) acts.push({ who: c, side: 'p', act: choices.get(c), init: R.d(10) + initBonus(c) + (choices.get(c).type === 'parry' ? PARRY_INIT : 0) });
    }
    if (surprise !== 'party') {
      for (const g of B.groups) for (const u of g.units) if (u.hp > 0) acts.push({ who: u, g, side: 'm', init: R.d(10) + Math.floor(g.mon.lv / 4) + (g.mon.flags.swift ? SWIFT_INIT : 0) - (g.mon.flags.slow ? SLOW_INIT : 0), tie: R.next() });
    }
    surprise = null;
    // 値が同じなら、味方（隊列順）が先。敵どうしはくじ引き
    acts.sort((a, b) => b.init - a.init || (a.side === 'm' && b.side === 'm' ? a.tie - b.tie : 0));
    for (const a of acts) {
      if (B.result) break;
      if (a.side === 'p') { if (!canAct(a.who)) continue; yield* partyAction(game, B, a.who, a.act); }
      else { if (a.who.hp <= 0) continue; yield* monsterAction(game, B, a.g, a.who); }
      if (!liveGroups(B).length) B.result = 'win';
      else if (!party.some(c => canAct(c) || c.status === 'asleep')) B.result = 'wipe';
    }
    B.surprise = null;
    if (B.result) break;
    // ラウンド終了処理
    // 自然に治ったことは、ほかの変化を済ませてから、下でまとめて伝える（状態はその行を出すときに変える）
    const woke = [], calmed = [], voiced = [];
    for (const c of party) {
      if (c.status === 'asleep' && R.chance(RECOVERY.sleep)) woke.push(c);
      if (c._silenced && R.chance(RECOVERY.silence)) voiced.push(c);
      if (c._afraid && R.chance(RECOVERY.fear)) calmed.push(c);
      if (isAlive(c) && c.poison) {
        c.hp -= 1;
        if (c.hp <= 0) { c.hp = 0; c.status = 'dead'; game.log(`${c.name}は毒で力尽きた…`, 'bad'); yield 1; }
      }
      const acc = c.equip.acc ? ITEMS[c.equip.acc.id] : null;
      if (acc && acc.regen && isAlive(c)) c.hp = Math.min(c.maxhp, c.hp + acc.regen);
    }
    for (const g of B.groups) for (const u of g.units) {
      if (u.hp <= 0) continue;
      if (u.afraid && R.chance(RECOVERY.fear)) { u.afraid = 0; u.calmed = true; }
      if (u.asleep && R.chance(RECOVERY.sleep)) { u.asleep = 0; if (!isBound(u)) u.freed = 'asleep'; }
      if (u.silenced && R.chance(RECOVERY.silence)) { u.silenced = false; u.voiced = true; }
      if (g.mon.flags.regen) u.hp = Math.min(u.max, u.hp + Math.max(1, Math.floor(g.mon.lv / 2)));
    }
    logEach(game, woke.filter(c => c.status === 'asleep'), 'は目を覚ました。', '', c => { c.status = 'ok'; }, 'heal');
    // 倒れたり眠ったりしている仲間の恐怖は、何も言わずに消える
    for (const c of calmed) if (c.status === 'ok') logEach(game, [c], 'は恐怖から立ち直った。', '', () => { c._afraid = 0; }, 'heal'); else c._afraid = 0;
    // 沈黙が解けたことは、沈黙したときと同じく、仲間なら誰の分も伝える（状態欄と行をそろえる）。動けない仲間と、呪文を使わない魔物の分は、何も言わずに消える
    for (const c of voiced) if (c.status === 'ok') logEach(game, [c], 'は声が出るようになった。', '', () => { c._silenced = false; }, 'heal'); else c._silenced = false;
    // 魔物の眠り・麻痺・石化は1体ずつ治るが、動けるのは次のターンからなので、群れごと・種類ごとに1行にまとめて伝える
    for (const g of B.groups) for (const [k, text] of FREED) {
      const us = liveUnits(g).filter(u => u.freed === k && !isBound(u));
      if (us.length) game.log(`${g.mon.name}${us.length}体${text}`, 'bad', FX(null, [[G(g), 'heal']], us.map(u => [u, true])));
    }
    // 恐怖と沈黙も群れごとに伝える。仲間と同じく、動けない魔物の恐怖は、何も言わずに消える
    for (const g of B.groups) {
      const calm = liveUnits(g).filter(u => u.calmed && !isBound(u)), us = liveUnits(g).filter(u => u.voiced);
      for (const u of g.units) u.freed = u.calmed = u.voiced = false;
      if (calm.length) game.log(`${g.mon.name}${calm.length}体は恐怖から立ち直った。`, 'bad', FX(null, [[G(g), 'heal']]));
      if (us.length && castRate(g.mon)) game.log(`${g.mon.name}${us.length}体は声が出るようになった。`, 'bad', FX(null, [[G(g), 'heal']]));
    }
    // 死亡・灰・石化・麻痺の仲間はターンの終わりに最後尾へ下げ、動ける仲間を前へ詰める。
    // 回復した仲間は、戦闘が始まったときの隊列の位置に戻す（並びは常に「戦闘開始時の順」を基準にする）
    {
      const down = (c) => c.status === 'dead' || c.status === 'ash' || c.status === 'stoned' || c.status === 'paralyzed';
      const pos = (c) => { const i = B.order.indexOf(c.id); return i < 0 ? 99 : i; };
      const before = party.map(c => c.id);
      const byStart = [...party].sort((a, b) => pos(a) - pos(b));
      const ordered = [...byStart.filter(c => !down(c)), ...byStart.filter(down)];
      if (ordered.map(c => c.id).join(',') !== before.join(',')) {
        // 後ろへ下がった仲間がいれば「下げた」、回復して前へ戻った仲間だけなら「戻した」
        const movedBack = ordered.some((c, i) => down(c) && i > before.indexOf(c.id));
        party.splice(0, party.length, ...ordered);
        game.log(movedBack ? '倒れた仲間を後ろへ下げ、隊列を組み直した。' : '立ち直った仲間を、元の隊列に戻した。');
        yield 1;
      }
    }
    // 前のグループが全滅したら詰める
    B.groups = B.groups.filter(g => liveUnits(g).length > 0);
    if (!B.groups.length) B.result = 'win';
    else if (!party.some(c => canAct(c) || c.status === 'asleep')) B.result = 'wipe';
    if (B.round > 60 && !B.result) { game.log('パーティは戦いを切り上げて退いた。', '', END); B.result = 'fled'; }
  }

  for (const c of party) { if (c.status === 'asleep') c.status = 'ok'; c._silenced = false; c._acBuff = 0; c._haste = 0; c._afraid = 0; }
  if (B.result === 'win') {
    const alive = party.filter(isAlive);
    const each = Math.floor(B.exp / Math.max(1, alive.length));
    for (const c of alive) c.exp += each;
    game.gold += B.gold;
    game.stats.battles++;
    game.log(`戦闘に勝利した。\n経験値${each}を得た。${B.gold}Gを手に入れた。`, '', END);
    yield 2;
  }
  game.battle = null;
  return B;
}

function pickMeleeTarget(B, pref) {
  const gs = B.groups.filter(g => liveUnits(g).length);
  const reach = gs.slice(0, 2);
  let g = reach.includes(pref) ? pref : reach[0];
  return g || null;
}

// 逃走の成功率：基本75%。少人数なら上乗せし（倒れた仲間も数える）、動ける仲間の合計Lvが動ける魔物の合計Lv以上なら＋20%。
function escapeChance(party, B) {
  const small = { 1: 0.15, 2: 0.10, 3: 0.05 }[party.length] || 0;
  const ours = partyAble(party).reduce((s, c) => s + c.level, 0);
  const theirs = B.groups.reduce((s, g) => s + g.mon.lv * liveUnits(g).filter(u => !isBound(u)).length, 0);
  return Math.min(1, 0.75 + small + (ours >= theirs ? 0.20 : 0));
}

// 魔物がまだこちらに気づいていない（不意打ちの）ターンなら、必ず退ける
function* tryRun(game, B) {
  if (B.surprise === 'party' || R.chance(escapeChance(game.party, B))) { game.log('パーティは逃げ出した！', '', END); B.result = 'fled'; }
  else game.log('逃げ出そうとしたが、回り込まれた！');
  yield 1;
}

// 〈災厄の嵐〉が効いた相手に起きること（敵も味方も同じ割合）：大きなダメージ・即死・状態異常のどれか。CHAOS_HITS：1体について引く回数（同じものが重なれば1つ）
const CHAOS_DAMAGE = 0.3, CHAOS_KILL = 0.1, CHAOS_HITS = 2;
const CHAOS_ILL = 1 - CHAOS_DAMAGE - CHAOS_KILL;
const CHAOS = { damage: CHAOS_DAMAGE, dead: CHAOS_KILL, asleep: CHAOS_ILL * 0.25, paralyzed: CHAOS_ILL * 0.2, silenced: CHAOS_ILL * 0.25, afraid: CHAOS_ILL * 0.22, stoned: CHAOS_ILL * 0.08 };
// 効いた1体に、それぞれが起きる確率
export const CHAOS_ODDS = Object.fromEntries(Object.entries(CHAOS).map(([k, q]) => [k, 1 - (1 - q) ** CHAOS_HITS]));
const chaosKinds = () => new Set(Array.from({ length: CHAOS_HITS }, () => { let x = R.next(); for (const k in CHAOS) if ((x -= CHAOS[k]) < 0) return k; return 'stoned'; }));

// 気質で行動が変わったことを、その行動の行のすぐ前に伝える（utility.js の temperNote）。回数の上限は TEMPER_LOG。
// same：選んだときの相手のままか（倒れて別の相手に替えたときは、文と合わなくなるので出さない）
function* tellTemper(game, B, c, act, same = true) {
  const told = B.temperTold ||= [];   // この戦闘で出した仲間（出すたびに1つ足す）
  if (!act.note || !same || told.length >= TEMPER_LOG.battle || told.filter(id => id === c.id).length >= TEMPER_LOG.member) return;
  told.push(c.id);
  game.log(`${TEMPERS[c.temper].adj}${c.name}は${act.note}`, '', FX(P(c)));
  yield 1;
}

function* partyAction(game, B, c, act) {
  const party = game.party;
  if (c._afraid > 0 && R.chance(0.5)) { game.log(`${c.name}は体がすくんで動けない。`, 'bad', FX(P(c))); yield 1; return; }   // 魔物の怯えと同じ
  switch (act.type) {
    case 'fight': {
      const idx = party.indexOf(c);
      if (idx >= 3) { game.log(`${c.name}は身構えている。`); yield 1; return; }
      const g = pickMeleeTarget(B, act.group);
      if (!g) return;
      yield* tellTemper(game, B, c, act, g === act.group);
      const tgt = R.pick(liveUnits(g));
      const n = blows(c);
      let hits = 0, dmg = 0, hp = tgt.hp, killed = false;   // hp：攻撃のあとの残り。結果の行を出すときに相手に反映する
      const w = c.equip.weapon ? ITEMS[c.equip.weapon.id] : null;
      const slay = slays(w, g.mon);
      for (let i = 0; i < n && hp > 0; i++) {
        const roll = R.d(20);
        const need = meleeNeed(B, c, g, tgt);
        if (roll === 20 || (roll !== 1 && roll >= need)) {
          hits++;
          let d = Math.max(1, R.roll(weaponDice(c)) + strBonus(c));
          if ((tgt.asleep > 0 || tgt.paralyzed > 0) && !tgt.stoned) d *= 2;   // 動けない敵には当たりやすい。眠り・麻痺ならダメージも2倍
          if (slay) d *= 2;
          if (g.mon.flags.physHalf) d = Math.max(1, Math.ceil(d / 2));   // 硬い体・不定形・霊体：武器のダメージ半減
          d = scaredCut(c._afraid, d);
          dmg += d; hp -= d;
          // 忍者・名刀の急所攻撃
          const critP = critChance(c, w);
          if (hp > 0 && critP > 0 && !g.mon.flags.boss && R.chance(critP)) { hp = 0; killed = true; }
        }
      }
      // 外れは1行。命中と急所は「攻撃」の行と結果の行を、1行ずつ順に出す。倒したことも結果の行に入れる
      const atk = `${c.name}は${g.mon.name}を攻撃。`;
      if (hits === 0) game.log(`${atk}外れた。`, '', FX(P(c)));
      else {
        game.log(atk, '', FX(P(c)));
        yield 1;
        if (killed) game.log('急所を突いて、仕留めた！', 'good', FX(P(c), [[G(g), 'dmg']]));
        else game.log(`${hits}回ヒット、${dmg}のダメージ。${hp <= 0 ? '倒した！' : ''}${slay ? TAG_DOUBLE : ''}${g.mon.flags.physHalf || c._afraid > 0 ? TAG_HALF : ''}`, '', FX(P(c), [[G(g), 'dmg']]));
      }
      tgt.hp = hp;
      if (tgt.hp <= 0) onKill(B, g, tgt, c);
      else if (hits) tgt.asleep = 0;   // 眠りは、ダメージを受けると覚める（麻痺・石化は解けない）
      yield 1;
      return;
    }
    case 'spell': yield* castSpell(game, B, c, SPELL_BY_ID[act.spell], act.target, act); return;
    case 'parry': yield* tellTemper(game, B, c, act); B.parried.add(c); game.log(`${c.name}は防御の態勢をとった。`, '', FX(P(c))); yield 1; return;
    case 'item': {
      const it = ITEMS[act.item];
      const at = game.bag.findIndex(e => e.identified && e.id === act.item);   // 位置は、同じターンにほかの仲間が薬を使うとずれるので、品で探し直す
      const t = at >= 0 && aimAlly(party, it.use.effect, act.target, it.use.cures);
      if (!t) { game.log(`${c.name}は身構えている。`); yield 1; return; }
      game.usePotion(at, c, t);
      yield 1; return;
    }
  }
}

// 1回の打撃で斬りつける回数：〈疾風の剣〉がかかっていれば、その分だけ増える
const blows = (c) => numAttacks(c) + (c._haste || 0);
// 冒険者の打撃：1打が当たるのに必要な出目（20面ダイス。20は必ず当たり、1は必ず外れる）
const meleeNeed = (B, c, g, u) => 15 - hitBonus(c) - g.mon.ac - (g.acMod || 0) + (B.monAC || 0) + (u.acBuff || 0) - (isBound(u) ? 5 : 0);
// 特攻の武器が、その魔物に効くか
const slays = (w, m) => !!(w && w.slay && (w.slay === m.type || (w.slay === 'undead' && m.flags.undead) || (w.slay === 'caster' && (m.flags.mage || m.flags.priest))));

// 打撃1回（全部の打数）の成果の見込み：動ける相手1体の残りHPを、平均で何割削れるか（0〜1。急所で倒す見込みも含む）
export function meleeYield(B, c, g, u) {
  const w = c.equip.weapon ? ITEMS[c.equip.weapon.id] : null;
  const n = blows(c), hit = Math.max(1, Math.min(19, 21 - meleeNeed(B, c, g, u))) / 20;
  const dmg = Math.max(1, diceAvg(weaponDice(c)) + strBonus(c)) * (slays(w, g.mon) ? 2 : 1) * (g.mon.flags.physHalf ? 0.5 : 1);
  const crit = g.mon.flags.boss ? 0 : 1 - (1 - hit * critChance(c, w)) ** n;
  return 1 - (1 - Math.min(1, n * hit * dmg / u.hp)) * (1 - crit);
}
// 打撃1回（全部の打数）の見込み：相手の状態（眠り・麻痺・石化）を見ない、素のダメージの平均と分散、急所で倒す確率、1打の命中率
export function meleeOdds(B, c, g, acMod = 0, haste = c._haste || 0) {
  const w = c.equip.weapon ? ITEMS[c.equip.weapon.id] : null, dc = weaponDice(c);
  const need = meleeNeed(B, c, g, { acBuff: 0 }) - acMod;
  const n = numAttacks(c) + haste, hit = Math.max(1, Math.min(19, 21 - need)) / 20;
  const mul = (slays(w, g.mon) ? 2 : 1) * (g.mon.flags.physHalf ? 0.5 : 1);
  const d = Math.max(1, diceAvg(dc) + strBonus(c)) * mul, v = dc[0] * (dc[1] ** 2 - 1) / 12 * mul * mul;
  const crit = g.mon.flags.boss ? 0 : 1 - (1 - hit * critChance(c, w)) ** n;
  return { mean: n * hit * d, var: n * (hit * (v + d * d) - (hit * d) ** 2), crit, hit };
}
// 状態異常・即死の呪文が、その魔物1体に効く確率（呪文無効を含む）
export const spellHitChance = (B, sp, c, g) => (1 - resistRate(g.mon, B.resistCut)) * vsMon(sp, c, g.mon);

// 1打あたりの急所率。忍者は素手なら Lv×2%（上限40%）、武器を持っていても Lv×0.5%（上限10%）。
// 急所の付いた武器の値とは足さず、高いほうを使う
export function critChance(c, w) {
  const wc = w && w.crit ? w.crit : 0;
  if (c.cls !== 'ninja') return wc;
  return Math.max(wc, w ? Math.min(0.10, c.level * 0.005) : Math.min(0.40, c.level * 0.02));
}

// ダメージの行の最後に付ける印：耐性でダメージが半分になったら*軽減*、特攻の武器で2倍になったら*倍打*
const TAG_HALF = '*軽減*', TAG_DOUBLE = '*倍打*';

// 選んだ相手が、唱える前に倒れていたら、代わりの相手を選ぶ（いなければ null）。1人・1グループを狙わない呪文は true
function aimSpell(B, party, sp, target) {
  if (sp.target === 'enemy' || sp.target === 'group') {
    if (B.groups.includes(target) && liveUnits(target).length) return target;
    const works = (g) => (sp.effect === 'debuff' ? foeAcRoom(g) > 0 : affects(sp, g));
    return liveGroups(B).find(works) || null;
  }
  if (sp.target === 'ally') return aimAlly(party, sp.effect, target, sp.cures);
  return true;
}
// 味方1人への呪文・薬の相手。癒やすなら次に傷の深い仲間（HP75%未満）、治すなら同じ異常の仲間、守るなら前列の仲間に替える
function aimAlly(party, effect, target, cures = ['poison', 'paralyzed']) {
  const sick = (t) => (cures.includes('poison') && t.poison) || (cures.includes('paralyzed') && t.status === 'paralyzed');
  if (target && isAlive(target) && (effect !== 'cure' || sick(target)) && (effect !== 'haste' || !target._haste)) return target;
  const alive = party.filter(isAlive);
  if (effect === 'cure') return alive.find(sick) || null;
  if (effect === 'ac') return front(party).find(isAlive) || null;
  if (effect === 'haste') return front(party).find(t => canAct(t) && !t._haste) || null;
  return alive.filter(t => t.hp < t.maxhp * 0.75).sort((a, b) => a.hp / a.maxhp - b.hp / b.maxhp)[0] || null;
}

// 攻撃呪文のダメージを targets（[群れ, 1体] の並び）に与える。sure：呪文無効はもう判定した。aimedOf：そのグループで狙った数（省くと targets の数）
function spellDamage(game, B, c, sp, targets, sure = false, aimedOf = null) {
  // グループごとに「〇〇3体に6〜35のダメージ。2体を倒した！」の1行にまとめ、効かなかった分は次の行で伝える
  const byGroup = new Map();
  for (const [g, u] of targets) {
    const r = byGroup.get(g) || { ds: [], us: [], kills: 0, resisted: 0, n: 0 };
    byGroup.set(g, r); r.n++;
    if (!sure && isResisted(B, g)) { r.resisted++; continue; }
    let d = Math.round(R.roll(sp.dice) * (1 + statPct(c.stats.iq)));   // 知恵で増減する
    if (g.mon.flags.spellHalf) d = Math.max(1, Math.ceil(d / 2));   // 竜の鱗：攻撃呪文のダメージ半減
    d = scaredCut(c._afraid, d);
    u.hp -= d; r.ds.push(d); r.us.push([u, looksBound(u)]);
    if (u.hp <= 0) { r.kills++; onKill(B, g, u, c); }
    else u.asleep = 0;
  }
  for (const [g, r] of byGroup) {
    const aimed = aimedOf ? aimedOf(g) : r.n;
    if (r.ds.length) {
      let msg = `${counted(g, r.ds.length, aimed)}に${rangeStr(r.ds)}のダメージ。`;
      if (r.kills) msg += r.ds.length > 1 ? `${r.kills}体を倒した！` : '倒した！';
      if (g.mon.flags.spellHalf || c._afraid > 0) msg += TAG_HALF;
      game.log(msg, '', FX(null, [[G(g), 'dmg']], r.us));
    }
    logMissed(game, g, r.resisted, aimed);
  }
}

function* castSpell(game, B, c, sp, target, act = {}) {
  if (c._silenced) { game.log(`${c.name}は呪文を唱えられない！`, '', FX(P(c))); yield 1; return; }
  const party = game.party;
  const aimed = target;
  target = aimSpell(B, party, sp, target);
  if (!target) { game.log(`${c.name}は身構えている。`); yield 1; return; }   // 相手がいなくなり、代わりもいない：唱えずに回数を残す
  yield* tellTemper(game, B, c, act, !['ally', 'enemy', 'group'].includes(sp.target) || target === aimed);
  c.mp[sp.school][sp.lv - 1]--;
  game.log(`${c.name}は${spellLabel(sp)}を唱えた。`, 'spell', FX(P(c)));
  yield 1;
  switch (sp.effect) {
    case 'damage': {
      let targets = [];
      if (sp.target === 'enemy') { const g = B.groups.includes(target) && liveUnits(target).length ? target : liveGroups(B)[0]; if (g) targets = [[g, R.pick(liveUnits(g))]]; }
      else if (sp.target === 'group') { const g = B.groups.includes(target) && liveUnits(target).length ? target : liveGroups(B)[0]; if (g) targets = liveUnits(g).map(u => [g, u]); }
      else if (sp.target === 'all') { for (const g of liveGroups(B)) for (const u of liveUnits(g)) targets.push([g, u]); }
      if (sp.only === 'undead' && targets.length && !targets[0][0].mon.flags.undead) {
        logMissed(game, targets[0][0], targets.length, targets.length); yield 1; return;
      }
      spellDamage(game, B, c, sp, targets);
      yield 1; return;
    }
    case 'sleep': {
      const g = B.groups.includes(target) ? target : liveGroups(B)[0];
      if (!g) return;
      const pool = liveUnits(g), at = aimAt([g]), hit = new Map();
      if (!pool.length) return;
      for (const u of pool) {
        if (g.mon.flags.noSleep || g.mon.flags.boss || (isResisted(B, g))) continue;
        if (R.chance(vsMon(sp, c, g.mon))) { u.asleep = 1; addHit(hit, g, u); }
      }
      logResults(game, at, hit, 'は眠りに落ちた', 'st');
      yield 1; return;
    }
    case 'silence': {
      const gs = sp.target === 'all' ? liveGroups(B) : [B.groups.includes(target) ? target : liveGroups(B)[0]].filter(Boolean);
      if (!gs.length) return;
      const at = aimAt(gs), hit = new Map();
      for (const g of gs) for (const u of liveUnits(g)) if (!(isResisted(B, g)) && R.chance(vsMon(sp, c, g.mon))) { u.silenced = true; addHit(hit, g, u); }
      logResults(game, at, hit, 'は声が出なくなった', 'st');
      yield 1; return;
    }
    case 'death': {
      const g = B.groups.includes(target) ? target : liveGroups(B)[0];
      if (!g) return;
      const at = aimAt([g]), hit = new Map();
      for (const u of liveUnits(g)) {
        if (g.mon.lv > sp.maxLv || g.mon.flags.boss || (isResisted(B, g))) continue;
        if (R.chance(vsMon(sp, c, g.mon))) { addHit(hit, g, u); onKill(B, g, u, c); }
      }
      logResults(game, at, hit, 'の命を奪った', 'dmg');
      yield 1; return;
    }
    case 'dispel': {
      const g = B.groups.includes(target) ? target : liveGroups(B)[0];
      if (!g) return;
      const at = aimAt([g]), hit = new Map();
      if (g.mon.flags.undead) for (const u of liveUnits(g)) if (!g.mon.flags.boss && !isResisted(B, g) && R.chance(vsMon(sp, c, g.mon))) { addHit(hit, g, u); onKill(B, g, u, c); }
      logResults(game, at, hit, 'が塵と消えた', 'dmg');
      yield 1; return;
    }
    case 'ac': {
      const cs = sp.target === 'party' ? party.filter(isAlive) : [sp.target === 'self' ? c : target].filter(t => t && isAlive(t));
      if (!cs.length) { yield 1; return; }
      const before = new Map(cs.map(t => [t, acBuffOf(B, t)]));
      if (sp.target === 'party') addPartyAC(B, party, sp.amount);
      else { const [t] = cs; t._acBuff = (t._acBuff || 0) + Math.min(sp.amount, acRoom(B, t)); }
      // 実際に下がった分を伝える（上限に届いた仲間は、下がり方が小さくなる）
      const got = cs.map(t => [t, acBuffOf(B, t) - before.get(t)]).filter(([, d]) => d > 0);
      const who = sp.target === 'party' ? 'パーティ' : cs[0].name;
      if (got.length) game.log(`${who}の守りが固くなった（AC-${rangeStr(got.map(([, d]) => d))}）。`, '', FX(null, got.map(([t]) => [P(t), 'buff'])));
      else game.log(`${who}の守りは、これ以上固くならない。`);
      yield 1; return;
    }
    case 'haste': {
      target._haste = sp.amount;   // 重ねがけはできない
      game.log(`${target.name}の攻撃が速くなった（攻撃回数+${sp.amount}）。`, '', FX(null, [[P(target), 'buff']]));
      yield 1; return;
    }
    case 'ward': {
      B.ward = Math.min(WARD_MAX, (B.ward || 0) + wardAdd(c));
      game.log(`パーティは呪文と息を防ぐ結界に包まれた（${Math.round(B.ward * 100)}%軽減）。`, '', FX(null, party.filter(isAlive).map(x => [P(x), 'buff'])));
      yield 1; return;
    }
    case 'unresist': {
      B.resistCut = Math.min(RESIST_CUT_MAX, (B.resistCut || 0) + 1);
      game.log(`魔物たちの呪文抵抗力が弱まった（${Math.round(RESIST_CUT * 100)}%減）。`, '', FX(null, liveGroups(B).map(g => [G(g), 'st'])));
      yield 1; return;
    }
    case 'debuff':
    case 'fear': {
      const gs = sp.target === 'all' ? liveGroups(B) : [B.groups.includes(target) && liveUnits(target).length ? target : liveGroups(B)[0]].filter(Boolean);
      const at = aimAt(gs), scared = new Map(), got = [];   // ACは上限まで必ず変わるが、怯えは1体ごとに抵抗される（ボスは怯えない）
      for (const g of gs) {
        const up = Math.min(sp.amount, foeAcRoom(g));
        if (up > 0) { g.acMod = (g.acMod || 0) + up; got.push([g, up]); }
        if (sp.effect === 'fear') for (const u of liveUnits(g)) if (!g.mon.flags.boss && !(isResisted(B, g)) && R.chance(vsMon(sp, c, g.mon))) { u.afraid = 1; addHit(scared, g, u); }
      }
      const who = sp.target === 'all' ? '魔物たち' : (gs[0] ? gs[0].mon.name : '魔物');
      // 実際に上がった分を伝える。恐怖の呪文でACが上がらなければ、恐怖の結果だけを伝える
      const ups = got.length ? `（AC+${rangeStr(got.map(([, d]) => d))}）。` : '';
      if (ups) game.log(sp.effect === 'fear' ? `${who}に隙ができた${ups}` : `${who}は闇に包まれた${ups}`, '', FX(null, got.map(([g]) => [G(g), 'st'])));
      else if (sp.effect === 'debuff') game.log(`${who}の守りは、これ以上崩れない。`);
      else if (!scared.size) game.log(`${who}には効かなかった。`);
      logHits(game, at, scared, 'は恐怖した', 'st');
      yield 1; return;
    }
    case 'stone':
    case 'paralyze': {
      const g = B.groups.includes(target) && liveUnits(target).length ? target : liveGroups(B)[0];
      if (!g) return;
      let units = liveUnits(g);
      if (sp.target === 'enemy') { const free = units.filter(u => !u.stoned); units = [R.pick(free.length ? free : units)]; }   // 1体用は、まだ石になっていない相手を狙う
      const at = aimAt([g], () => units), hit = new Map();
      for (const u of units) {
        if (g.mon.flags.boss || (sp.effect === 'stone' && g.mon.flags.noStone) || (isResisted(B, g))) continue;
        if (!R.chance(vsMon(sp, c, g.mon))) continue;
        addHit(hit, g, u);
        bind(u, sp.effect === 'stone' ? 'stoned' : 'paralyzed');
      }
      logResults(game, at, hit, sp.effect === 'stone' ? 'は石になった' : 'は麻痺した', 'st');
      yield 1; return;
    }
    case 'deathOne':
    case 'deathGroup':
    case 'banish': {
      const g = B.groups.includes(target) && liveUnits(target).length ? target : liveGroups(B)[0];
      if (!g) return;
      const units = sp.effect === 'deathGroup' ? liveUnits(g) : [R.pick(liveUnits(g))];
      const at = aimAt([g], () => units), hit = new Map();
      for (const u of units) {
        if (g.mon.flags.boss || (sp.effect === 'banish' && g.mon.type !== 'demon') || (isResisted(B, g))) continue;
        if (R.chance(vsMon(sp, c, g.mon))) { addHit(hit, g, u); onKill(B, g, u, c); }
      }
      logResults(game, at, hit, 'の命を奪った', 'dmg');
      yield 1; return;
    }
    case 'chaos': {
      // 敵1体ごとに、大きなダメージ・即死・眠り・麻痺・沈黙・恐怖・石化のどれかをランダムに起こす（ボスには効かない）
      const { aimed } = aimAt(liveGroups(B)), struck = [];
      for (const g of liveGroups(B)) for (const u of liveUnits(g)) if (!g.mon.flags.boss && !isResisted(B, g) && R.chance(vsMon(sp, c, g.mon))) struck.push([g, u, chaosKinds()]);
      const did = new Map();   // 結果 → グループ → 魔物の配列
      const touched = new Set();   // 何かが起きた魔物
      const hit = (g, u, k) => { if (!did.has(k)) did.set(k, new Map()); addHit(did.get(k), g, u); touched.add(u); };
      for (const [g, u, ks] of struck) if (ks.has('dead') && !R.chance(killResist(g.mon))) { onKill(B, g, u, c); hit(g, u, 'の命を奪った'); }
      const burnt = struck.filter(([, u, ks]) => u.hp > 0 && ks.has('damage')).map(([g, u]) => [g, u]);
      for (const [, u] of burnt) touched.add(u);
      spellDamage(game, B, c, sp, burnt, true, g => aimed.get(g).length);
      const bound = new Map(struck.map(([, u]) => [u, looksBound(u)]));   // ここまでに出した行で伝えた、動けないかどうか
      for (const [g, u, ks] of struck) {
        if (u.hp <= 0) continue;
        if (ks.has('asleep') && !g.mon.flags.noSleep) { u.asleep = 1; hit(g, u, 'は眠りに落ちた'); }
        if (ks.has('paralyzed')) { bind(u, 'paralyzed'); hit(g, u, 'は麻痺した'); }
        if (ks.has('silenced')) { u.silenced = true; hit(g, u, 'は声が出なくなった'); }
        if (ks.has('afraid')) { u.afraid = 1; hit(g, u, 'は恐怖した'); }
        if (ks.has('stoned') && !g.mon.flags.noStone) { bind(u, 'stoned'); hit(g, u, 'は石になった'); }
      }
      for (const [k, m] of did) {
        logHits(game, { aimed, was: u => bound.get(u) }, m, k, k === 'の命を奪った' ? 'dmg' : 'st');
        if (['は眠りに落ちた', 'は麻痺した', 'は石になった'].includes(k)) for (const us of m.values()) for (const u of us) bound.set(u, true);
      }
      for (const [g, us] of aimed) logMissed(game, g, us.filter(u => !touched.has(u)).length, us.length);
      yield 1; return;
    }
    case 'deathAll': {
      const at = aimAt(liveGroups(B)), hit = new Map();
      for (const g of liveGroups(B)) for (const u of liveUnits(g)) {
        if (g.mon.flags.boss || isResisted(B, g)) continue;
        if (R.chance(vsMon(sp, c, g.mon))) { addHit(hit, g, u); onKill(B, g, u, c); }
      }
      logResults(game, at, hit, 'の命を奪った', 'dmg');
      yield 1; return;
    }
    case 'drain': {
      const g = B.groups.includes(target) && liveUnits(target).length ? target : liveGroups(B)[0];
      if (!g) return;
      const u = R.pick(liveUnits(g));
      if (g.mon.flags.boss || (isResisted(B, g))) { logMissed(game, g, 1, 1); yield 1; return; }
      const taken = scaredCut(c._afraid, drainAmount(u.hp));
      u.hp -= taken;
      if (taken > 0) u.asleep = 0;
      c.hp = Math.min(c.maxhp, c.hp + taken);
      game.log(`${g.mon.name}の生命力を${taken}吸い取った。`, '', FX(null, [[G(g), 'dmg'], [P(c), 'heal']]));
      yield 1; return;
    }
    case 'heal': {
      if (sp.target === 'party') {
        const hs = party.filter(isAlive).map(t => { const h = R.roll(sp.dice); t.hp = Math.min(t.maxhp, t.hp + h); return h; });
        game.log(`パーティの傷が${rangeStr(hs)}回復した。`, '', FX(null, party.filter(isAlive).map(x => [P(x), 'heal'])));
      } else {
        const t = target && isAlive(target) ? target : null;
        if (t) { const h = R.roll(sp.dice); t.hp = Math.min(t.maxhp, t.hp + h); game.log(`${t.name}の傷が${h}回復した。`, '', FX(null, [[P(t), 'heal']])); }
      }
      yield 1; return;
    }
    case 'fullheal': {
      const t = target;
      if (t && isAlive(t)) { t.hp = t.maxhp; t.poison = false; if (t.status === 'paralyzed' || t.status === 'stoned') t.status = 'ok'; game.log(`${t.name}の傷が完全に回復した。`, '', FX(null, [[P(t), 'heal']])); }
      yield 1; return;
    }
    case 'cure': {
      const t = target;
      if (t) {
        const cures = sp.cures || ['poison', 'paralyzed'];
        const names = [cures.includes('paralyzed') && t.status === 'paralyzed' ? '麻痺' : '', cures.includes('poison') && t.poison ? '毒' : ''].filter(Boolean);
        if (cures.includes('poison')) t.poison = false;
        if (cures.includes('paralyzed') && t.status === 'paralyzed') t.status = 'ok';
        game.log(names.length ? `${t.name}の${names.join('と')}が治った。` : `${t.name}には効かなかった。`, '', FX(null, [[P(t), 'heal']]));
      }
      yield 1; return;
    }
  }
}
// 敵の麻痺・石化：行動を飛ばす回数。敵の行動順が来るたびに1減り、0になると次から動ける（重ねてかけたら長いほう）
export const BIND_TURNS = { paralyzed: [2, 3], stoned: [2, 4] };
function bind(u, kind) {
  u[kind] = Math.max(u[kind] || 0, R.range(...BIND_TURNS[kind]));
}
export const isBound = (u) => u.asleep > 0 || u.paralyzed > 0 || u.stoned > 0;
// 画面の「動ける数」での、動けない姿か：自然に治った魔物（freed）は、ターンの終わりの、治ったことを伝える行までは動けない姿のまま見せる
const looksBound = (u) => isBound(u) || !!u.freed;

function onKill(B, g, u, killer) {
  u.hp = 0;
  if (!u.summoned) B.exp += g.mon.exp;
  B.gold += Math.round(g.mon.gold * (0.5 + R.next()));
  if (killer) killer.kills = (killer.kills || 0) + 1;
  if (g.mon.flags.boss) B.bossKilled = true;
}

// --- 魔物の行動 ---
// 魔物が唱える呪文（名前は呪文の定義から引くので、名前を変えると連動する）
// 状態異常の呪文の成功率（敵味方共通）：基本成功率 ＋（術者Lv − 対象Lv）× 3 ＋ 弱点補正。5〜95%
const STATUS_BASE = { nemuri: 50, shizume: 50, shizumari: 50, shibire: 50, nirami: 40, ishikure: 45, hirumi: 50, osore: 50, midare: 60, shinokaze: 30, inochitori: 65, shinotsukai: 30, shinigami: 50, harai: 55, akumabarai: 90 };
// 弱点補正：即死の呪文は、不死・悪魔・虫・巨像に効きにくい
const TOUGH_KIND = (mon) => ['undead', 'demon', 'insect', 'golem'].includes(mon.type) || !!mon.flags.undead;
const WEAK = { inochitori: (mon) => TOUGH_KIND(mon) ? -60 : 0, shinotsukai: (mon) => TOUGH_KIND(mon) ? -25 : 0 };
export function statusChance(spellId, casterLv, targetLv, weak = 0) {
  const p = (STATUS_BASE[spellId] ?? 50) + (casterLv - targetLv) * 3 + weak;
  return Math.max(5, Math.min(95, p)) / 100;
}
// 命を奪う・祓う呪文には、効いたあとに魔物も抵抗できる（冒険者の statusResist と同じ役目。HPに関係なく倒せるので、強い魔物ほど効きにくくする）
const KILLS = ['death', 'deathOne', 'deathGroup', 'deathAll', 'banish', 'dispel'];
export const killResist = (mon) => mon.lv * 0.02;
const vsMon = (sp, c, mon) => statusChance(sp.id, c.level, mon.lv, WEAK[sp.id] ? WEAK[sp.id](mon) : 0) * (KILLS.includes(sp.effect) ? 1 - killResist(mon) : 1);

// 〈生命の収奪〉が吸い取るHP（敵も味方も同じ）：1d8だけ残して、すべて
const drainAmount = (hp) => hp - Math.min(hp, R.d(8));
// 怯えている者（敵も味方も）は、与えるダメージも半分になる
const scaredCut = (afraid, d) => (afraid > 0 ? Math.ceil(d / 2) : d);

// 魔物の呪文。ダイスは味方が使う同じ呪文（data.js）と同じものを使う
const DC = (id) => SPELL_BY_ID[id].dice;
// 守りを崩す呪文：味方が使うときと同じだけACを上げる（魔物が使うと、どれもパーティ全体が相手）
const WEAKEN = (id) => ({ weaken: SPELL_BY_ID[id].amount, fear: SPELL_BY_ID[id].effect === 'fear' });
// 魔物が唱えたときの働き。どの魔物が唱えるかは data.js の foe（共通・指定した魔物だけ・使わない）で決まる
export const MON_ACT = {
  hibana: { single: DC('hibana') }, nemuri: { sleep: true },
  tsurara: { single: DC('tsurara') }, nirami: { stoneOne: true }, yamikumo: WEAKEN('yamikumo'),
  homura: { all: DC('homura') }, hirumi: WEAKEN('hirumi'),
  hyouga: { all: DC('hyouga') }, tsuranuki: { single: DC('tsuranuki') },
  raimei: { all: DC('raimei') }, ugachi: { single: DC('ugachi') }, shizumari: { silence: true },
  gouka: { all: DC('gouka') }, osore: WEAKEN('osore'),
  metsubou: { all: DC('metsubou') }, shinokaze: { kill: 'all' },
  tsubute: { single: DC('tsubute') }, iyashi: { heal: DC('iyashi') }, mamori: { ac: SPELL_BY_ID.mamori.amount },
  shizume: { silence: true }, kasumi: { ac: SPELL_BY_ID.kasumi.amount },
  naoshi: { heal: DC('naoshi') }, hogushi: { cures: ['paralyzed'] },
  seijin: { all: DC('seijin') }, ooiyashi: { heal: DC('ooiyashi') },
  ikazuchi: { single: DC('ikazuchi') }, shibire: { paralyze: true }, inochitori: { kill: 'one' },
  suitori: { drain: true }, kaifuku: { heal: 'full', cures: ['stoned', 'paralyzed'] },
  tenbatsu: { all: DC('tenbatsu') }, mimegumi: { heal: DC('mimegumi'), group: true }, shinotsukai: { kill: 'all' },
  ishikure: { stone: true },
  kagemi: { guard: SPELL_BY_ID.kagemi.amount, self: true }, katame: { guard: SPELL_BY_ID.katame.amount },
  shinigami: { kill: 'all', maxLv: SPELL_BY_ID.shinigami.maxLv }, midare: { chaos: true, burn: DC('midare') },
};
// 共通のリスト（foe: 'common'）：系統ごとに、呪文のレベル → 呪文
const actsOf = (foe) => Object.keys(MON_ACT).filter(id => SPELL_BY_ID[id].foe === foe).map(id => ({ id, ...MON_ACT[id] }));
const levelTable = (school) => [null, 1, 2, 3, 4, 5, 6, 7].map(l => l && actsOf('common').filter(sp => SPELL_BY_ID[sp.id].school === school && SPELL_BY_ID[sp.id].lv === l));
const MON_SPELLS = { mage: levelTable('mage'), priest: levelTable('priest') };
// 魔物の即死の呪文が冒険者1人の命を奪う確率。急所攻撃と同じく、成功しても冒険者が抵抗できる
const killChance = (id, m, t) => (t.level > (MON_ACT[id].maxLv ?? Infinity) ? 0 : statusChance(id, m.lv, t.level) * (1 - statusResist(t, m.lv)));

// 敵の攻撃の見積もり：いまの敵が1ターンに与えるダメージの期待値を、味方の残りHPに対する割合で返す（AIが呪文の使いどころを決めるのに使う）。
// 息と呪文は全員の残りHPと、打撃は狙われる前列の残りHPと比べる。眠り・麻痺・石化で動けない敵は数えない。
// 下の monsterAction の決まりに合わせているので、敵の攻撃の計算を変えたらここも直す
const avgOf = (xs, f) => xs.reduce((s, x) => s + f(x), 0) / Math.max(1, xs.length);
export function enemyPressure(game, B) {
  const alive = game.party.filter(isAlive);
  if (!alive.length) return 0;
  const targets = front(game.party).filter(isAlive);
  const cut = 1 - (B.ward || 0);
  let wide = 0, melee = 0;
  B.groups.forEach((g, idx) => {
    const m = g.mon, pb = breathRate(m), ps = castRate(m);
    // 打撃1回分（前の2グループだけが届く）
    const hit = idx > 1 ? 0 : avgOf(targets, t => {
      const need = 19 - m.lv * MON_HIT_LV - charAC(t, acBuffOf(B, t));
      const p = Math.min(0.95, Math.max(0.05, (21 - need) / 20));
      return p * m.atk.reduce((s, a) => s + diceAvg(a), 0);
    });
    const pool = ps ? monsterSpells(m, B, alive) : [];
    const spellDmg = (sp) => (sp.kill ? alive.reduce((s, c) => s + c.hp * killChance(sp.id, m, c), 0) / (sp.kill === 'one' ? alive.length : 1) : sp.single ? diceAvg(sp.single) : sp.all ? diceAvg(sp.all) * alive.length : sp.burn ? alive.reduce((s, c) => s + diceAvg(sp.burn) * CHAOS_ODDS.damage * statusChance(sp.id, m.lv, c.level) + c.hp * CHAOS_ODDS.dead * killChance(sp.id, m, c), 0) : 0);
    const spell = pool.reduce((s, sp) => s + sp.w * spellDmg(sp), 0) / Math.max(1, pool.reduce((s, sp) => s + sp.w, 0)) * cut;
    for (const u of g.units) {
      if (u.hp <= 0 || isBound(u)) continue;
      const act = u.afraid > 0 ? 0.25 : 1;   // 半分の確率で動けず、動けてもダメージは半分
      const breath = pb ? alive.reduce((s, c) => s + u.hp * m.breathShare * (1 - statusResist(c, m.lv) / 2), 0) * cut : 0;
      const cast = u.silenced ? 0 : ps;
      wide += act * (pb * breath + (1 - pb) * cast * spell);
      melee += act * (1 - pb) * (1 - cast) * hit;
    }
  });
  const hpOf = (cs) => Math.max(1, cs.reduce((s, c) => s + c.hp, 0));
  return wide / hpOf(alive) + melee / hpOf(targets);
}

// 魔物1体の1行動が味方に与える損失の見込み（有用度で行動を選ぶAIの物差し。単位は「仲間1人の死」＝1）。
// ダメージは、受けた仲間の残りHPに対する割合で数え、状態異常は LOSS_OF の重みで数える。
// V は味方の側の見込み（partyAC・ward と、仲間ごとの hp・ac の Map）。省くと、いまの状態で見る。
// 返す値は、魔物の残りHPと沈黙の確率から損失を出す関数。下の monsterAction の決まりに合わせている
export const LOSS_OF = { stone: 0.5, paralyze: 0.4, drain: 0.3, sleep: 0.2, silence: 0.15, afraid: 0.15, poison: 0.05, weaken: 0.2, heal: 0.15, guard: 0.05 };
const BACK_MELEE = 0.5;   // 打撃の届かない後ろの群れ：前が倒れれば出てくるので、打撃を半分に数える
export function monsterThreat(game, B, g, idx, V = B) {
  const hpOf = (c) => (V.hp && V.hp.has(c) ? V.hp.get(c) : c.hp), acOf = (c) => V.partyAC + (V.ac && V.ac.has(c) ? V.ac.get(c) : c._acBuff || 0);
  const m = g.mon, F = m.flags, L = LOSS_OF, alive = game.party.filter(isAlive);
  if (!alive.length) return () => 0;
  const targets = front(game.party).filter(isAlive), pb = breathRate(m), ps = castRate(m);
  const res = new Map(alive.map(c => [c, statusResist(c, m.lv)]));
  const share = (c, d) => Math.min(1, d / Math.max(1, hpOf(c)));
  const melee = (idx > 1 ? BACK_MELEE : 1) * avgOf(targets, t => {
    const need = 19 - m.lv * MON_HIT_LV - charAC(t, acOf(t));
    const p = Math.min(0.95, Math.max(0.05, (21 - need) / 20)), any = (1 - (1 - p) ** m.atk.length) * (1 - res.get(t));
    let x = share(t, p * m.atk.reduce((s, a) => s + diceAvg(a), 0));
    if (F.crit) x += any * (m.lv * 2 + 1) / 100;
    for (const k of ['stone', 'paralyze', 'drain', 'poison']) if (F[k]) x += any * specialRate(m, k) * L[k];
    return Math.min(1, x);
  });
  const sum = (f) => alive.reduce((s, c) => s + f(c), 0), cut = 1 - (V.ward || 0);
  const lossOf = (sp) => {
    const p = (c) => statusChance(sp.id, m.lv, c.level);
    if (sp.kill) return sum(c => killChance(sp.id, m, c)) / (sp.kill === 'one' ? alive.length : 1);
    if (sp.single) return sum(c => share(c, diceAvg(sp.single) * cut)) / alive.length;
    if (sp.all) return sum(c => share(c, diceAvg(sp.all) * cut));
    if (sp.drain) return sum(c => share(c, Math.max(0, hpOf(c) - 4.5) * cut)) / alive.length;
    if (sp.sleep) return sum(p) * L.sleep;
    if (sp.silence) return sum(c => (c._silenced || !(c.mp.mage.some(v => v > 0) || c.mp.priest.some(v => v > 0)) ? 0 : p(c))) * L.silence;
    if (sp.paralyze) return sum(p) * L.paralyze;
    if (sp.stone) return sum(p) * L.stone;
    if (sp.stoneOne) return sum(p) / alive.length * L.stone;
    if (sp.chaos) { const o = CHAOS_ODDS; return sum(c => o.damage * p(c) * share(c, diceAvg(sp.burn) * cut) + o.dead * killChance(sp.id, m, c)) + sum(p) * (o.asleep * L.sleep + o.paralyzed * L.paralyze + o.silenced * L.silence + o.afraid * L.afraid + o.stoned * L.stone); }
    if (sp.weaken) return L.weaken + (sp.fear ? sum(p) * L.afraid : 0);
    return sp.heal || sp.cures ? L.heal : L.guard;
  };
  const pool = ps ? monsterSpells(m, B, alive) : [];
  const spell = pool.reduce((s, sp) => s + sp.w * lossOf(sp), 0) / Math.max(1e-9, pool.reduce((s, sp) => s + sp.w, 0));
  const bs = (F.breathStone || 0) / 100 * L.stone, k = cut * m.breathShare;
  return (hp, silenced = 0) => {
    const cast = ps * (1 - silenced);
    const breath = pb ? sum(c => share(c, hp * k * (1 - res.get(c) / 2)) + bs * (1 - res.get(c))) : 0;
    return pb * breath + (1 - pb) * (cast * spell + (1 - cast) * melee);
  };
}

// 魔物が使う呪文のレベルの重み：使えるいちばん上のレベルから順に
export const SPELL_LEVEL_WEIGHTS = [50, 30, 20];

// 魔物が使う呪文の候補（使えるいちばん上のレベルから3段階）。w は選ばれる重みで、レベルの重みを同じレベルの候補で等分する。
// 使えるレベルが3つより少ないときや、候補のないレベルがあるときは、残ったレベルの重みの比で決まる。
// 魔術師と僧侶の両方の呪文を使う魔物は、それぞれのいちばん上のレベルから同じ重みを付ける。
// - 魔物ごとに「+id」で足した呪文は、いちばん上のレベルの候補に入り、「-id」で外した呪文は候補に入らない
// - 治療だけの呪文は、治す相手がいるときだけ候補に入る
// - 守りを崩す呪文と、魔物全体の守りの呪文は、それぞれ1回の戦闘に1度まで。1体の守りの呪文は、打撃の届く相手（前の2グループ）に1体1度まで
// - 相手のLvに上限のある即死の呪文は、そのLv以下の冒険者がいるときだけ候補に入る
// party は冒険者、u は唱える魔物（省くと、その魔物の種類の誰か1体が唱えられるかで見る）
export function monsterSpells(m, B, party = [], u = null) {
  const pool = [];
  const usable = (sp) => sp.guard ? !!monsterGuardTarget(B, sp, m, u) : sp.maxLv ? party.some(c => isAlive(c) && c.level <= sp.maxLv) : sp.ac ? !B.monAC : sp.weaken ? !B.weakened : sp.heal || !sp.cures || monsterHealTarget(B, sp);
  for (const school of ['mage', 'priest']) {
    const top = m.flags[school] || 0;
    for (let l = Math.max(1, top - SPELL_LEVEL_WEIGHTS.length + 1); l <= top; l++) {
      const own = l === top ? m.addSpells.filter(id => SPELL_BY_ID[id].school === school).map(id => ({ id, ...MON_ACT[id] })) : [];
      const spells = [...MON_SPELLS[school][l].filter(sp => !m.banSpells.includes(sp.id)), ...own].filter(usable);
      for (const sp of spells) pool.push({ ...sp, w: SPELL_LEVEL_WEIGHTS[top - l] / spells.length });
    }
  }
  return pool;
}

// 魔物が1体の守りを固める呪文をかける相手：打撃の届く前の2グループの、まだかかっていない仲間のうち、Lvの高いほう、同じならHPの多いほう。
// 自分用（self）は、唱える魔物だけが相手。いなければ null
function monsterGuardTarget(B, sp, m, u) {
  const all = liveGroups(B).slice(0, 2).flatMap(g => liveUnits(g).map(x => ({ g, u: x }))).filter(x => !x.u.acBuff);
  if (sp.self) return all.find(x => (u ? x.u === u : x.g.mon === m)) || null;
  return all.sort((a, b) => b.g.mon.lv - a.g.mon.lv || b.u.hp - a.u.hp)[0] || null;
}

// 魔物の回復・治療の呪文をかける相手（グループ用の回復は、その相手がいる群れにかける）：別の群れも含めた仲間から選ぶ。いなければ null。
// 治せる状態異常の仲間（Lvの高いほう、同じなら残りの回数が多いほう）→ HPが6割を切った仲間（割合の低いほう）の順
function monsterHealTarget(B, sp) {
  const all = B.groups.flatMap(g => liveUnits(g).map(u => ({ g, u })));
  for (const kind of sp.cures || []) {
    const sick = all.filter(x => x.u[kind] > 0).sort((a, b) => b.g.mon.lv - a.g.mon.lv || b.u[kind] - a.u[kind])[0];
    if (sick) return { ...sick, kind };
  }
  if (!sp.heal) return null;
  return all.filter(x => x.u.hp < x.u.max * 0.6).sort((a, b) => a.u.hp / a.u.max - b.u.hp / b.u.max)[0] || null;
}

// 逃げる特性（flee）の魔物は、深手を負う（残りHPが半分未満）か、パーティの平均レベルが自分のレベルより
// FLEE_GAP 以上高いと、自分の番に1体ずつ、この確率で逃げ出す（両方に当てはまっても、判定は1回）
const FLEE_GAP = 6, FLEE_CHANCE = 0.3;
const wantsToFlee = (game, m, u) => !!m.flags.flee && (u.hp < u.max / 2 || partyLevel(game) >= m.lv + FLEE_GAP);

function takeLife(game, t) { t.hp = 0; t.status = 'dead'; t.poison = false; game.log(`${t.name}は死んだ…`, 'bad', FX(null, [[P(t), 'dmg']])); }
function* monsterAction(game, B, g, u) {
  const m = g.mon;
  const party = game.party;
  if (isBound(u)) { for (const k of ['paralyzed', 'stoned']) if (u[k] > 0 && !--u[k] && !isBound(u)) u.freed = k; return; }   // freed：最後に治って動けるようになった状態異常
  if (u.afraid > 0 && R.chance(0.5)) { game.log(`${m.name}は体がすくんで動けない。`, '', FX(G(g))); yield 1; return; }
  const idx = B.groups.indexOf(g);
  // 逃走
  if (wantsToFlee(game, m, u) && R.chance(FLEE_CHANCE)) { u.hp = 0; game.log(`${m.name}は逃げ出した。`, '', FX(G(g))); yield 1; return; }
  // 仲間を呼ぶ
  if (m.flags.call && g.units.length < 6 && R.chance(0.12)) { { const nu = makeGroup(m, 1).units[0]; nu.summoned = true; g.units.push(nu); } game.log(`${m.name}は仲間を呼んだ！`, 'bad', FX(G(g))); yield 1; return; }
  // ブレス
  if (m.flags.breath && R.chance(breathRate(m))) {
    game.log(`${m.name}は息を吐きかけた！`, 'bad', FX(G(g)));
    yield 1;
    const base = Math.max(2, Math.floor(u.hp * m.breathShare));
    const hits = [], poisoned = [], stoned = [];
    for (const c of party) {
      if (!isAlive(c)) continue;
      hits.push([c, wardCut(B, scaredCut(u.afraid, R.chance(statusResist(c, m.lv)) ? Math.floor(base / 2) : base))]);
      if (m.flags.poison && R.chance(0.5) && !R.chance(statusResist(c, m.lv)) && !c.poison) poisoned.push(c);
    }
    damageParty(game, hits);
    logEach(game, poisoned.filter(isAlive), 'は毒に冒された。', 'bad', c => { c.poison = true; });
    if (m.flags.breathStone) for (const c of party) if (isAlive(c) && c.status !== 'stoned' && R.chance(m.flags.breathStone / 100) && !R.chance(statusResist(c, m.lv))) stoned.push(c);
    logEach(game, stoned, 'は石になった。', 'bad', become('stoned'));
    yield 1; return;
  }
  // 呪文
  const mlv = m.flags.mage || 0, plv = m.flags.priest || 0;
  let pool;
  if ((mlv || plv) && !u.silenced && B.surprise !== 'monster' && R.chance(castRate(m)) && (pool = monsterSpells(m, B, party, u)).length) {
    let sp = R.weighted(pool, x => x.w);
    if (sp.heal && !monsterHealTarget(B, sp)) sp = pool.find(s => !s.heal && !s.cures) || sp;
    game.log(`${m.name}は${spellLabel(SPELL_BY_ID[sp.id])}を唱えた。`, 'bad', FX(G(g)));
    yield 1;
    const alive = party.filter(isAlive);
    // 攻撃呪文は、単体も全体も抵抗で半減せず、信仰で増減する
    const spellHit = (t, dice) => wardCut(B, scaredCut(u.afraid, Math.round(R.roll(dice) * (1 - statPct(t.stats.pie)))));
    if (sp.single) { const t = R.pick(alive); if (t) damageChar(game, t, spellHit(t, sp.single)); }
    else if (sp.all) damageParty(game, alive.map(t => [t, spellHit(t, sp.all)]));
    else if (sp.sleep) { const hit = []; for (const t of alive) if (t.status === 'ok' && R.chance(statusChance(sp.id, m.lv, t.level))) hit.push(t); if (hit.length) logEach(game, hit, 'は眠りに落ちた。', 'bad', become('asleep')); else game.log('パーティには効かなかった。'); }
    else if (sp.silence) { const hit = []; for (const t of alive) if (R.chance(statusChance(sp.id, m.lv, t.level))) hit.push(t); if (hit.length) logEach(game, hit, 'は声が出なくなった。', 'bad', t => { t._silenced = true; }); else game.log('パーティには効かなかった。'); }
    else if (sp.paralyze) { const hit = []; for (const t of alive) if (t.status === 'ok' && R.chance(statusChance(sp.id, m.lv, t.level))) hit.push(t); if (hit.length) logEach(game, hit, 'は麻痺した。', 'bad', become('paralyzed')); else game.log('パーティには効かなかった。'); }
    else if (sp.stone) { const hit = []; for (const t of alive) if (t.status !== 'stoned' && R.chance(statusChance(sp.id, m.lv, t.level))) hit.push(t); if (hit.length) logEach(game, hit, 'は石になった。', 'bad', become('stoned')); else game.log('パーティには効かなかった。'); }
    else if (sp.weaken) {
      B.partyAC -= sp.weaken; B.weakened = true;
      game.log(sp.fear ? `パーティに隙ができた（AC+${sp.weaken}）。` : `パーティは闇に包まれた（AC+${sp.weaken}）。`, 'bad', FX(null, alive.map(t => [P(t), 'st'])));
      if (sp.fear) {   // ACは必ず上がるが、怯えは1人ずつ抵抗できる
        const hit = alive.filter(t => R.chance(statusChance(sp.id, m.lv, t.level)));
        if (hit.length) logEach(game, hit, 'は恐怖した。', 'bad', t => { t._afraid = 1; });
      }
    }
    else if (sp.stoneOne) { const t = R.pick(alive.filter(x => x.status !== 'stoned')); if (t && R.chance(statusChance(sp.id, m.lv, t.level))) { t.status = 'stoned'; logEach(game, [t], 'は石になった。', 'bad'); } else game.log(`${t ? t.name : 'パーティ'}には効かなかった。`); }
    else if (sp.ac) { B.monAC = (B.monAC || 0) + sp.ac; game.log(`魔物たちの守りが固くなった（AC-${sp.ac}）。`, 'bad', FX(null, liveGroups(B).map(x => [G(x), 'buff']))); }
    else if (sp.guard) { const { g: tg, u: t } = monsterGuardTarget(B, sp, m, u); t.acBuff = sp.guard; game.log(`${tg.mon.name}の守りが固くなった（AC-${sp.guard}）。`, 'bad', FX(null, [[G(tg), 'buff']])); }
    else if (sp.chaos) {   // 起きることと割合は、冒険者が唱えたときと同じ。即死だけは、ほかの即死の呪文と同じく冒険者が抵抗できる
      const struck = alive.filter(t => R.chance(statusChance(sp.id, m.lv, t.level))).map(t => [t, chaosKinds()]);
      const slain = struck.filter(([t, ks]) => ks.has('dead') && !R.chance(statusResist(t, m.lv))).map(([t]) => t);
      for (const t of slain) takeLife(game, t);
      const burnt = struck.filter(([t, ks]) => isAlive(t) && ks.has('damage')).map(([t]) => [t, spellHit(t, sp.burn)]);
      damageParty(game, burnt);
      const DID = { asleep: 'は眠りに落ちた。', paralyzed: 'は麻痺した。', silenced: 'は声が出なくなった。', afraid: 'は恐怖した。', stoned: 'は石になった。' };
      let any = false;
      for (const k in DID) for (const [t, ks] of struck) {
        if (!isAlive(t) || !ks.has(k)) continue;
        if (k === 'silenced') t._silenced = true;
        else if (k === 'afraid') t._afraid = 1;
        else if (k === 'stoned' ? t.status !== 'stoned' : t.status === 'ok') t.status = k;
        else continue;
        logEach(game, [t], DID[k], 'bad'); any = true;
      }
      if (!slain.length && !burnt.length && !any) game.log('パーティには効かなかった。');
    }
    else if (sp.kill) {
      const aimed = sp.kill === 'one' ? [R.pick(alive)] : alive;
      const hit = aimed.filter(t => R.chance(killChance(sp.id, m, t)));
      for (const t of hit) takeLife(game, t);
      if (!hit.length) game.log(`${sp.kill === 'one' ? aimed[0].name : 'パーティ'}には効かなかった。`);
    }
    else if (sp.drain) { const t = R.pick(alive); if (t) { const d = wardCut(B, scaredCut(u.afraid, drainAmount(t.hp))); u.hp = Math.min(u.max, u.hp + d); damageChar(game, t, d); } }
    else if (sp.heal && sp.group) {
      const { g: tg } = monsterHealTarget(B, sp) || { g };
      const hs = liveUnits(tg).map(x => { const h = R.roll(sp.heal); x.hp = Math.min(x.max, x.hp + h); return h; });
      game.log(`${tg.mon.name}${liveUnits(tg).length > 1 ? 'たち' : ''}の傷が${rangeStr(hs)}回復した。`, '', FX(null, [[G(tg), 'heal']]));
    }
    else if (sp.heal || sp.cures) {
      const { g: tg, u: t, kind } = monsterHealTarget(B, sp) || { g, u };
      const full = sp.heal === 'full', h = sp.heal && !full ? R.roll(sp.heal) : 0;
      if (sp.heal) t.hp = full ? t.max : Math.min(t.max, t.hp + h);
      for (const k of sp.cures || []) t[k] = 0;
      game.log(`${tg.mon.name}の${kind ? (kind === 'stoned' ? '石化' : '麻痺') + 'が治った' : `傷が${full ? '完全に' : h}回復した`}。`, kind ? 'bad' : '', FX(null, [[G(tg), 'heal']]));
    }
    yield 1; return;
  }
  // 打撃：前列にいる（グループ番号0,1）魔物のみ
  if (idx > 1) return;
  // 狙うのは前の3人だけ。3人とも倒れたら、ターンの終わりに隊列を組み直すまで、打撃は後列に届かない
  const targets = front(party).filter(isAlive);
  if (!targets.length) return;
  const t = R.pick(targets);
  let hits = 0, dmg = 0;
  for (const a of m.atk) {
    const roll = R.d(20);
    const need = 19 - m.lv * MON_HIT_LV - charAC(t, acBuffOf(B, t) + parryOf(B, t)) + (t.status === 'asleep' || t.status === 'paralyzed' ? -5 : 0);
    if (roll === 20 || (roll !== 1 && roll >= need)) { hits++; dmg += R.roll(a) * (t.status === 'asleep' ? 2 : 1); }
  }
  dmg = scaredCut(u.afraid, dmg);
  const atk = `${m.name}は${t.name}を攻撃。`;
  if (!hits) { game.log(`${atk}外れた。`, '', FX(G(g))); yield 1; return; }
  // 急所攻撃：打撃に耐えたときに判定する。急所なら即死なので、命中回数とダメージは出さない
  if (t.hp > dmg && m.flags.crit && R.chance((m.lv * 2 + 1) / 100) && !R.chance(statusResist(t, m.lv))) {
    game.log(atk, '', FX(G(g)));
    yield 1;
    t.hp = 0; t.status = 'dead'; t.poison = false;
    game.log(`急所を突かれた！${t.name}は死んだ…`, 'bad', FX(G(g), [[P(t), 'dmg']]));
    yield 1; return;
  }
  game.log(atk, '', FX(G(g)));
  yield 1;
  damageChar(game, t, dmg, () => game.log(`${hits}回ヒット、${dmg}のダメージ。`, 'hurt', FX(G(g), [[P(t), 'dmg']])));
  if (isAlive(t)) {
    // 特殊攻撃：打撃が当たったら、種類ごとの発生率で判定し、さらに抵抗に失敗したらかかる
    const fires = (k) => R.chance(specialRate(m, k)) && !R.chance(statusResist(t, m.lv));
    if (m.flags.poison && !t.poison && fires('poison')) { t.poison = true; game.log(`${t.name}は毒に冒された。`, 'bad', FX(null, [[P(t), 'st']])); }
    if (m.flags.stone && t.status !== 'stoned' && fires('stone')) { t.status = 'stoned'; game.log(`${t.name}は石になった。`, 'bad', FX(null, [[P(t), 'st']])); }
    if (m.flags.paralyze && t.status === 'ok' && fires('paralyze')) { t.status = 'paralyzed'; game.log(`${t.name}は麻痺した。`, 'bad', FX(null, [[P(t), 'st']])); }
    if (m.flags.drain && fires('drain')) { const was = t.level; drainLevel(t, m.flags.drain); if (t.level < was) game.log(`${t.name}はレベルを下げられた！（Lv${was}→${t.level}）`, 'bad', FX(null, [[P(t), 'st']])); }
  }
  yield 1;
}

// 魔物の呪文への抵抗（〈破魔の祈り〉で下がる）
function isResisted(B, g) {
  const r = resistRate(g.mon, B.resistCut);
  return r > 0 && R.chance(r);
}
// 味方の守りの呪文で下がるACの上限：〈守護の聖域〉・全体の守り（どちらも B.partyAC）と、1人分の守り（_acBuff）を合わせて数える。
// 全体の守りが重なって上限を超える分は、1人分から引く。合計はいつも上限以下なので、敵の守りを崩す呪文は、書いてある量だけ必ず効く
export const AC_BUFF_MAX = 5;
export const acBuffOf = (B, c) => B.partyAC + (c._acBuff || 0);
export const acRoom = (B, c) => Math.max(0, AC_BUFF_MAX - acBuffOf(B, c));   // あと何下げられるか
// 防御：そのターンのあいだ、ACが下がる（守りの呪文の上限とは別に数える）。敵味方の誰よりも先に構える。眠りや麻痺などで動けなくなると、効き目もなくなる
export const PARRY_AC = 5, PARRY_INIT = 100;
export const parryOf = (B, c) => (B.parried?.has(c) && canAct(c) ? PARRY_AC : 0);
// 魔物の1打が、その仲間に当たる確率。buff：呪文や防御で下がっているAC
export const blowChance = (m, c, buff) => Math.min(0.95, Math.max(0.05, (21 - (19 - m.lv * MON_HIT_LV - charAC(c, buff))) / 20));
function addPartyAC(B, party, amount) {
  B.partyAC = Math.max(B.partyAC, Math.min(AC_BUFF_MAX, B.partyAC + amount));
  for (const c of party) c._acBuff = Math.min(c._acBuff || 0, Math.max(0, AC_BUFF_MAX - B.partyAC));
}
// 魔物の守りを崩す呪文で上がるACの上限：1グループごとに、〈惑わしの闇〉〈恐れの幻影〉〈恐怖の帳〉を合わせて数える
export const FOE_AC_MAX = 5;
export const foeAcRoom = (g) => Math.max(0, FOE_AC_MAX - (g.acMod || 0));   // あと何上げられるか
// 味方の障壁〈魔導の結界〉：魔物の呪文と息のダメージを減らす。状態異常や即死は防がない
export const WARD_MAX = 0.4;   // 重ねがけの上限
export const WARD_MIN_GAIN = 0.05;   // AIは、軽減がこれ以上増えるときだけ重ねる
export const wardAdd = (c) => Math.min(0.22, 0.13 + c.level * 0.005);   // 1回で増える分
const wardCut = (B, d) => Math.max(0, Math.round(d * (1 - (B.ward || 0))));

export const rangeStr = (ds) => { const lo = Math.min(...ds), hi = Math.max(...ds); return lo === hi ? `${lo}` : `${lo}〜${hi}`; };

// 何人かにまとめてダメージを与える。生きている全員が受けたときはログを1行にまとめ（倒れた仲間は1人ずつ書く）、一部だけなら1人ずつ書く
// hits: [[仲間, ダメージ], ...]
export function damageParty(game, hits) {
  hits = hits.filter(([c]) => isAlive(c));
  if (!hits.length) return;
  const everyone = hits.length === game.party.filter(isAlive).length && hits.length > 1;
  if (!everyone) { for (const [c, d] of hits) damageChar(game, c, d); return; }
  for (const [c, d] of hits) wound(c, d);
  game.log(`パーティは${rangeStr(hits.map(([, d]) => d))}のダメージを受けた。`, 'hurt', FX(null, hits.map(([c]) => [P(c), 'dmg'])));
  for (const [c] of hits) fallIfDown(game, c);
}

// 状態異常などの結果を、仲間の名前ごとに1行ずつ示す。apply：その仲間への効き目。
// パーティ欄は、ログを出したときの姿を行と同時に見せる（main.js）ので、仲間の値は、それを伝える行のすぐ前に1人ずつ変える
export const logEach = (game, cs, text, cls = '', apply = () => {}, kind = 'st') => { for (const c of cs) { apply(c); game.log(`${c.name}${text}`, cls, FX(null, [[P(c), kind]])); } };
const become = (status) => (c) => { c.status = status; };
// 眠っている冒険者は、魔物と同じく、ダメージを受けると覚める（毒の1ダメージでは覚めない）
const wound = (c, d) => { c.hp = Math.max(0, c.hp - d); if (d > 0 && c.status === 'asleep') c.status = 'ok'; };

// say：ダメージを伝える行（省くと「〇〇は12のダメージを受けた。」）
export function damageChar(game, c, d, say = () => game.log(`${c.name}は${d}のダメージを受けた。`, 'hurt', FX(null, [[P(c), 'dmg']]))) {
  if (!isAlive(c)) return;
  wound(c, d);
  say();
  fallIfDown(game, c);
}
function fallIfDown(game, c) {
  if (c.hp > 0) return;
  c.status = 'dead'; c.poison = false;
  game.log(`${c.name}は死んだ…`, 'bad');
}
