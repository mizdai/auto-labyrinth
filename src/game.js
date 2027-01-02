// ゲーム全体の状態と進行（AIによる自動進行）
import { temperFor } from './temper.js';
import { floorName } from './floorname.js';
import { townNames } from './townname.js';
import { Rng, R, diceAvg } from './rng.js';
import { CLASSES, SPELLS, SPELL_BY_ID, spellLabel, OLD_SPELLS, INN_ROOMS, TEMPLE_COST, STAT_NAMES, ALIGN_NAMES, STATUS_NAMES } from './data.js';
import { ITEMS, SLOTS, SHOP_BASE, itemName, BAG_MAX, BAG_READY, identifyFee, RARE_WEIGHT } from './items.js';
import {
  isAlive, die, canAct, restoreMP, tryLevelUp, rowOf, itemScore, canEquip,
  canCast, roleOf, ninjaWantsBare, getNextId, setNextId, maxSlots, charAC, changeClass, promoteClass, charValue, knowsSpell, passWeeks,
  KINDS, KIND_NAMES, headcountTotals, createRecruit, numAttacks, weaponDice, strBonus,
} from './character.js';
import { getFloor, findPath, W, H, DX, DY, DIR_NAMES, MAX_FLOOR, MAP_VERSION, THEME_VERSION, firstChangedFloor, OPEN } from './dungeon.js';
import { battle, makeEncounter, bossEncounter, BOSSES, BOSS_IDS, damageChar, damageParty, logEach, critChance, rangeStr, acBuffOf, parryOf } from './combat.js';
import { MONSTERS } from './monsters.js';
// 上へ戻るときの転移装置の選び方：1階を通り抜ける平均的な歩数（地図の分からない階の見積もり）、
// HPがこの割合を下回ったら、転移装置への寄り道は階段よりこの歩数多いところまで
const CROSS_GUESS = 44, LOW_HP = 0.4, LIFT_DETOUR = 12;
import {
  shouldReturn, healPotion, curePotion, targetFloor, readyFor, campPlan, canCureStone, canCureFallen, partyCondition, policy, partyLevel, recommendedLevel, strengthLevel, classChangePlan, promoteTarget, recruitAlign, rebuilding,
} from './ai.js';

export const SAVE_KEY = 'autoLabyrinth.save.v1';
const POTION_SPARE = 3;   // 薬は、蘇生代などの備えを除いた所持金が、その値段のこの倍数を超えるときだけ買い足す
// ログに添える強調表示（combat.js と同じ形）：cs の仲間を kind で光らせ、actor がいれば行動した者として印す
// 1人だけを癒やす呪文か（回復・全回復・解毒や解縛）
const HEAL_ONE = (sp) => (sp.effect === 'heal' && sp.target !== 'party') || sp.effect === 'fullheal' || sp.effect === 'cure';
const FXP = (cs, kind, actor = null) => ({ a: actor ? { p: actor.id } : null, t: cs.filter(Boolean).map(c => [{ p: c.id }, kind]) });

// 編成方針：系統ごとに何人ほしいか（戦士系 W・僧侶系 P・魔術師系 M・盗賊系 T。司教は僧侶系と魔術師系に0.5ずつ）。
// slots は新しい冒険の最初の6人の系統（B は司教）
export const FORMATIONS = {
  auto:     { name: 'おまかせ' },   // 周回ごとに autoFormation が決める
  melee:    { name: '直接戦闘重視', slots: ['W', 'W', 'W', 'P', 'T', 'M'], target: { W: 3, P: 1, M: 1, T: 1 } },
  attack:   { name: '攻撃呪文重視', slots: ['W', 'W', 'P', 'T', 'M', 'M'], target: { W: 2, P: 1, M: 2, T: 1 } },
  heal:     { name: '回復呪文重視', slots: ['W', 'W', 'P', 'P', 'T', 'M'], target: { W: 2, P: 2, M: 1, T: 1 } },
  standard: { name: '鑑定重視', slots: ['W', 'W', 'P', 'T', 'M', 'B'], target: { W: 2, P: 1.5, M: 1.5, T: 1 } },
};
// 前の「パーティ構成」の設定からの読み替え
const OLD_COMPOSITION = { good: 'standard', evil: 'standard', warrior: 'melee', magic: 'attack' };
export const formationKey = (settings) => { const k = OLD_COMPOSITION[settings.composition] || settings.composition; return FORMATIONS[k] ? k : 'standard'; };
export const formationOf = (settings, seed) => { const k = formationKey(settings); return k === 'auto' ? autoFormation(seed) : FORMATIONS[k]; };
// 「おまかせ」の編成：戦士系・僧侶系・盗賊系・魔術師系を1人ずつと、残り2人（それぞれ戦士系50%・僧侶系20%・魔術師系20%・司教10%）。
// 周回のシードから専用の乱数で決めるので、同じ冒険のあいだは変わらず、ゲーム進行用の乱数も使わない
const autoCache = new Map();
export function autoFormation(seed) {
  if (!autoCache.has(seed)) {
    const r = new Rng((seed ^ 0x5f3759df) >>> 0), slots = ['W', 'P', 'T', 'M'];
    for (let i = 0; i < 2; i++) { const x = r.next(); slots.push(x < 0.5 ? 'W' : x < 0.7 ? 'P' : x < 0.9 ? 'M' : 'B'); }
    slots.sort((a, b) => 'WPTMB'.indexOf(a) - 'WPTMB'.indexOf(b));
    const n = (k) => slots.filter(s => s === k).length;
    autoCache.set(seed, { name: FORMATIONS.auto.name, slots, target: { W: n('W'), P: n('P') + n('B') / 2, M: n('M') + n('B') / 2, T: n('T') } });
  }
  return autoCache.get(seed);
}
// 目標編成の表示（略号は系統。実際の仲間の職業とは別）
const KIND_ABBR = { W: '戦', P: '僧', T: '盗', M: '魔', B: '司' };
export const formationText = (settings, seed) => formationOf(settings, seed).slots.map(k => KIND_ABBR[k]).join('・');

// 設定の項目がない古いセーブは、これまでの初期値のまま続ける
const OLD_DEFAULTS = { composition: 'standard', alignPolicy: 'auto' };
export const DEFAULT_SETTINGS = { policy: 'normal', spellUse: 'normal', chest: 'auto', composition: 'auto', speed: 2, friendly: 'auto', alignPolicy: 'random' };

// キャラ加入時の性格方針
export const ALIGN_POLICIES = {
  auto: { name: 'おまかせ（パーティに合わせる）' },
  G: { name: '善のみ', w: { G: 1, N: 0, E: 0 } },
  Gish: { name: '善寄り', w: { G: 0.7, N: 0.15, E: 0.15 } },
  Eish: { name: '悪寄り', w: { G: 0.15, N: 0.15, E: 0.7 } },
  E: { name: '悪のみ', w: { G: 0, N: 0, E: 1 } },
  random: { name: 'ランダム', w: { G: 1 / 3, N: 1 / 3, E: 1 / 3 } },
};
// 性格方針で新人の性格を決める（おまかせなら null）。職業の条件でなれない性格なら、なれる性格の中から中立を優先
export function policyAlign(cls, key) {
  const P = ALIGN_POLICIES[key];
  if (!P || !P.w) return null;
  const allowed = CLASSES[cls].align;
  let r = R.next(), want = 'G';
  for (const a of ['G', 'N', 'E']) { r -= P.w[a]; if (r < 0) { want = a; break; } }
  if (allowed.includes(want)) return want;
  if (allowed.includes('N')) return 'N';
  // 方針で選べる性格（重みのある性格）で就けない職業（「善のみ」の忍者など）は、なれないことを示す
  return allowed.split('').some(a => P.w[a] > 0) ? allowed.split('').find(a => P.w[a] > 0) : 'X';
}
// 新人がその職業に就くときの性格を返す関数を作る（就けなければ null）。
//  性格方針がおまかせ：pref（パーティで多い性格）。その職業になれなければ中立、それもだめなら就けない
//  それ以外：方針で性格を1つ決め（全部の職業で同じ）、その職業になれなければ中立、方針で選べる別の性格、それもだめなら就けない
function recruitAlignOf(key, pref) {
  const P = ALIGN_POLICIES[key];
  let want = pref;
  if (P && P.w) { let r = R.next(); want = 'G'; for (const a of ['G', 'N', 'E']) { r -= P.w[a]; if (r < 0) { want = a; break; } } }
  return (cls) => {
    const allowed = CLASSES[cls].align;
    if (allowed.includes(want)) return want;
    if (allowed.includes('N')) return 'N';
    if (P && P.w) { const alt = allowed.split('').find(a => P.w[a] > 0); return alt || null; }
    return null;
  };
}
// 系統ごとの不足から、次に雇う系統を決める（司教 B は、僧侶系と魔術師系がどちらも0.5以上1未満足りないとき）
function nextKind(target, have) {
  const d = Object.fromEntries(KINDS.map(k => [k, target[k] - have[k]]));
  if (d.P >= 0.5 && d.M >= 0.5 && d.P < 1 && d.M < 1) return 'B';
  return KINDS.reduce((best, k) => d[k] > d[best] + 1e-9 ? k : best, KINDS[0]);
}
// 系統ごとの新人の職業（編成の見直しで、雇ったあとの編成を見積もるのに使う）
const KIND_CLASS = { W: 'fighter', P: 'priest', M: 'mage', T: 'thief' };
// 友好的な相手への対応
export const FRIENDLY_POLICIES = { auto: 'おまかせ', fight: '襲いかかる', leave: '立ち去る', random: 'ランダム' };

// 経歴：キャラの人生の節目を、そのときの年齢とともに c.bio に残す（加入・転職・離脱と復帰・全滅・迷宮の主の討伐）
function addBio(c, text, age = c.age, extra = {}) { (c.bio || (c.bio = [])).push({ age, text, ...extra }); }
const joinText = (c) => `${ALIGN_NAMES[c.align]}の${CLASSES[c.cls].name}として加入${c.bonus != null ? `（ボーナスポイント${c.bonus}）` : ''}`;

// 罠を外せる仲間（盗賊・忍者）
const isTrapper = (c) => c.cls === 'thief' || c.cls === 'ninja';
const canHeal = (c) => maxSlots(c).priest.some(n => n > 0);

export const RESERVE_MAX = 20;   // 控えの冒険者の上限（町に戻ったとき、超えた分は有用さの低い者から引退・埋葬）

// 仲間ごとの「参加」の設定（c.join。なければおまかせ）。町に戻ったときの入れ替えで効く
//  first：レベルが低くても、同じ役目の仲間より先にパーティへ入れる。rest：パーティから外し、選び直すまで酒場で休ませる（引退・埋葬もしない）
export const JOIN_NAMES = { auto: 'おまかせ', rest: '酒場で待機', first: '優先して参加' };
export const REST_MAX = 10;   // 「酒場で待機」にできる人数。控えの上限より少なくして、あふれたときに整理できる控えを残す
export const joinOf = (c) => c.join || 'auto';
const joinRank = (c) => ({ first: 1, rest: -1 }[c.join] || 0);

// 失われた冒険者の記録の上限（超えたら古い順に消し、人数だけが残る）。1人およそ900字で、保存が大きくなりすぎないように
export const LOST_MAX = 300;

// 帰り道で、逃げた玄室を通るしかないとき：入り直すときと、帰還の呪文を唱えるときに出す文
const CANT_AVOID = '帰るにはここを避けられない。';
// 帰り道で、逃げた玄室に入り直してからも、逃げてよい回数
const LAIR_RETRY = 2;
// 逃げた玄室に入り直すのに要る、HPの合計の割合と、呪文の残り（回復・攻撃それぞれの割合）
const LAIR_RETRY_HP = 0.8, LAIR_RETRY_MP = 0.3;
// 引き返す理由のうち、情報欄の目標で「〇〇ので帰還する」と書けないもの（下の2行は、以前の版のセーブに残っている理由）
const WHY_GOAL = {
  '仲間の治療が必要だ': '仲間の治療をするため', '持ち物がいっぱいだ': '持ち物がいっぱいなので',
  '倒れた仲間を寺院へ運ぶため': '仲間の治療をするため', '毒を治すため': '仲間の治療をするため', '仲間の毒を治すため': '仲間の治療をするため',
  '持ち物がいっぱい': '持ち物がいっぱいなので', 'レベルアップのため': '十分な経験を積んだので',
};
export const HURT_HP = 0.5;   // HPがこの割合を下回る仲間がいれば手当てする。パーティ欄の数字が黄色になる境目も同じ
export const RED_HP = 0.3;    // パーティ欄の数字が赤になる境目
// 迷宮の主に挑むのに要る、HPの合計の割合（これを超える）と、呪文の残り（回復・攻撃それぞれの割合）
const BOSS_HP = 0.9, BOSS_MP = 0.3;
// 迷宮の主に挑むのに要る、全員の最低レベル（マスターレベル）。転職の回数は足さず、作戦によっても変えない
const BOSS_MIN_LEVEL = 13;

// 主を選び直していた頃の保存で、その冒険で最初に倒した主を求める。仲間の経歴（各人の初めての撃破だけが残る）で
// いちばん多い名前。経歴になければ、最後に倒した主
function firstBeatenBoss(d) {
  const n = {};
  for (const c of [...d.party, ...(d.reserve || [])]) for (const b of c.bio || []) {
    const id = b.boss && BOSS_IDS.find(k => b.text.startsWith(MONSTERS[k].name));
    if (id) n[id] = (n[id] || 0) + 1;
  }
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || BOSS_IDS.find(k => MONSTERS[k].name === d.lastBossName) || null;
}
// 迷宮の主は、倒してもいずれよみがえる
const EMBERS = 'しかし、迷宮の奥では、まだ瘴気がくすぶっているようだ……。';

const SPELL_SWAP = { kasumi: 'katame', katame: 'kasumi' };
const CURE_SWAP = { gedoku: 'harai', harai: 'gedoku' };
const swapSpells = (g, map) => { for (const c of [...g.party, ...g.reserve]) for (const k of ['spells', 'learned']) if (c[k]) c[k] = c[k].map(id => map[id] || id); };

// なくした呪文を、代わりの呪文に置き換える（〈静寂の霧〉魔術師Lv3 → 〈石化の睨み〉魔術師Lv2、〈眠りの囁き〉→〈眠りの調べ〉魔術師Lv1）。
// 〈静寂の霧〉のほかにLv3の呪文がなければ、Lv3の回数が消えないように、そのレベルの攻撃呪文〈炎の渦〉を代わりに覚える
function replaceOldSpells(c) {
  const had = (id) => !!c.spells && c.spells.includes(id);
  const lv3 = had('shizuka'), any = Object.keys(OLD_SPELLS).some(had);
  for (const k of ['spells', 'learned']) if (c[k]) c[k] = [...new Set(c[k].map(id => OLD_SPELLS[id] || id))];
  if (!any) return;
  if (lv3 && !c.spells.some(id => SPELL_BY_ID[id]?.school === 'mage' && SPELL_BY_ID[id].lv === 3)) c.spells.push('homura');
  const max = maxSlots(c);
  for (const sc of ['mage', 'priest']) c.mp[sc] = c.mp[sc].map((v, i) => Math.min(v, max[sc][i]));
}

export class Game {
  constructor() {
    this.seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
    this.party = []; this.reserve = [];
    this.lost = [];   // 失われた冒険者の記録（失われた順。loseMembers）
    this.gold = 0; this.bag = []; this.stock = {};
    this.location = 'town'; this.floor = 0; this.x = 0; this.y = H - 1; this.dir = 0;
    this.known = {}; this.lairsCleared = []; this.lairsFled = []; this.deepest = 1;
    this.shortcuts = [];   // 近道を開通させた階
    this.teleTried = {};   // 階ごとの、踏んだことのあるテレポートの罠（区画の番号）
    this.bossSensed = false;   // ラスボスの部屋の前で、その気配を感じ取ったことがあるか
    this.elevators = [];   // 転移装置が作動している階（セーブ互換のため名前は elevators のまま）
    this.mode = 'explore';
    this.cleared = false;
    this.settings = { ...DEFAULT_SETTINGS };
    this.stats = { battles: 0, deaths: 0, buried: 0, steps: 0, weeks: 0, chests: 0, trips: 0, wipes: 0, startedAt: Date.now() };
    this.logs = [];
    this.onLog = null;
    this.partyRows = null;   // 画面が入れる：いまのパーティ欄の値（main.js）
    this.battle = null;
    this.chestView = null;
    this.townState = '';   // 城下町で今いる施設の名前（ロケーション欄に出す）
    this.visited = new Set(); this.visitPending = null;
    this.lastWander = null;
  }

  static newGame(settings = {}, seed = null) {
    const g = new Game();
    if (seed != null) g.seed = seed;
    g.settings = { ...DEFAULT_SETTINGS, ...settings };
    const form = formationOf(g.settings, g.seed);
    const used = new Set();
    for (const kind of form.slots) {
      const nG = g.party.filter(p => p.align === 'G').length, nE = g.party.filter(p => p.align === 'E').length;
      const c = createRecruit(kind, recruitAlignOf(g.settings.alignPolicy, nE > nG ? 'E' : 'G'), used);
      used.add(c.name);
      g.party.push(c);
      addBio(c, joinText(c));
      g.gold += R.range(100, 200);
    }
    g.log('訓練場で6人の冒険者が名乗りを上げた。', 'sys');
    for (const c of g.party) g.log(`${c.name}（${CLASSES[c.cls].name}・Lv1）`, 'sys');
    return g;
  }

  // fx：戦闘で「誰が行動し、誰が影響を受けたか」（画面の強調表示用。保存はしない）。look：[仲間の id, この行からパーティ欄に出す値（rowOf。null なら、いまの値）]
  log(text, cls = '', fx = null) {
    // 施設に入ってから最初に何か起きたとき、その前に「〜を訪れた。」を出す（用事がなければ出さない）
    if (this.visitPending) { const v = this.visitPending; this.visitPending = null; this.log(`${v}を訪れた。`, 'sys', { rows: this.visitRows }); }
    this.logs.push({ text, cls });
    if (this.logs.length > 300) this.logs.splice(0, this.logs.length - 300);
    if (this.onLog) this.onLog(text, cls, fx);
  }

  // 物語の行（迷宮の主の気配とセリフ・討伐・お触れ・制覇後の城下町）と、宝箱を開けた・罠を外した行：重要なメッセージとして、長めに見せる（main.js の step）
  tell(text, cls = '') { this.log(text, cls, { important: true }); }

  // 呪文で下がっているACの分：戦闘中は全体の分＋1人分（〈魔力の盾〉など）＋防御、迷宮では〈守護の聖域〉の分
  acBuff(c) {
    if (this.battle) return acBuffOf(this.battle, c) + parryOf(this.battle, c);
    return this.location === 'dungeon' ? this.dungeonAC || 0 : 0;
  }
  get F() { return getFloor(this.seed, this.floor); }
  get towns() { return townNames(this.seed); }
  // 城下町の施設に入る（key：inn・temple・shop・training・tavern）。ロケーション欄に施設名を出し、
  // そこで何か起きたら「〜を訪れた。」をログに出す。同じ帰還で2度目に入ったときは出さない
  enter(key) {
    const name = this.towns[key];
    this.townState = name;
    this.visitPending = this.visited.has(key) ? null : name;
    this.visitRows = this.partyRows ? this.partyRows() : null;   // 「〜を訪れた。」は最初の用事のあとに出すので、着いたときのパーティ欄を取っておく
    this.visited.add(key);
  }
  leave() { this.townState = ''; this.visitPending = null; }
  knownMap(floor = this.floor) {
    if (!this.known[floor]) this.known[floor] = new Uint8Array(W * H);
    return this.known[floor];
  }

  // ---- 保存 ----
  serialize() {
    const known = {};
    for (const [f, arr] of Object.entries(this.known)) known[f] = Array.from(arr).join('');
    return JSON.stringify({
      v: 1, mapVersion: MAP_VERSION, themeVersion: THEME_VERSION, shortcuts: this.shortcuts, elevators: this.elevators, teleTried: this.teleTried, bossSensed: !!this.bossSensed, bossId: this.currentBoss(), bossFixed: true, spellSwap: true, cureSwap: true, lastBossName: this.lastBossName || null, seed: this.seed, party: this.party, reserve: this.reserve, lost: this.lost, gold: this.gold, bag: this.bag, stock: this.stock,
      location: this.location, floor: this.floor, x: this.x, y: this.y, dir: this.dir, known, lairsCleared: this.lairsCleared, lairsFled: this.lairsFled,
      deepest: this.deepest, dungeonWard: this.dungeonWard || 0, dungeonAC: this.dungeonAC || 0, dungeonFloat: !!this.dungeonFloat, victoryPending: !!this.victoryPending, markPending: !!this.markPending, tripTarget: this.tripTarget || null, cycleFloor: this.cycleFloor || 0, mode: this.mode, cleared: this.cleared, settings: this.settings, stats: this.stats,
      logs: this.logs.slice(-300), nextId: getNextId(), rng: R.s,
    });
  }
  static deserialize(json) {
    const d = JSON.parse(json);
    const g = new Game();
    Object.assign(g, {
      seed: d.seed, party: d.party, reserve: d.reserve || [], lost: d.lost || [], gold: d.gold, bag: d.bag, stock: d.stock || {},
      location: d.location, floor: d.floor, x: d.x, y: d.y, dir: d.dir, lairsCleared: d.lairsCleared || [], lairsFled: d.lairsFled || [],
      deepest: d.deepest || 1, dungeonWard: d.dungeonWard || 0, dungeonAC: d.dungeonAC || 0, dungeonFloat: !!d.dungeonFloat, victoryPending: !!d.victoryPending, markPending: !!d.markPending, bossId: BOSSES[d.bossId] ? d.bossId : 'abysslord', lastBossName: d.lastBossName || null, tripTarget: d.tripTarget || null, cycleFloor: d.cycleFloor || 0, mode: d.mode || 'explore', cleared: !!d.cleared,
      // 宝箱と呪文の使い方は設定からなくした（固定）
      settings: { ...DEFAULT_SETTINGS, ...OLD_DEFAULTS, ...d.settings, chest: 'auto', spellUse: 'normal', ...(d.settings && d.settings.dest === 'cycle' ? { dest: 'auto' } : {}) }, stats: { ...g.stats, ...d.stats }, logs: d.logs || [],
    });
    // 〈守護の祝福〉（元の名前は〈霧の守り〉。いまは僧侶）と〈魔力の盾〉（元の名前は〈聖なる盾〉。いまは魔術師）の系統を入れ替える前の保存：覚えた呪文も入れ替える。
    // どちらもLv2なので、系統ごとの呪文の数と回数は変わらない
    if (!d.spellSwap) swapSpells(g, SPELL_SWAP);
    // 〈解毒の祈り〉（Lv3→4）と〈亡者祓い〉（Lv4→3）のレベルを入れ替える前の保存：片方だけ覚えていれば、もう片方に替える（レベルごとの呪文の数と回数を変えないため）
    if (!d.cureSwap) swapSpells(g, CURE_SWAP);
    for (const c of [...g.party, ...g.reserve, ...g.lost]) replaceOldSpells(c);
    for (const c of [...g.party, ...g.reserve, ...g.lost]) c.temper ||= temperFor(g.seed, c.id);   // 気質ができる前の保存
    // 死亡した回数を数える前の保存：それまでの回数は分からないので、いま倒れている分だけ数えて始める。失われた仲間は分からないまま（画面に出さない）
    for (const c of [...g.party, ...g.reserve]) c.died ??= isAlive(c) ? 0 : 1;
    // 制覇したあと主を選び直していた頃の保存：最初に倒した主に戻す（いまは1つの冒険の中では変わらない）
    if (g.cleared && !d.bossFixed) g.bossId = firstBeatenBoss(d) || g.bossId;
    if (d.mapVersion === MAP_VERSION) {
      // 作り方の変わったテーマがあれば、その最初の階（cut）から下の記録だけ消す
      const cut = firstChangedFloor(g.seed, d.themeVersion);
      for (const [f, s] of Object.entries(d.known || {})) if (+f < cut) g.known[f] = Uint8Array.from(s.split('').map(Number));
      g.shortcuts = (d.shortcuts || []).filter(f => f < cut);
      g.elevators = (d.elevators || []).filter(f => f < cut);
      g.teleTried = Object.fromEntries(Object.entries(d.teleTried || {}).filter(([f]) => +f < cut));
      g.bossSensed = !!d.bossSensed && cut > MAX_FLOOR;
      for (const f of g.shortcuts) getFloor(g.seed, f).openShortcut();
      if (cut <= MAX_FLOOR) {
        if (g.location === 'dungeon' && g.floor >= cut) {
          g.lairsCleared = []; g.lairsFled = [];
          g.location = 'town'; g.floor = 0;
          g.log(`地下${cut}階から下の迷宮の構造が変わったため、その階から下の地図の記録・近道・転移装置の作動を消して城下町から再開します。`, 'sys');
        } else {
          g.log(`地下${cut}階から下の迷宮の構造が変わったため、その階から下の地図の記録・近道・転移装置の作動を消しました。`, 'sys');
        }
      }
    } else {
      // 迷宮の作りが変わった古いセーブ：地図の記録・近道・転移装置の作動を捨てて城下町から再開
      g.lairsCleared = []; g.lairsFled = [];
      g.shortcuts = []; g.elevators = [];
      if (g.location === 'dungeon') { g.location = 'town'; g.floor = 0; }
      g.log('迷宮の構造が変わったため、地図の記録・近道・転移装置の作動を消して城下町から再開します。', 'sys');
    }
    setNextId(d.nextId || 1000);
    if (d.rng) R.s = d.rng;
    return g;
  }

  // ---- メインループ ----
  *run() {
    while (true) {
      if (this.location === 'town') yield* this.town();
      else { for (const w of this.dungeon()) { this.markFallen(); yield w; } this.markFallen(); }
    }
  }
  // 倒れた階を c.fell に覚えておく（失われたときの記録に使う）。生き返ったら消す
  markFallen() {
    for (const c of this.party) {
      if (isAlive(c)) delete c.fell;
      else if (this.floor) c.fell ??= this.floor;
    }
  }
  // 失われた仲間（蘇生の失敗・老衰）を、パーティと控えから外して記録に移す。buried：控えがいっぱいで墓地に葬った、治せていない仲間
  loseMembers(buried = []) {
    const gone = [...this.party, ...this.reserve].filter(c => c.status === 'lost');
    this.party = this.party.filter(c => c.status !== 'lost');
    this.reserve = this.reserve.filter(c => c.status !== 'lost');
    for (const c of [...gone, ...buried]) {
      if (c.oldAge) delete c.fell;   // 前に倒れて生き返ったときの階が残っていることがある
      const at = c.fell ? `地下${c.fell}階で倒れ、` : '';
      addBio(c, c.oldAge ? '老衰で亡くなる' : buried.includes(c) ? `${at || (['stoned', 'paralyzed'].includes(c.status) ? `${STATUS_NAMES[c.status]}したまま` : '')}墓地に葬られる` : `${at}蘇生に失敗して失われる`);
      // 墓地に葬った分は、別に数える（stats.deaths は、これまでの記録や計測と比べられるように、蘇生の失敗と老衰だけのまま）
      if (buried.includes(c)) { c.buried = c.status; this.stats.buried++; } else this.stats.deaths++;
      c.status = 'lost';
      this.lost.push(c);
    }
    if (this.lost.length > LOST_MAX) this.lost.splice(0, this.lost.length - LOST_MAX);
    return gone.length;
  }

  // ================= 城下町 =================
  *town() {
    this.townState = '';
    this.visited = new Set(); this.visitPending = null;
    this.dungeonWard = 0;   // 迷宮にいるあいだ続く障壁・守りは、地上に戻ると消える
    this.dungeonAC = 0;
    this.dungeonFloat = false;   // 〈浮遊〉（落とし穴にかからない）も地上に戻ると切れる
    this.bossBeaten = false;   // ラスボスは1回の探索につき1度まで（制覇後も、町に戻ればまた戦える）
    this.battle = null;
    this.log(this.stats.trips ? `${this.towns.town}の城下町に帰還した。` : `${this.towns.town}の城下町にたどり着いた。`, 'sys');
    if (!this.stats.trips) {
      yield 2;
      // 冒険の始まり：迷宮へ挑む理由
      this.tell('城門に、お触れが貼り出されている。', 'sys');
      yield 2;
      for (const line of ['「迷宮の主が目覚めてより、瘴気が地上へあふれ、田畑は枯れ、病が広がっている。', 'このままでは、国は滅びるほかない。', '主の首を持ち帰った者には、莫大な報奨金を与える」']) { this.tell(line); yield 2; }
    }
    if (this.victoryPending && !this.cleared) yield* this.arriveVictorious();
    else if (this.markPending) yield* this.arriveWithHead();
    yield 2;
    yield* this.temple();
    yield* this.fillParty();
    yield* this.inn(); this.leave();
    // レベルアップで老衰により亡くなった仲間がいれば、パーティから外して補充する
    if (this.loseMembers()) yield* this.fillParty();
    yield* this.training(); this.leave();
    yield* this.identify(); this.leave();
    yield* this.promote();    // 鑑定でわかった〈盗賊の苦無〉を、装備を整える前に使う
    yield* this.ninjaArm();   // 外した武器を、このあとの店で仲間が使うか売るかする
    yield* this.shop(); this.leave();
    this.sortParty();
    if (this.onSave) this.onSave();
    // 出発：行き先がランダム・巡回なら、この探索の目標の階を決める
    const dest = this.settings.dest || 'auto';
    const deepest = this.deepest || 1;
    this.tripTarget = dest === 'random' ? R.range(1, deepest) : null;
    const tf = targetFloor(this);
    this.townState = '';
    this.log(`迷宮へ向かう。（目標：地下${tf}階・平均Lv${partyLevel(this).toFixed(1)}）`, 'sys');
    this.stats.trips++;
    this.location = 'dungeon'; this.floor = 1;
    this.x = getFloor(this.seed, 1).up.x; this.y = getFloor(this.seed, 1).up.y; this.dir = 0;
    this.mode = 'explore'; this.returnWhy = null; this.goalLabel = null; this.lairsCleared = []; this.lairsFled = []; this.lairBreak = null;
    this.bagFullAtStart = this.bag.length >= BAG_MAX;
    this.knownMap()[this.y * W + this.x] = 1;
    this.log(`迷宮に入った。地下1階「${floorName(this.seed, 1)}」。`, 'sys');
    yield 2;
  }

  // 蘇生すると、そのキャラだけ1〜52週が経つ。年齢が変わったら「年齢 19→20」を返す（変わらなければ空）
  ageOnRevive(c) {
    const before = c.age;
    passWeeks(c, R.range(1, 52));
    return c.age !== before ? `年齢 ${before}→${c.age}` : '';
  }

  templeCost(c) { return (TEMPLE_COST[c.status] || 0) * c.level; }

  // 「参加」を v にできるか（待機は REST_MAX 人まで。まだパーティにいて、次に町へ戻ったら外れる仲間も数える）
  canJoin(c, v) { return v !== 'rest' || c.join === 'rest' || [...this.party, ...this.reserve].filter(x => x.join === 'rest').length < REST_MAX; }
  setJoin(c, v) {
    if (!this.canJoin(c, v)) return false;
    if (v === 'auto') delete c.join; else c.join = v;
    return true;
  }

  // 控えの r が元気なら、パーティの誰と入れ替わって復帰するか（いなければ null）。治る前の仲間について、転職を待つかの判断にも使う（ai.js の classChangePlan）。
  // 有用さ（レベル・転職前の呪文・HP）で比べる。転職して育て直し中（Lv10未満）の仲間は外さない
  // 「優先して参加」の r は、有用さによらず、優先でない仲間と入れ替わる（優先どうしは有用さで比べる）。優先の仲間を、優先でない控えのために外すことはない
  swapFor(r) {
    if (r.join === 'rest') return null;
    const first = r.join === 'first';
    const retraining = (p) => !first && p.history && p.history.length && p.level < 10;
    // 呪文を全部覚えた司教がパーティにいるあいだは、覚えきっていない司教は戻さない（覚えきった司教なら2人でもよい）
    const knowsAll = (x) => SPELLS.every(s => knowsSpell(x, s));
    if (!first && r.cls === 'bishop' && !knowsAll(r) && this.party.some(p => p.cls === 'bishop' && knowsAll(p))) return null;
    // ただ一人の罠を外せる仲間（盗賊・忍者）を、罠を外せない仲間と入れ替えない。盗賊と呪文職も入れ替えない
    const lastTrapper = (p) => isTrapper(p) && !isTrapper(r) && this.party.filter(isTrapper).length === 1;
    const yields = (p) => joinRank(p) < joinRank(r) || (joinRank(p) === joinRank(r) && charValue(p) < charValue(r) - 1);
    const weaker = this.party.filter(p => !retraining(p) && !lastTrapper(p) && yields(p) && (p.cls === r.cls || (roleOf(p) === roleOf(r) && (p.cls === 'thief') === (r.cls === 'thief')))).sort((a, b) => (a.cls === r.cls ? -1 : 0) - (b.cls === r.cls ? -1 : 0) || charValue(a) - charValue(b));
    // 編成方針の役割を崩す入れ替えはしない（どの役割も、目標を下回る分が入れ替え前より増えないこと）
    const target = formationOf(this.settings, this.seed).target;
    const before = headcountTotals(this.party);
    const fits = (w) => { const after = headcountTotals(this.party.map(p => p === w ? r : p)); return !KINDS.some(k => Math.max(0, target[k] - after[k]) > Math.max(0, target[k] - before[k]) + 1e-9); };
    return (first ? weaker : weaker.slice(0, 1)).find(fits) || null;   // 優先の仲間は、1人目がだめでも、入れ替われる相手を探す
  }

  *temple() {
    const order = ['paralyzed', 'stoned', 'dead', 'ash'];
    const patients = [...this.party, ...this.reserve].filter(c => order.includes(c.status));
    if (patients.length) this.enter('temple');
    // お金が足りなくなることもあるので、パーティの仲間から先に、「酒場で待機」の仲間は最後に治す
    const turn = (c) => c.join === 'rest' ? -1 : this.party.includes(c) ? 2 : joinRank(c);
    patients.sort((a, b) => turn(b) - turn(a) || charValue(b) - charValue(a));
    // 死体の蘇生に失敗して灰になったら、お金が足りる限りその場で続けて灰からの蘇生も試す
    for (const c of patients) while (order.includes(c.status)) {
      const cost = this.templeCost(c);
      if (this.gold < cost) { if (this.party.includes(c)) { this.log(`${c.name}の治療費${cost}Gが足りない。`); yield 1; } break; }
      this.gold -= cost;
      if (c.status === 'paralyzed' || c.status === 'stoned') {
        const ill = STATUS_NAMES[c.status];
        c.status = 'ok'; this.log(`寺院で${c.name}の${ill}が治った。（${cost}G）`, 'good', FXP([c], 'heal'));
      } else if (c.status === 'dead') {
        if (R.chance(Math.min(0.95, 0.5 + c.stats.vit * 0.025))) { c.status = 'ok'; c.hp = 1; const ag = this.ageOnRevive(c); this.log(`${c.name}は生き返った！（${cost}G）`, 'good', FXP([c], 'heal')); if (ag) this.log(ag, 'stats'); }
        else { c.status = 'ash'; this.log(`${c.name}の蘇生に失敗し、灰になった…`, 'bad', FXP([c], 'dmg')); yield 2; continue; }
      } else if (c.status === 'ash') {
        if (R.chance(Math.min(0.9, 0.4 + c.stats.vit * 0.025))) { c.status = 'ok'; c.hp = c.maxhp; const ag = this.ageOnRevive(c); this.log(`${c.name}は灰から生き返った！（${cost}G）`, 'good', FXP([c], 'heal')); if (ag) this.log(ag, 'stats'); }
        else { c.status = 'lost'; this.log(`${c.name}は失われた…`, 'bad', FXP([c], 'dmg')); }
      }
      yield 2;
    }
    this.leave();
    this.loseMembers();
    // 「酒場で待機」にした仲間を外し、空いた枠に合う控えがいれば先に入れる（新人は、このあとの fillParty で雇う）
    const resting = this.party.filter(c => c.join === 'rest' && c.status === 'ok');
    for (const c of resting) {
      this.party.splice(this.party.indexOf(c), 1);
      this.reserve.push(c);
      addBio(c, 'パーティを離れ、酒場で待機');
      this.log(`${c.name}は酒場で待機することになった。`);
      yield 1;
      yield* this.leaveRares(c);
    }
    if (resting.length) yield* this.recall();
    // 復帰した控えを戦力として戻す
    for (const r of this.reserve.filter(c => c.status === 'ok').sort((a, b) => joinRank(b) - joinRank(a) || charValue(b) - charValue(a))) {
      const weaker = this.swapFor(r);
      if (weaker) {
        this.party[this.party.indexOf(weaker)] = r;
        this.reserve.splice(this.reserve.indexOf(r), 1);
        this.reserve.push(weaker);
        addBio(r, 'パーティに復帰'); addBio(weaker, 'パーティを離れ、酒場で待機');
        this.logRejoin(r);
        this.log(`${weaker.name}は酒場で待機することになった。`);
        yield 1;
        yield* this.leaveRares(weaker);
      }
    }
    // 控えが多すぎる場合は有用さの低い者から引退・埋葬（「酒場で待機」の仲間は残す。「優先して参加」の仲間は後回し）
    if (this.reserve.length > RESERVE_MAX) {
      this.reserve.sort((a, b) => Math.abs(joinRank(b)) - Math.abs(joinRank(a)) || joinRank(a) - joinRank(b) || charValue(b) - charValue(a));
      const gone = this.reserve.splice(RESERVE_MAX);
      for (const c of gone) this.log(c.status === 'ok' ? `${c.name}は冒険者を引退した。` : `${c.name}は墓地に葬られた。`);
      this.loseMembers(gone.filter(c => c.status !== 'ok'));   // 引退した仲間は生きているので、記録には入れない
      yield 1;
    }
  }

  // パーティを外れる仲間は、生死を問わず、レアの装備（水色・金色の品）を袋に置いていく。残った仲間が、このあとの店の前に着る。
  // 店売りの品は着たまま（戻ったときに買い直さなくて済むように）
  *leaveRares(c) {
    for (const k of SLOTS) {
      const e = c.equip[k];
      if (!e || !ITEMS[e.id].rare) continue;
      this.bag.push(e); c.equip[k] = null;
      this.log(`${c.name}の${itemName(e)}を外した。`);
      yield 1;
    }
  }

  logRejoin(c) { this.log(`${c.name}がパーティに復帰した。`, 'sys'); }

  // 編成方針の目標に対して足りない人数（系統ごとの不足の合計）
  lackOf(P) { const d = this.lacks(P); return KINDS.reduce((t, k) => t + d[k], 0); }
  lacks(P) {
    const target = formationOf(this.settings, this.seed).target, have = headcountTotals(P);
    return Object.fromEntries(KINDS.map(k => [k, Math.max(0, target[k] - have[k])]));
  }
  // 罠を外せる仲間がいないまま、空きがあと1人分になったか（最後の1人は、罠を外せる仲間にする）
  needTrapper() { return this.party.length === 5 && !this.party.some(isTrapper); }
  // 1人分以上足りない系統を埋めるのに要る人数と、残りの空きを全部それに使わないと間に合わないか
  // （間に合わないと、いま入れた仲間を、すぐあとの編成の見直しで外すことになる）
  wholeLacks(P) { const d = this.lacks(P); return KINDS.reduce((t, k) => t + Math.floor(d[k] + 1e-9), 0); }
  mustFill() { const n = this.wholeLacks(this.party); return n > 0 && n >= 6 - this.party.length; }
  // 空きがあり、足りない系統を0.5人分以上埋められる元気な控えがいれば、優先の仲間、有用な者の順に呼び戻す
  *recall() {
    while (this.party.length < 6) {
      const now = this.lackOf(this.party), must = this.mustFill(), n = this.wholeLacks(this.party);
      const back = this.bestSpare(this.needTrapper() ? isTrapper : (r) => this.lackOf([...this.party, r]) <= now - 0.5 + 1e-9 && (!must || this.wholeLacks([...this.party, r]) < n));
      if (!back) return;
      this.rejoin(back);
      yield 1;
    }
  }
  // 条件に合う元気な控えのうち、優先の仲間、有用な者の順で先頭の1人（「酒場で待機」は除く）
  bestSpare(fits) {
    return this.reserve.filter(r => r.status === 'ok' && r.join !== 'rest' && fits(r)).sort((a, b) => joinRank(b) - joinRank(a) || charValue(b) - charValue(a))[0] || null;
  }
  rejoin(c) {
    this.reserve.splice(this.reserve.indexOf(c), 1);
    this.party.push(c);
    addBio(c, 'パーティに復帰');
    this.logRejoin(c);
  }

  *fillParty() {
    // 治せなかった仲間は控えへ
    for (const c of [...this.party]) {
      if (c.status !== 'ok') {
        this.party.splice(this.party.indexOf(c), 1);
        this.reserve.push(c);
        addBio(c, 'パーティを離れる（寺院に安置）');
        this.log(`${c.name}は寺院に安置され、パーティを離れた。`);
        yield 1;
        yield* this.leaveRares(c);
      }
    }
    if (this.party.length < 6) this.enter('tavern');
    for (const c of this.reserve) yield* this.leaveRares(c);   // この決まりができる前に外れた控えの分
    while (this.party.length < 6) {
      yield* this.recall();   // 新人を雇う前に、合う控えを呼び戻す
      if (this.party.length >= 6) break;
      // 足りない系統を補充：編成方針の目標と今の仲間の系統の合計を比べ、いちばん足りない系統の新人を雇う
      // （罠を外せる仲間がいなければ、最後の1人は盗賊系）
      const d = this.lacks(this.party);
      this.recruit(this.needTrapper() ? 'T' : this.mustFill() ? KINDS.reduce((a, k) => d[k] > d[a] + 1e-9 ? k : a) : nextKind(formationOf(this.settings, this.seed).target, headcountTotals(this.party)));
      yield 1;
    }
    yield* this.reviewParty();
    this.leave();
    this.sortParty();
  }

  // 系統 kind の新人を雇う。職業は、新人の能力値と性格でなれる、その系統のいちばん上の職業（戦士系なら忍者→君主→侍→戦士）
  recruit(kind) {
    const used = new Set([...this.party, ...this.reserve].map(c => c.name));
    const nG = this.party.filter(p => p.align === 'G').length, nE = this.party.filter(p => p.align === 'E').length;
    const pref = nG > nE ? 'G' : nE > nG ? 'E' : 'G';
    const c = createRecruit(kind, recruitAlignOf(this.settings.alignPolicy, pref), used);
    if ((this.settings.alignPolicy || 'auto') === 'auto') c.align = recruitAlign(c, pref);
    // 新人は支度金を持ってくる
    this.gold += R.range(100, 200);
    this.party.push(c);
    addBio(c, joinText(c));
    this.log(`新たな仲間${c.name}（${CLASSES[c.cls].name}）を加えた。`, 'sys');
  }

  // 編成の見直し：6人そろっていても、どれかの系統が編成方針より1人分以上足りなければ、外す仲間 out と、代わりに入る控え back を選ぶ
  // （合う控えがいなければ back は null で、その系統 kind の新人を雇う）。入れ替えで、その系統の不足が0.5人分以上減り、
  // 不足の合計が増えず、ほかの系統を1人分以上足りなくしないこと。外すのは、そのうちいちばん有用でない仲間。
  // 優先の仲間・転職して育て直し中の仲間・ただ一人の罠を外せる仲間・ただ一人の回復役は外さない
  reviewPlan() {
    const P = this.party, now = this.lacks(P);
    const kinds = KINDS.filter(k => now[k] >= 1 - 1e-9).sort((a, b) => now[b] - now[a]);
    if (P.length < 6 || !kinds.length) return null;
    const only = (c, can) => can(c) && P.filter(can).length === 1;
    const keep = (c) => c.join === 'first' || (c.history && c.history.length && c.level < 10) || only(c, isTrapper) || only(c, canHeal);
    const outs = P.filter(c => !keep(c)).sort((a, b) => charValue(a) - charValue(b));
    for (const kind of kinds) for (const out of outs) {
      const fits = (c) => {
        const after = P.map(p => p === out ? c : p), d = this.lacks(after);
        return d[kind] <= now[kind] - 0.5 + 1e-9 && this.lackOf(after) <= this.lackOf(P) + 1e-9 && KINDS.every(k => d[k] < 1 - 1e-9 || d[k] <= now[k] + 1e-9);
      };
      const back = this.bestSpare(fits);
      if (back || fits({ cls: KIND_CLASS[kind] })) return { kind, out, back };
    }
    return null;
  }
  *reviewParty() {
    const plan = this.reviewPlan();
    if (!plan) return;
    const { kind, out, back } = plan;
    this.enter('tavern');
    this.log(`${KIND_NAMES[kind].replace('系', '')}が足りないので、編成を見直した。`);
    yield 1;
    this.party.splice(this.party.indexOf(out), 1);
    this.reserve.push(out);
    addBio(out, 'パーティを離れ、酒場で待機');
    this.log(`${out.name}は酒場で待機することになった。`);
    yield 1;
    yield* this.leaveRares(out);
    if (back) this.rejoin(back); else this.recruit(kind);
    yield 1;
  }

  // 隊列：前列（先頭3人）は「前列向きの点数」の高い順。職業に加え、HP・AC・レベルを見る。
  // パーティの平均レベルの半分に届かない仲間は、職業に関係なく後列へ
  // 戦闘の外で、動けない仲間が動ける仲間より前にいれば、後ろへ下げる
  *moveDownBack() {
    if (!this.party.some((c, i) => i > 0 && canAct(c) && !canAct(this.party[i - 1]))) return;
    this.sortParty();
    this.log('動けない仲間を後ろへ下げ、隊列を組み直した。');
    yield 1;
  }
  sortParty() {
    const able = this.party.filter(canAct);
    const avg = able.length ? able.reduce((t, c) => t + c.level, 0) / able.length : 1;
    const roleBase = (c) => ({ front: 60, mid: 35 }[roleOf(c)] ?? (c.cls === 'thief' ? 20 : 0));
    // 呪文を使えない忍者は、後列ではすることがないので前列に出しやすくする。1ターンの直接攻撃の強さ
    // （全部当たったときのダメージ。急所は1回を50ダメージ分とみなす）に応じて最大20点、さらに8点を足す
    const ninjaScore = (c) => {
      const m = maxSlots(c);
      if (c.cls !== 'ninja' || [...m.mage, ...m.priest].some(n => n > 0)) return 0;
      const w = c.equip.weapon ? ITEMS[c.equip.weapon.id] : null;
      const might = numAttacks(c) * (Math.max(1, diceAvg(weaponDice(c)) + strBonus(c)) + critChance(c, w) * 50);
      return Math.min(100, might) * 0.2 + 8;
    };
    const frontScore = (c) => roleBase(c) + Math.min(c.maxhp, 120) * 0.4 + (10 - charAC(c)) * 2 + c.level
      - (c.level < avg * 0.5 ? 200 : 0) + ninjaScore(c);
    const backRank = (c) => ({ front: 0, mid: 1 }[roleOf(c)] ?? (c.cls === 'thief' ? 2 : 3));
    const idx = new Map(this.party.map((c, i) => [c, i]));
    const front = [...able].sort((a, b) => frontScore(b) - frontScore(a) || idx.get(a) - idx.get(b)).slice(0, 3);
    front.sort((a, b) => backRank(a) - backRank(b) || idx.get(a) - idx.get(b));
    const rest = able.filter(c => !front.includes(c)).sort((a, b) => backRank(a) - backRank(b) || b.level - a.level || idx.get(a) - idx.get(b));
    const down = this.party.filter(c => !canAct(c));
    this.party = [...front, ...rest, ...down];
  }

  *inn() {
    this.enter('inn');
    // まずは大部屋で休み呪文を回復、僧侶の呪文で傷を癒やす。レベルが上がるのは休んだとき（最初の1週間）
    let more = 0;   // 最初の1週間のあとに休んだ週の数
    for (let cycle = 0; cycle < 12; cycle++) {
      this.restWeek(INN_ROOMS[0]);
      if (cycle === 0) { this.log(`${INN_ROOMS[0].name}で1週間休んだ。`, '', FXP(this.party.filter(isAlive), 'heal')); yield 1; } else more++;
      // 毒は、宿屋に泊まれば治る（宿屋には必ず泊まる）。控えに回った仲間の毒も治す
      const poisoned = [...this.party, ...this.reserve].filter(c => c.poison);
      if (poisoned.length) {
        // 1人ずつ治して知らせる。途中で保存されて治し残しが出ないよう、全員分を1手で済ませる
        for (const c of poisoned) { c.poison = false; this.log(`${c.name}の毒が治った。`, 'good', FXP(this.party.includes(c) ? [c] : [], 'heal')); }
        yield 1;
      }
      yield* this.levelUps();
      let casts = 0;
      const hpBefore = new Map(this.party.map(c => [c, c.hp]));
      for (let k = 0; k < 30; k++) {
        const plan = campPlan(this, 0.8, true);
        if (!plan) break;
        const [caster, sp, t] = plan;
        if (sp.effect === 'revive') break;
        yield* this.applyCampSpell(caster, sp, t, true);
        casts++;
      }
      if (casts) { this.log('呪文で仲間の傷を癒やした。', '', FXP(this.party.filter(c => isAlive(c) && hpBefore.get(c) < c.hp), 'heal')); yield 1; }
      if (!this.party.some(c => isAlive(c) && c.hp < c.maxhp)) break;
      if (!casts) break;
    }
    // 残りは有料の部屋で
    const reserveGold = this.goldReserve();
    let weeks = 0, innCost = 0;
    while (this.party.some(c => isAlive(c) && c.hp < c.maxhp) && weeks < 100) {
      const hurtN = this.party.filter(c => c.hp < c.maxhp).length;
      let room = [...INN_ROOMS].reverse().find(r => r.cost > 0 && r.cost * hurtN * 2 <= this.gold - reserveGold) || INN_ROOMS[1];
      if (room.cost * hurtN > this.gold) room = INN_ROOMS[0];
      this.gold -= room.cost * hurtN; innCost += room.cost * hurtN;
      this.restWeek(room);
      weeks++;
    }
    if (more + weeks) { this.log(`さらに${more + weeks}週間休んだ。${innCost ? `（${innCost}G）` : ''}`, '', FXP(this.party.filter(isAlive), 'heal')); yield 1; }
    yield* this.levelUps();
    for (const c of this.party) restoreMP(c);
  }
  // 宿屋で休んだときのレベルアップ。その仲間の行を金色に光らせる（老衰は赤）
  *levelUps() {
    for (const c of this.party) for (const [m, look] of tryLevelUp(c)) {
      // 光らせるのは「レベルが上がった」と老衰の行だけ。能力値の行は上がった値を緑、下がった値を赤で示す
      const old = m.includes('老衰'), up = m.includes('に上がった'), stat = m.includes('→');
      this.log(m, old ? 'bad' : stat ? 'stats' : up ? 'good' : '', { ...FXP(old || up ? [c] : [], old ? 'dmg' : 'lvup'), look: [c.id, look && rowOf(look)] });   // 呪文を覚えた行は普通の色
      yield 1;
    }
  }
  restWeek(room) {
    this.stats.weeks++;
    for (const c of this.party) {
      if (!isAlive(c)) continue;
      passWeeks(c, 1);
      restoreMP(c);
      if (room.hp) c.hp = Math.min(c.maxhp, c.hp + Math.max(1, Math.round(c.maxhp * room.hp)));
    }
    for (const c of this.reserve) passWeeks(c, 1);
  }
  // 訓練場：AIが決めた仲間を転職させる（1回の帰還で1人まで）
  *training() {
    const plan = classChangePlan(this);
    if (!plan) return;
    this.enter('training');
    const { c, cls, bench } = plan;
    const before = { age: c.age, level: c.level, stats: { ...c.stats }, row: rowOf(c) };
    const { from, removed } = changeClass(c, cls);
    addBio(c, `レベル${before.level}で${CLASSES[cls].name}に転職`, before.age);
    if (c.goal === cls) c.goal = 'auto';   // 目標の職業に就いたら、目標は「おまかせ」に戻す
    // レベルアップのときと同じ形で、変わった値だけを並べる
    const changes = [];
    if (c.age !== before.age) changes.push(`年齢 ${before.age}→${c.age}`);
    if (c.level !== before.level) changes.push(`レベル ${before.level}→${c.level}`);
    for (const k of Object.keys(STAT_NAMES)) if (c.stats[k] !== before.stats[k]) changes.push(`${STAT_NAMES[k]} ${before.stats[k]}→${c.stats[k]}`);
    this.log(`${c.name}が${CLASSES[from].name}から${CLASSES[cls].name}に転職した！`, 'good', { ...FXP([c], 'lvup'), look: [c.id, changes.length || removed.length ? { ...before.row, cls: c.cls, history: c.history } : null] });   // パーティ欄も、職・Lvなど・外した装備のACの順に、行に合わせて変える
    if (changes.length) this.log(changes.join('　'), 'stats', { look: [c.id, removed.length ? { ...rowOf(c), ac: before.row.ac } : null] });   // 光らせず、変化後の値を色分けする
    for (const e of removed) this.bag.push(e);
    // 外れた装備は1品ずつ知らせる。パーティ欄のACは、最後の行で変える
    removed.forEach((e, i) => this.log(`${itemName(e)}は装備できなくなったので、外した。`, '', { look: [c.id, i < removed.length - 1 ? { ...rowOf(c), ac: before.row.ac } : null] }));
    yield 2;
    if (bench) {
      this.party.splice(this.party.indexOf(bench), 1);
      this.reserve.push(bench);
      addBio(bench, 'パーティを離れ、控えに回る');
      this.log(`${bench.name}（司教）は控えに回った。`);
      yield 1;
      yield* this.leaveRares(bench);
      yield* this.fillParty();
    }
  }

  goldReserve() { return Math.round(TEMPLE_COST.dead * partyLevel(this) * 1.2); }

  // 鑑定：司教がいれば司教が（1回の帰還で1品につき1回）、だめなら商店で（鑑定料は品の値段の1/4）。
  // 鑑定していらない品だとわかったら、その場で売る（売値は値段の半分なので、鑑定料は戻ってきて、さらに残る）。
  // こうすると、次の品の鑑定料にそのお金を回せる
  // ログは、誰が鑑定するかを最初に1行だけ出し、そのあとは1品ずつ結果だけを出す
  *identify() {
    this.leave();
    const bishops = this.party.filter(c => c.cls === 'bishop' && canAct(c));
    let fees = 0, paid = 0, gaveUp = 0;
    const sales = [];
    const fresh = [];   // この鑑定でわかった品（いらなければ商店で売る）
    // まず司教が全部を鑑定する。1回の成功率は 10%＋レベル×3%（上限95%）で、試すのは1品につき1人1回だけ。
    // 司教が何人いても、並び順に一通り鑑定し、残った品を次の司教が引き継ぐ
    for (const bishop of bishops) {
      if (this.bag.some(e => !e.identified)) this.log(`${bishop.name}は鑑定を始めた。`);
      for (const e of this.bag) {
        if (e.identified) continue;
        const it = ITEMS[e.id];
        if (R.chance(Math.min(0.95, 0.10 + bishop.level * 0.03))) e.identified = true;
        if (e.identified) { fresh.push(e); this.log(`${it.unknown}は、${it.name}だった。`); }
        else this.log(`${it.unknown}は、わからなかった…`);
        yield 1;
      }
    }
    // いらない品なら売る（売値は値段の半分なので、鑑定料は戻ってきて、さらに残る）
    const sellIfJunk = (e) => {
      if (this.isJunk(ITEMS[e.id]) && !this.isSpare(e)) sales.push(this.sell(e));
    };
    // 次に商店へ：司教がわかった品のうちいらないものを売り、残りの未鑑定品をまとめて鑑定してもらう（1/4の鑑定料）。
    // 鑑定していらないとわかった品は、その場で売って次の鑑定料に回す
    const rest = this.bag.filter(e => !e.identified);
    if (rest.length || fresh.some(e => this.isJunk(ITEMS[e.id]))) {
      this.leave(); this.enter('shop');
      for (const e of fresh) sellIfJunk(e);
      for (const e of rest) {
        const it = ITEMS[e.id];
        const fee = identifyFee(it);
        if (this.gold - fee <= this.goldReserve() * 0.5) { gaveUp++; continue; }
        if (!paid) this.log('店主に鑑定を依頼した。');
        this.gold -= fee; fees += fee; paid++; e.identified = true;
        this.log(`${it.unknown}は、${it.name}だった。（${fee}G）`); yield 1;
        sellIfJunk(e);
      }
    }
    if (paid > 1) { this.log(`鑑定料は${paid}個で合計${fees}Gだった。`); yield 1; }
    if (gaveUp) { this.log(`所持金が少ないので、${gaveUp}個は鑑定をあきらめた。`); yield 1; }
    yield* this.logSales('不要な品を売った。', sales);
  }
  // 袋の品を商店に売る（売値は値段の半分、呪いの品は1G）。売った品は店に並ぶ
  sell(e) {
    const it = ITEMS[e.id], price = it.cursed ? 1 : Math.floor(it.price / 2);
    this.gold += price;
    if (it.floor > 0 && !it.cursed) this.stock[e.id] = (this.stock[e.id] || 0) + 1;
    this.bag.splice(this.bag.indexOf(e), 1);
    return { id: e.id, price };
  }
  // 売った品を、同じ品はまとめて、高い品から1行ずつ示す。合計は、鑑定料と同じく2個以上のときだけ出す
  *logSales(head, sales) {
    if (!sales.length) return;
    this.log(head);
    const count = new Map();
    for (const s of [...sales].sort((a, b) => b.price - a.price)) count.set(s.id, { n: (count.get(s.id)?.n || 0) + 1, price: s.price });
    for (const [id, { n, price }] of count) { this.log(`${ITEMS[id].name}${n > 1 ? `×${n}` : ''}（${price * n}G）`); yield 1; }
    if (sales.length > 1) { this.log(`売値は${sales.length}個で合計${sales.reduce((a, s) => a + s.price, 0)}Gだった。`); yield 1; }
  }
  // 売ってよい品か（消耗品は売らない。誰かの今の装備より良いものは残す）
  isJunk(it) {
    if (it.type === 'item') return false;
    return it.cursed || !this.party.some(c => itemScore(c, it) > this.bestScoreFor(c, it.type));
  }

  // 予備に残すレアの品か：水色・金色の品は、パーティか控えの誰かが装備できるなら、同じ品を1個まで売らずに袋に残す
  // （転職や仲間の入れ替えで、あとから使い手が現れることがある）。〈盗賊の苦無〉は、いま使い手がいなくても1本残す
  isSpare(e) {
    const it = ITEMS[e.id];
    if (!it.rare || it.cursed) return false;
    if (!it.promote && ![...this.party, ...this.reserve].some(c => canEquip(c, it))) return false;
    return this.bag.filter(x => x.identified && x.id === e.id)[0] === e;
  }

  bestScoreFor(c, slot) { const e = c.equip[slot]; return e ? itemScore(c, ITEMS[e.id]) : 0; }
  // 〈盗賊の苦無〉：鑑定済みのものがあれば、盗賊が装備し、忍者になる。経験値・能力値・最大HPはそのままで、レベルは忍者の必要経験値に合わせて下がる。苦無は砕ける。
  // 誰に使うか（使わないか）は ai.js の promoteTarget が決める
  *promote() {
    for (const e of this.bag.filter(x => x.identified && ITEMS[x.id].promote)) {
      const it = ITEMS[e.id], cls = it.promote;
      const c = promoteTarget(this, it);
      if (!c) return;
      this.log(`${c.name}は${it.name}を装備した。`); yield 1;
      this.log(`${it.name}に秘められた力が解き放たれた！`, 'sys'); yield 1;
      this.bag.splice(this.bag.indexOf(e), 1);
      const level = c.level, { removed } = promoteClass(c, cls);
      addBio(c, `レベル${level}で${it.name}の力により${CLASSES[cls].name}に転職`);
      if (c.goal === cls) c.goal = 'auto';
      this.log(`${c.name}は${CLASSES[cls].name}になった！`, 'good', { ...FXP([c], 'lvup'), look: [c.id, c.level !== level ? { ...rowOf(c), level } : null] });
      if (c.level !== level) this.log(`レベル ${level}→${c.level}`, 'stats', { look: [c.id, null] });   // 転職のときと同じ書き方（下がった値は赤）。パーティ欄のLvも、この行で変える
      yield 1;
      this.log(`${it.name}は砕け散った。`); yield 1;
      for (const x of removed) this.bag.push(x);
      for (const x of removed) this.log(`${itemName(x)}は装備できなくなったので、外した。`);
      if (removed.length) yield 1;
    }
  }
  // 忍者：Lv15から素手で戦う（武器は外して袋に入れる）。羅刹の爪だけは手にはめて戦う
  *ninjaArm() {
    // 以前の版の保存データで、忍者が別に持ち歩いていた武器を袋に移す
    for (const c of [...this.party, ...this.reserve]) if (c.heldWeapon) { this.bag.push(c.heldWeapon); c.heldWeapon = null; }
    for (const c of this.party) {
      const e = c.equip.weapon;
      if (!e || !ninjaWantsBare(c, e)) continue;
      this.bag.push(e); c.equip.weapon = null;
      this.log(`${c.name}は${ITEMS[e.id].name}を外し、素手で戦うことにした。`); yield 1;
    }
  }

  *shop() {
    // 袋の中から装備（店に入る前に済ませる）
    this.leave();
    this.equipFromBag();
    this.enter('shop');
    // 不要品を売る
    const sales = [];
    for (let i = this.bag.length - 1; i >= 0; i--) {
      const e = this.bag[i];
      if (!e.identified) continue;
      const it = ITEMS[e.id];
      if (it.type === 'item') continue;
      const useful = this.party.some(c => itemScore(c, it) > this.bestScoreFor(c, it.type)) && !it.cursed;
      if (useful || this.isSpare(e)) continue;
      sales.push(this.sell(e));
    }
    yield* this.logSales('不要な品を売った。', sales);
    // 買い物（前列から順に）
    const reserveGold = this.goldReserve();
    const buyable = () => [...SHOP_BASE, ...Object.keys(this.stock).filter(k => this.stock[k] > 0)].map(id => ITEMS[id]);
    const budget0 = Math.max(0, this.gold - reserveGold);
    const caps = [0.04, 0.1, 0.25, 1];
    // 上限を4段階に上げながら、前列から順に買う品を決める（安い改善品を全員に行き渡らせてから、高い品にする）。
    // 決めるのは頭の中だけで、あとの段階で同じ仲間の同じ部位にもっと良い品を選んだら、前に選んだ品は買わなかったことにする
    // （二度買いして半額で売る無駄をなくす）
    let gold = this.gold;
    const stock = { ...this.stock };
    const plan = new Map();   // c → { slot: item }
    const inStock = (it) => SHOP_BASE.includes(it.id) || stock[it.id] > 0;
    for (let pass = 0; pass < caps.length; pass++) {
      for (const c of this.party) {
        const pc = plan.get(c) || {};
        for (const slot of SLOTS) {
          const prev = pc[slot];
          const cur = prev ? itemScore(c, prev) : this.bestScoreFor(c, slot);
          const cap = Math.min(gold + (prev ? prev.price : 0) - reserveGold, Math.max(60, budget0 * caps[pass]));
          const cands = buyable().filter(it => inStock(it) && it.type === slot && itemScore(c, it) > cur && it.price <= cap)
            .sort((a, b) => itemScore(c, b) - itemScore(c, a));
          const it = cands[0];
          if (!it) continue;
          if (prev) { gold += prev.price; if (!SHOP_BASE.includes(prev.id)) stock[prev.id]++; }
          gold -= it.price;
          if (!SHOP_BASE.includes(it.id)) stock[it.id]--;
          pc[slot] = it;
        }
        plan.set(c, pc);
      }
    }
    for (const c of this.party) {
      const pc = plan.get(c) || {};
      for (const slot of SLOTS) {
        const it = pc[slot];
        if (!it) continue;
        this.gold -= it.price;
        if (this.stock[it.id]) this.stock[it.id]--;
        const ne = { id: it.id, identified: true };
        const old = c.equip[slot];
        c.equip[slot] = ne;
        if (old) this.bag.push(old);
        this.log(`${c.name}は${it.name}を買った。（${it.price}G）`);
        yield 1;
      }
    }
    // 消耗品
    const casters = (id) => { const sp = SPELL_BY_ID[id]; return this.party.filter(c => knowsSpell(c, sp) && maxSlots(c).priest[sp.lv - 1] > 0).length; };
    // そろえておく数。毒消し薬は〈解毒の祈り〉を唱えられる仲間がいれば要らない。麻痺消し薬は、〈解縛の祈り〉の使い手が1人だけなら、その人の麻痺に備えて1個持つ
    const wants = [['potion', 4], ['antidote', casters('gedoku') ? 0 : 2], ['unparalyze', Math.max(0, 2 - casters('hogushi'))], ['highpotion', 2]];
    const bought = [];
    let paid = 0;
    for (const [id, want] of wants) {
      const it = ITEMS[id];
      let n = 0;
      for (let have = this.bag.filter(e => e.id === id).length; have < want && this.gold - reserveGold > it.price * POTION_SPARE; have++) { this.gold -= it.price; paid += it.price; this.bag.push({ id, identified: true }); n++; }
      if (n) bought.push(`${it.name}${n}個`);
    }
    if (bought.length) { this.log(`${bought.join('と')}を買い足した。（${paid}G）`); yield 1; }
    // 古い装備を売る
    const olds = [];
    for (let i = this.bag.length - 1; i >= 0; i--) {
      const e = this.bag[i];
      if (!e.identified || !this.isJunk(ITEMS[e.id]) || this.isSpare(e)) continue;
      olds.push(this.sell(e));
    }
    yield* this.logSales('買い替えた古い装備を売った。', olds);
    yield* this.trimBag();
  }
  // 持ち物整理：迷宮に入る前に、持ち物を BAG_READY 個以下にする。
  // 未鑑定の品を、拾った階の浅いものから一律1Gで手放す（鑑定済みの不要品は、すでに売ってある）
  *trimBag() {
    if (this.bag.length <= BAG_READY) return;
    const cands = this.bag.filter(e => !e.identified).sort((a, b) => (a.from || 1) - (b.from || 1));
    let n = 0;
    for (const e of cands) {
      if (this.bag.length <= BAG_READY) break;
      const it = ITEMS[e.id];
      this.bag.splice(this.bag.indexOf(e), 1);
      this.gold += 1; n++;
      if (it.floor > 0 && !it.cursed) this.stock[e.id] = (this.stock[e.id] || 0) + 1;
    }
    if (n) { this.log(`持ち物を整理した。未鑑定の品${n}個を${n}Gで手放した。`); yield 1; }
  }

  equipFromBag() {
    for (const c of this.party) {
      for (const slot of SLOTS) {
        let bestI = -1, best = this.bestScoreFor(c, slot);
        this.bag.forEach((e, i) => {
          if (!e.identified) return;
          const it = ITEMS[e.id];
          if (it.type !== slot) return;
          const s = itemScore(c, it);
          if (s > best) { best = s; bestI = i; }
        });
        if (bestI >= 0) {
          const e = this.bag.splice(bestI, 1)[0];
          const old = c.equip[slot];
          c.equip[slot] = e;
          if (old) this.bag.push(old);
          this.log(`${c.name}は${ITEMS[e.id].name}を装備した。`);
        }
      }
    }
  }

  // ================= 迷宮 =================
  *dungeon() {
    let sinceBattle = 5;
    let stuck = 0;
    while (this.location === 'dungeon') {
      const F = this.F;
      const known = this.knownMap();
      known[this.y * W + this.x] = 1;
      if (!this.party.some(canAct)) { yield* this.wipe(); return; }

      // 野営で回復：手当てが要るかは、毎回すぐに判断する（手立てがなければ、野営は何も起こさずに終わる）
      const cond = partyCondition(this);
      // HPが半分未満の仲間が1人でもいれば、全体の傷が浅くても手当てする
      const someoneHurt = this.party.some(c => isAlive(c) && c.status !== 'stoned' && c.hp < c.maxhp * HURT_HP);
      const usualCamp = cond.hp < 0.75 || this.party.some(c => c.poison || c.status === 'paralyzed' || c.status === 'dead') || canCureStone(this);
      // 迷宮の主に挑めるレベルで居場所も分かっているのに、傷だけが足りないとき：挑めるHPになるまで手当てしてから向かう
      if (this.mode !== 'return' && this.bossKnown() && this.bossWorthy() && cond.hp <= BOSS_HP) {
        const did = yield* this.camp(1.0, () => !this.bossWorthy() || partyCondition(this).hp > BOSS_HP);
        if (did) continue;
      }
      // 倒れた・動けない仲間を呪文で治せるなら、帰還を決める前に治す（先に帰還を決めると、治ったあとも地上へ帰ってしまう）
      const cureFirst = this.mode !== 'return' && canCureFallen(this);
      if (someoneHurt || usualCamp || cureFirst) {
        const did = yield* this.camp();
        if (did) continue;
      }

      // 罠などで動けなくなった仲間が、動ける仲間より前にいれば、後ろへ下げる（すぐに手当てできたときは、その必要はない）
      yield* this.moveDownBack();

      // 迷宮にいるあいだ続く守り：地下2階以上で、僧侶Lv4の回数に余裕があれば唱える
      if (!this.dungeonAC && this.floor >= 2 && this.mode !== 'return') {
        const caster = this.party.find(c => canCast(c, SPELL_BY_ID.matoi) && c.mp.priest[3] >= 3);
        if (caster) { yield* this.applyCampSpell(caster, SPELL_BY_ID.matoi, null); yield 1; }
      }

      // 迷宮にいるあいだ浮く：落とし穴の出る地下2階以上で、魔術Lv4の回数に余裕があれば唱える
      if (!this.dungeonFloat && this.floor >= 2 && this.mode !== 'return') {
        const caster = this.party.find(c => canCast(c, SPELL_BY_ID.ukimi) && c.mp.mage[3] >= 2);
        if (caster) { yield* this.applyCampSpell(caster, SPELL_BY_ID.ukimi, null); yield 1; }
      }

      // 撤退判断
      if (this.mode !== 'return') {
        const why = shouldReturn(this);
        if (why) {
          this.turnBack(why);
          yield 1;
          if (this.floor >= 3 && (yield* this.castReturn())) return;
        }
      }

      // 目的地決定
      const { goal, label, avoidBoss } = this.chooseGoal();
      this.goalLabel = label;
      const here = F.cell(this.x, this.y);
      // 階段に到着
      if (label === 'up' && here.type === 'up') { yield* this.climb(-1); continue; }
      if ((label === 'up' || label === 'lift') && here.type === 'elevator' && this.warpUpDest() !== null) { yield* this.ride(this.warpUpDest()); continue; }
      if (label === 'warp' && here.type === 'elevator' && this.warpDownDest() !== null) { yield* this.ride(this.warpDownDest()); continue; }
      // かんぬきの扉の前に着いた：扉の方を向いて外す
      if (label === 'unbar' && this.x === F.shortcut.x && this.y === F.shortcut.y) {
        if (this.dir !== F.shortcut.d) { this.dir = F.shortcut.d; yield 1; }
        F.openShortcut();
        this.shortcuts.push(this.floor);
        this.unbarFloor = null;
        // 近道の通路は扉の向こうに見通せるので、地図に載せる
        for (const p of F.shortcutPath || []) known[p.y * W + p.x] = 1;
        this.log('扉のかんぬきを外した。', 'sys');
        yield 2;
        this.log('上り階段への近道が開通した！', 'good');
        yield 2;
        continue;
      }
      if (label === 'down' && here.type === 'down') { yield* this.climb(1); continue; }

      // 避けたいマス（他に道がなければ通る）。
      // 帰還中・弱っているときは、未制圧の玄室を避ける
      const weak = this.mode === 'return' || cond.hp < 0.7;
      const avoid = (x, y) => {
        const c = F.cell(x, y);
        if (!known[y * W + x] && !this.sensedBossAt(F, x, y)) return false;
        const lid = this.lairIdAt(F, x, y);
        if (lid !== null && !this.lairsCleared.includes(lid) && weak) return true;
        // テレポートの罠は踏むと飛ばされるので、通り抜ける道にはならない
        if (c.type === 'teleport') return 'block';
        return (c.type === 'pit' && !this.dungeonFloat) || c.type === 'alarm' || (avoidBoss && c.type === 'boss' && !this.bossBeaten);
      };
      let path = findPath(F, known, this.x, this.y, goal, avoid, this.dir);
      // 罠を踏む道しか見つからないときは、罠を通らずに行ける未踏の区画を先に探す（迂回路が見つかるかもしれない）
      if (path && path.length && label !== 'up' && label !== 'lift') {
        const trapOnPath = (pth) => {
          let x = this.x, y = this.y;
          for (const dd of pth) { x += DX[dd]; y += DY[dd]; const t = F.cell(x, y).type; if (known[y * W + x] && (t === 'pit' || t === 'teleport' || t === 'alarm')) return true; }
          return false;
        };
        if (trapOnPath(path)) {
          const alt = findPath(F, known, this.x, this.y, (x, y) => !known[y * W + x], avoid, this.dir);
          if (alt && alt.length && !trapOnPath(alt)) path = alt;
        }
      }
      // テレポートでしか進めない階：歩いては行けない行き先でも、踏んだことのある門の飛び先から行けるなら、門を踏みに行く
      if ((!path || !path.length) && F.gate && (this.teleTried[this.floor] || []).includes(F.gate.y * W + F.gate.x) && !F.isGate(this.x, this.y)) {
        const g = F.gate;
        if (goal(g.dest.x, g.dest.y) || findPath(F, known, g.dest.x, g.dest.y, goal, avoid)) {
          const toGate = findPath(F, known, this.x, this.y, (x, y) => F.isGate(x, y), (x, y) => !F.isGate(x, y) && avoid(x, y), this.dir);
          if (toGate && toGate.length) path = toGate;
        }
      }
      if (!path || !path.length) {
        // 知っている道では行き先にたどり着けない（テレポーターで知らない場所に飛ばされた等）：
        // まず近くの未踏の区画を探索して、道を見つける
        const unexplored = (x, y) => !known[y * W + x];
        path = findPath(F, known, this.x, this.y, unexplored, avoid, this.dir);
      }
      // 帰り道で、一度逃げた玄室に入る道しか見つからないとき：その玄室も罠も通らずに行ける未踏の区画があれば、先に探す（迂回路が見つかるかもしれない）。
      // それもなければ、本当に避けられない玄室（mustLair）として踏み込む
      let mustLair = null;
      if (path && path.length) {
        const hereLid = this.lairIdAt(F, this.x, this.y);
        const shut = (x, y) => { const l = this.lairIdAt(F, x, y); return l !== null && l !== hereLid && this.fledLair(l); };
        let x = this.x, y = this.y;
        for (const dd of path) { x += DX[dd]; y += DY[dd]; if (shut(x, y)) { mustLair = this.lairIdAt(F, x, y); break; } }
        if (mustLair !== null) {
          const goalNew = (x, y) => !known[y * W + x] && !shut(x, y) && !this.sensedBossAt(F, x, y);
          const block = (x, y) => {
            if (shut(x, y)) return 'block';
            const a = avoid(x, y), l = this.lairIdAt(F, x, y);
            return a && (l === null || this.lairsCleared.includes(l)) ? 'block' : a;
          };
          const alt = findPath(F, known, this.x, this.y, goalNew, block, this.dir);
          if (alt && alt.length) { path = alt; mustLair = null; }
        }
      }
      if (!path || !path.length) {
        stuck++;
        if (stuck > 3) { // 行き先が見つからない：ランダムに歩く
          const dirs = [0, 1, 2, 3].filter(d => F.passable(this.x, this.y, d));
          if (!dirs.length) { this.x = F.up.x; this.y = F.up.y; continue; } // 念のため：閉じ込められたら階段へ
          path = [R.pick(dirs)];
          stuck = 0;
        } else { this.lastWander = null; continue; }
      }
      stuck = 0;
      const d = path[0];
      // 安全装置：狭い範囲を行ったり来たりしているなら、遠くの既知の場所へ向かい直す
      this.recent = this.recent || [];
      this.recent.push(this.y * W + this.x);
      if (this.recent.length > 60) this.recent.shift();
      if (this.recent.length === 60 && new Set(this.recent).size <= 4 && label !== 'up' && label !== 'lift' && label !== 'down') {
        this.recent = [];
        const free = this.wanderable(F, known);
        const far = F.openCells().filter(p => free[p.y * W + p.x] && Math.abs(p.x - this.x) + Math.abs(p.y - this.y) >= 8);
        if (far.length) { this.lastWander = R.pick(far); this.forceWander = 40; }
      }
      {
        const nc = F.cell(this.x + DX[d], this.y + DY[d]);
        const nlid = this.lairIdAt(F, this.x + DX[d], this.y + DY[d]);
        const entering = nlid !== null && nlid !== this.lairIdAt(F, this.x, this.y) && !this.lairsCleared.includes(nlid) && label !== 'lair';
        // 帰り道で、一度逃げた玄室（ほかに道がなく、避けられない玄室）の手前：
        // 元気なら全員を手当てして、もう一度挑む。次のときは、帰還の呪文があれば地上へ帰る（なければ手当てして入る）：
        // 倒れた仲間がいる・呪文の残りが少ない・手当てをしても傷が残る・次に入ったらもう逃げられない
        if (entering && nlid === mustLair) {
          const pc = partyCondition(this), last = this.lairsFled.filter(l => l === nlid).length > LAIR_RETRY;
          const spent = last || pc.bad || pc.able < this.party.length || (pc.hasHealer && pc.healMP < LAIR_RETRY_MP) || pc.mageMP < LAIR_RETRY_MP;
          if (spent && (yield* this.castReturn(CANT_AVOID))) return;
          if (this.party.some(c => isAlive(c) && c.status !== 'stoned' && c.hp < c.maxhp)) {
            const did = yield* this.camp(1.0);
            if (did) continue;
          }
          if (pc.hp < LAIR_RETRY_HP && (yield* this.castReturn(CANT_AVOID))) return;
        } else if (entering && partyCondition(this).hp < 0.8) {
          const did = yield* this.camp();
          if (did) continue;
        }
      }
      // ラスボスの部屋の前：中に入る前に気配を感じ取る。まだ力が足りなければ引き返す
      {
        const bx = this.x + DX[d], by = this.y + DY[d];
        if (F.boss && bx === F.boss.x && by === F.boss.y && !this.bossBeaten && !this.bossSensed) {
          this.bossSensed = true;
          if (d !== this.dir) { this.dir = d; yield 1; }
          this.tell('この先から、とてつもなく邪悪な気配が漂ってくる…。', 'bad');
          yield 2;
          if (!this.bossReady()) {
            this.log(this.bossWorthy() ? '傷を負ったままでは危険だ。先に手当てをする。' : 'いまの力では太刀打ちできそうにない。いったん引き返す。', 'sys');
            yield 2;
            continue;
          }
          this.log('覚悟を決めて、部屋に足を踏み入れた。', 'sys');
          yield 1;
        }
      }
      // 向きを変える
      if (d !== this.dir) {
        this.dir = d;
        this.stats.turns = (this.stats.turns || 0) + 1;
        yield 1;
      }
      // 前進
      const px = this.x, py = this.y;
      this.x += DX[d]; this.y += DY[d];
      this.stats.steps++;
      known[this.y * W + this.x] = 1;
      this.seeRoom(F, known);
      this.lookAround(F, known);
      yield 1;

      // 毒
      if (this.stats.steps % 4 === 0) {
        for (const c of this.party) if (c.poison && isAlive(c)) { c.hp -= 1; if (c.hp <= 0) { die(c); c.poison = false; this.log(`${c.name}は毒で力尽きた…`, 'bad', FXP([c], 'dmg')); yield 1; } }
        if (this.party.some(c => c.status === 'dead')) yield* this.moveDownBack();
      }

      // 転移装置：部屋に入ると作動し、この階の転移装置が使えるようになる
      if (F.cell(this.x, this.y).type === 'elevator' && !this.elevators.includes(this.floor)) {
        this.elevators.push(this.floor);
        this.log('転移装置の部屋に入った。', 'sys');
        yield 1;
        this.log('転移装置が作動し始めた。', 'good');
        yield 1;
        this.log(`地下${this.floor}階の転移装置が使えるようになった！`, 'good');
        yield 2;
      }

      // 下り階段のある部屋に入ったら、かんぬきのかかった扉に気づく（このあと扉まで行って外す）
      if (F.shortcut && !this.shortcuts.includes(this.floor) && this.unbarFloor !== this.floor
          && F.cell(this.x, this.y).room >= 0 && F.cell(this.x, this.y).room === F.cell(F.shortcut.x, F.shortcut.y).room) {
        this.unbarFloor = this.floor;
        this.log('部屋の奥に、かんぬきのかかった扉がある。', 'sys');
        yield 1;
      }

      // マスのイベント
      const cell = F.cell(this.x, this.y);
      // 玄室：部屋の外から玄室の部屋に入った瞬間に戦闘（印のマスを踏まなくても）
      const lairHere = this.lairIdAt(F, this.x, this.y);
      // 外から入ったとき、または（逃げ出した玄室でなければ）部屋の中にいるときも、魔物に見つかって戦闘
      const fromOutside = lairHere !== null && lairHere !== this.lairIdAt(F, px, py);
      const enteredLair = lairHere !== null && (fromOutside || !this.lairsFled.includes(lairHere)) ? lairHere : null;
      let res = null;
      let fledExploring = false;   // 探索中に玄室から逃げたか
      if (cell.type === 'pit' && this.dungeonFloat) {
        this.log('落とし穴の上を、宙に浮いて通り過ぎた。');
        yield 1;
      } else if (cell.type === 'pit') {
        this.log('落とし穴だ！', 'bad');
        const hits = this.party.filter(c => isAlive(c) && !R.chance(c.stats.agi * 0.03)).map(c => [c, R.dice(Math.max(1, this.floor), 4)]);
        if (hits.length) damageParty(this, hits); else this.log('全員うまくかわした。');
        yield 2;
      } else if (cell.type === 'teleport') {
        this.log('床の魔法陣が光った！ 別の場所へ飛ばされた。', 'bad');
        { const tr = (this.teleTried[this.floor] ||= []); const k = this.y * W + this.x; if (!tr.includes(k)) tr.push(k); }
        { const p = cell.dest || R.pick(F.openCells()); this.x = p.x; this.y = p.y; }
        known[this.y * W + this.x] = 1;
        yield 2;
        continue;
      } else if (cell.type === 'alarm') {
        this.log('警報の罠だ！ 魔物が集まってきた。', 'bad');
        yield 1;
        res = yield* battle(this, makeEncounter(this.floor, { seed: this.seed }));
      } else if (enteredLair !== null && !this.lairsCleared.includes(enteredLair)) {
        // 帰り道で、一度逃げた玄室に、ほかに道がないと確かめたうえで入るとき：
        // 入り直してからも LAIR_RETRY 回までは逃げてよい。それを超えたら、退かずに全力で戦う（いつまでも出入りを繰り返さないため）
        const must = fromOutside && enteredLair === mustLair;
        const fledN = this.lairsFled.filter(l => l === enteredLair).length;   // この玄室から逃げた回数（最初の1回を含む）
        const forced = must && fledN > LAIR_RETRY;
        this.log(forced ? 'もう退かないと覚悟を決めて、踏み込んだ。'
          : must ? `${CANT_AVOID}もう一度、踏み込んだ。` : '魔物のすみかに踏み込んだ。', 'sys');
        yield 1;
        res = yield* battle(this, makeEncounter(this.floor, { lair: true, seed: this.seed }), { lair: true, noRun: forced });
        if (res.result === 'win' || res.result === 'peace') this.lairsCleared.push(enteredLair);
        if (res.result === 'fled') {
          // 帰り道では、逃げた回数だけ同じ玄室を並べて記録する。探索中は何度逃げても1回と数え、帰り道で逃げられる回数を減らさない
          fledExploring = this.mode !== 'return';
          if (!fledExploring || !fledN) this.lairsFled.push(enteredLair);
          // 探索中にどうするかは、1歩下がって手当てをしてから決める（下を参照）
          if (!fledExploring && must && fledN < LAIR_RETRY) this.logRetry();
        }
      } else if (cell.type === 'boss' && !this.bossBeaten) {
        const bossId = this.currentBoss();
        for (const line of BOSSES[bossId].intro) { this.tell(line, 'bad'); yield 2; }
        res = yield* battle(this, bossEncounter(bossId), { boss: true });
        if (res.result === 'win' && res.bossKilled) yield* this.victory();
      } else if (sinceBattle > 2 && R.chance(this.encounterRate(cell))) {
        res = yield* battle(this, makeEncounter(this.floor, { seed: this.seed }));
      }
      sinceBattle++;
      if (res) {
        sinceBattle = 0;
        if (res.result === 'wipe') {
          // 迷宮の主に敗れたときは、経歴に「〜に挑み、敗れる」と書く
          const bossG = res.boss && res.groups.find(g => g.mon.flags.boss);
          yield* this.wipe(bossG ? bossG.mon.name : null);
          return;
        }
        // 逃げたら1歩前のマスに戻る（向きはそのまま）
        if (res.result === 'fled') { this.x = px; this.y = py; yield 1; }
        // 探索中に玄室から逃げたら、まず手当てをする。態勢が整う限り何度でも再挑戦し、整わなければ町へ帰る
        if (fledExploring) {
          yield* this.camp(1.0);
          const why = this.lairUnready();
          if (why) {
            this.turnBack(why);
            yield 1;
            if (this.floor >= 3 && (yield* this.castReturn())) return;
          } else {
            this.logRetry();
            yield 1;
          }
        }
        if (res.result === 'win') {
          this.sortParty();
          if (res.lair || res.boss || R.chance(0.3)) yield* this.chest(!!res.lair || !!res.boss);
        }
      }
    }
  }

  // その区画が玄室の部屋なら玄室の番号（部屋の番号）、そうでなければ null
  lairIdAt(F, x, y) {
    if (!F.inside(x, y)) return null;
    const room = F.cell(x, y).room;
    if (room < 0) return null;
    if (!F._lairSet) F._lairSet = new Set(F.lairs.map(l => l.id));
    return F._lairSet.has(room) ? room : null;
  }

  // 帰り道で避ける玄室：一度逃げて、まだ倒していないもの（探索中は避けず、態勢が整えば再挑戦する）
  fledLair(id) { return this.mode === 'return' && this.lairsFled.includes(id) && !this.lairsCleared.includes(id); }

  logRetry() { this.log('態勢を立て直して、もう一度挑む。', 'sys'); }
  // 探索をやめて地上へ引き返すと決める
  turnBack(why) {
    this.mode = 'return'; this.returnWhy = why;
    this.log(`${why}。地上へ引き返す。`, 'sys');
  }

  // 逃げた玄室に再挑戦できる態勢か。整っていなければその理由、整っていれば null
  lairUnready() {
    const c = partyCondition(this);
    if (this.party.some(x => !isAlive(x))) return '倒れた仲間がいる';
    if (c.bad || c.able < this.party.length) return '動けない仲間がいる';
    if (c.hp < LAIR_RETRY_HP) return '傷が癒えきらない';
    if ((c.hasHealer && c.healMP < LAIR_RETRY_MP) || c.mageMP < LAIR_RETRY_MP) return '呪文が残り少ない';
    return null;
  }

  // うろつく行き先にしてよい区画：逃げ出した玄室に入らずに、知っている道だけで行けるところ
  wanderable(F, known) {
    const ok = new Uint8Array(W * H);
    const start = this.lairIdAt(F, this.x, this.y);
    const q = [[this.x, this.y]]; ok[this.y * W + this.x] = 1;
    while (q.length) {
      const [x, y] = q.pop();
      for (let d = 0; d < 4; d++) {
        if (!F.passable(x, y, d)) continue;
        const nx = x + DX[d], ny = y + DY[d], i = ny * W + nx;
        if (ok[i] || !known[i]) continue;
        const l = this.lairIdAt(F, nx, ny);
        if (l !== null && l !== start && this.fledLair(l)) continue;
        ok[i] = 1; q.push([nx, ny]);
      }
    }
    // いま立っている部屋が逃げ出した玄室なら、通り抜けはできるが行き先にはしない
    if (start !== null && this.fledLair(start)) for (let i = 0; i < ok.length; i++) if (ok[i] && this.lairIdAt(F, i % W, (i / W) | 0) === start) ok[i] = 0;
    return ok;
  }

  // 帰還の呪文（〈帰還の祈り〉・〈転移の門〉）で地上へ。唱えられる仲間がいなければ false
  *castReturn(reason = '') {
    if (this.markPending) return false;   // 迷宮の主の首の呪いが、帰還の呪文を拒む
    const caster = this.party.find(c => canCast(c, SPELL_BY_ID.kikan)) || this.party.find(c => canCast(c, SPELL_BY_ID.teni));
    if (!caster) return false;
    const sp = canCast(caster, SPELL_BY_ID.kikan) ? SPELL_BY_ID.kikan : SPELL_BY_ID.teni;
    if (reason) { this.log(reason, 'sys'); yield 1; }
    this.log(`${caster.name}は${spellLabel(sp)}を唱えた。`, 'spell', FXP([], '', caster));
    yield 1;
    caster.mp[sp.school][sp.lv - 1]--;
    this.log('パーティを転移の光が包んだ。');
    yield 2;
    this.location = 'town';
    return true;
  }

  // 見通し：壁のない方向の隣の区画と、正面にまっすぐ見通せる区画（扉の先と暗闇は見えない）
  lookAround(F, known) {
    if (F.cell(this.x, this.y).dark) return;
    const see = (x, y) => { if (F.inside(x, y) && !F.cell(x, y).dark) known[y * W + x] = 1; };
    for (let d = 0; d < 4; d++) {
      if (F.wall(this.x, this.y, d) !== OPEN || !F.inside(this.x + DX[d], this.y + DY[d])) continue;
      see(this.x + DX[d], this.y + DY[d]);
    }
    let x = this.x, y = this.y;
    for (let k = 0; k < 5; k++) {
      if (F.wall(x, y, this.dir) !== OPEN || !F.inside(x + DX[this.dir], y + DY[this.dir])) break;
      x += DX[this.dir]; y += DY[this.dir];
      if (F.cell(x, y).dark) break;
      see(x, y);
    }
  }

  // 明るい部屋に入ったら、部屋の中全体が見える（地図に載る）
  seeRoom(F, known) {
    const c = F.cell(this.x, this.y);
    if (c.room < 0 || c.dark || !F.rooms) return;
    const r = F.rooms[c.room];
    // いびつな部屋は外接の四角に岩や別の小部屋を含むので、この部屋の区画だけを載せる
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) { const cc = F.cell(xx, yy); if (cc.room === c.room && !cc.dark) known[yy * W + xx] = 1; }
  }

  // ラスボスに挑めるか：行き先が「おまかせ」か「開始の階を指定」（ランダムでは挑まない）で、地下10階にいて、
  // 平均レベル（転職1回につき+1と数える）が推奨レベル＋2（＋方針の余裕）以上、全員がレベル13以上、
  // HPの合計が9割を超え、回復・攻撃の呪文がそれぞれ3割以上残っている
  bossReady() { return this.bossWorthy() && partyCondition(this).hp > BOSS_HP; }
  // HPのほかの条件（傷は手当てで治せるので分けておく）
  bossWorthy() {
    if ((this.settings.dest || 'auto') === 'random' || this.floor !== MAX_FLOOR || this.bossBeaten) return false;
    if (strengthLevel(this) < recommendedLevel(MAX_FLOOR) + 2 + policy(this).levelMargin) return false;
    if (this.party.some(c => isAlive(c) && c.level < BOSS_MIN_LEVEL)) return false;
    const c = partyCondition(this);
    return (!c.hasHealer || c.healMP >= BOSS_MP) && c.mageMP >= BOSS_MP;
  }
  // 主の居場所がわかるのは、その区画に入ったことがあるか、部屋の前で気配を感じ取ったことがあるとき
  bossKnown() { const B = this.F.boss; return !!B && (this.bossSensed || !!this.knownMap()[B.y * W + B.x]); }
  sensedBossAt(F, x, y) { return !!(this.bossSensed && F.boss && x === F.boss.x && y === F.boss.y); }
  // 迷宮の主：ゲームのシードで3体から1体（古いセーブは魔神ザルガドーラ）。1つの冒険の中では、倒しても変わらない
  currentBoss() {
    if (!this.bossId) this.bossId = BOSS_IDS[(this.seed >>> 0) % BOSS_IDS.length];
    return this.bossId;
  }
  encounterRate(cell) { return (cell.dark ? 0.07 : 0.045) + this.floor * 0.002; }

  chooseGoal() {
    const F = this.F, known = this.knownMap();
    const isKnown = (x, y) => known[y * W + x];
    // 知っているテレポートの罠は通り抜けられない（踏むと飛ばされる）
    const noTele = (x, y) => isKnown(x, y) && F.cell(x, y).type === 'teleport' ? 'block' : false;
    // 安全装置が働いたあとは、しばらく決めた場所へ向かう
    if (this.forceWander > 0 && this.lastWander && this.mode !== 'return') {
      this.forceWander--;
      const t = this.lastWander;
      if (!(t.x === this.x && t.y === this.y) && this.wanderable(F, known)[t.y * W + t.x]) return { goal: (x, y) => x === t.x && y === t.y, label: 'wander', avoidBoss: true };
      this.forceWander = 0;
    }
    // かんぬきの扉に気づいていれば、まず外しに行く（帰還中でも、近道は帰り道の助けになる）
    if (this.unbarFloor === this.floor && F.shortcut && !this.shortcuts.includes(this.floor)) {
      const sc = F.shortcut;
      return { goal: (x, y) => x === sc.x && y === sc.y, label: 'unbar', avoidBoss: true };
    }
    // 上へ戻るとき：上り階段と、上へ転移できる転移装置のうち、目的の階（帰還中は地上）までの合計の歩数が少ない方
    const upOrLift = this.upGoal(F, known, noTele);
    // ラスボスを倒したあとの帰り：最後の部屋のもう1つの扉（一方通行）の先がまだ未探索なら、そこを通って帰る。
    // 一度通れば地図に残るので、2回目からはそのまま帰り道として使われる
    if (this.mode === 'return' && this.bossBeaten && F.oneWayPath) {
      const onPath = new Set(F.oneWayPath.map(p => p.y * W + p.x));
      const beyond = (x, y) => !isKnown(x, y) && onPath.has(y * W + x);
      if (findPath(F, known, this.x, this.y, beyond, noTele)) return { goal: beyond, label: 'explore', avoidBoss: true };
    }
    if (this.mode === 'return') return upOrLift;
    const tf = targetFloor(this);
    // 玄室を倒し尽くしたあとの階の移動（下の「探索済み」を参照）：階段か転移装置の近い方で上の階へ上がり、同じ方ですぐに戻る
    if (this.lairBreak && (this.lairBreak.home !== tf || (this.bossKnown() && this.bossReady()))) this.lairBreak = null;   // 主に挑めるようになったら、往復はやめる
    if (this.lairBreak && this.floor === this.lairBreak.home) return this.lairBreakGoal(F, known, noTele);
    // 転移装置で上がったら、下り階段まで歩かずに、その場から転移装置で戻る
    if (this.lairBreak && F.elevator && this.x === F.elevator.x && this.y === F.elevator.y && this.warpDownDest() === this.lairBreak.home) {
      return { goal: (x, y) => x === F.elevator.x && y === F.elevator.y, label: 'warp', avoidBoss: true };
    }
    if (this.lairBreak && this.floor === this.lairBreak.home - 1 && isKnown(F.down.x, F.down.y)) {
      return { goal: (x, y) => x === F.down.x && y === F.down.y, label: 'down', avoidBoss: true };
    }
    if (this.floor > tf) return upOrLift;
    if (F.elevator && !this.elevators.includes(this.floor)) {
      const E = F.elevator;
      const toLift = (x, y) => x === E.x && y === E.y;
      if (findPath(F, known, this.x, this.y, toLift, noTele)) return { goal: toLift, label: 'elevator', avoidBoss: true };
    }
    // 下へ向かうとき：この階の転移装置から、目標の階により近い階へ転移できるなら使う
    if (F.elevator && this.warpDownDest() !== null) {
      const E = F.elevator;
      const toLift = (x, y) => x === E.x && y === E.y;
      // すでに転移装置の上にいれば、そのまま転移する（経路探索は自分の区画を目的地にできないため）
      if ((this.x === E.x && this.y === E.y) || findPath(F, known, this.x, this.y, toLift, noTele)) return { goal: toLift, label: 'warp', avoidBoss: true };
    }
    // 階を探索し尽くしてから下りる（転移装置や玄室を取りこぼさないため）
    const fullyExplored = !findPath(F, known, this.x, this.y, (x, y) => !isKnown(x, y), noTele);
    // 行き先が「開始の階を指定」のときは、開始の階から下の各階で、玄室も回ってから下りる
    const startFloor = /^\d+$/.test(this.settings.dest || '') ? +this.settings.dest : 0;
    const lairsLeft = startFloor && this.floor >= startFloor
      && F.lairs.some(l => !this.lairsCleared.includes(l.id) && isKnown(l.x, l.y));
    // 歩いて行ける所を探索し尽くしても、まだ見つけていないものがある（テレポートでしか行けない区画がある階）：
    // 見つけてあるテレポートの罠のうち、まだ踏んでいないものを踏んでみる。奥へ通じる罠（門）を踏めば、以後は道として使う。
    // 目標の階より浅い階では下り階段、目標の階でも玄室・転移装置・ボスの部屋が見つかっていなければ試す
    if (this.floor <= tf && fullyExplored) {
      const tried = this.teleTried[this.floor] || [];
      const gateKnown = F.gate && tried.includes(F.gate.y * W + F.gate.x);
      const toDown = (x, y) => x === F.down.x && y === F.down.y;
      const onDown = F.down && this.x === F.down.x && this.y === F.down.y;   // 経路探索は自分の区画を行き先にできない
      const needDown = this.floor < tf && F.down && !onDown && !(isKnown(F.down.x, F.down.y) && findPath(F, known, this.x, this.y, toDown, noTele));
      const needOther = F.lairs.some(l => !isKnown(l.x, l.y)) || (F.elevator && !isKnown(F.elevator.x, F.elevator.y))
        || (F.boss && !this.bossBeaten && !this.bossSensed && !isKnown(F.boss.x, F.boss.y));
      // 門の先へ行ったことはあっても、探索し終える前に離れていたら、もう一度門を通って続きを探す
      if (gateKnown && (needDown || needOther)) {
        const rest = (x, y) => !isKnown(x, y) && !this.sensedBossAt(F, x, y);
        if (findPath(F, known, F.gate.dest.x, F.gate.dest.y, rest, noTele)) return { goal: rest, label: 'explore', avoidBoss: true };
      }
      if (!gateKnown && (needDown || needOther)) {
        const untried = (x, y) => isKnown(x, y) && F.cell(x, y).type === 'teleport' && !tried.includes(y * W + x);
        if (findPath(F, known, this.x, this.y, untried, noTele)) return { goal: untried, label: 'teleport', avoidBoss: true };
      }
    }
    if (this.floor < tf && F.down && isKnown(F.down.x, F.down.y) && fullyExplored && !lairsLeft) {
      return { goal: (x, y) => x === F.down.x && y === F.down.y, label: 'down', avoidBoss: true };
    }
    // ボス
    // ラスボスに挑むのは、行き先が「おまかせ」か「開始の階を指定」のとき（ランダムでは挑まない）
    const bossReady = this.bossReady();
    if (bossReady && this.bossKnown()) return { goal: (x, y) => x === F.boss.x && y === F.boss.y, label: 'boss', avoidBoss: false };
    // ラスボスに挑めないうちは、ボスのいる区画の向こう（最後の部屋）は探索しない。
    // ボスの区画を通らずに行ける既知の区画（reach）から先の未踏の区画だけを目指す
    let reach = null;
    if (F.boss && !bossReady && !this.bossBeaten) {
      reach = new Uint8Array(W * H);
      const q = [[this.x, this.y]]; reach[this.y * W + this.x] = 1;
      while (q.length) {
        const [x, y] = q.pop();
        for (let d = 0; d < 4; d++) {
          if (!F.passable(x, y, d)) continue;
          const nx = x + DX[d], ny = y + DY[d];
          if (reach[ny * W + nx] || !isKnown(nx, ny) || (nx === F.boss.x && ny === F.boss.y)) continue;
          reach[ny * W + nx] = 1; q.push([nx, ny]);
        }
      }
    }
    const reachable = (x, y) => !reach || [0, 1, 2, 3].some(d => { const px = x - DX[d], py = y - DY[d]; return F.inside(px, py) && reach[py * W + px] && F.passable(px, py, d); });
    // 未踏の区画
    // 気配を感じ取ったボスの区画は、挑めるようになるまで探索の行き先にしない
    const unexplored = (x, y) => !isKnown(x, y) && reachable(x, y) && !(reach && this.sensedBossAt(F, x, y));
    if (findPath(F, known, this.x, this.y, unexplored, noTele)) {
      this.lastWander = null;
      return { goal: unexplored, label: 'explore', avoidBoss: !bossReady };
    }
    // 探索済み：玄室を回る or うろつく
    const lair = F.lairs.filter(l => !this.lairsCleared.includes(l.id) && isKnown(l.x, l.y));
    // 経験を積む階の玄室を全部倒したら、いったん上の階へ上がって、すぐに戻る（知っている玄室がひとつもなければ往復しない）。
    // 階を移ると玄室の魔物は復活するので、戻ってからまた玄室を回る（倒した途端にその場で復活はしない）
    if (!lair.length && this.floor === tf && this.floor >= 2 && F.lairs.some(l => isKnown(l.x, l.y))) {
      this.lairBreak = { home: this.floor };
      return this.lairBreakGoal(F, known, noTele);
    }
    // 目的地は「いま立っていない」玄室の部屋（立っている部屋なら、すでに戦闘が起きているはず）
    const hereLair = this.lairIdAt(F, this.x, this.y);
    const lairT = lair.filter(l => l.id !== hereLair);
    if (lairT.length) return { goal: (x, y) => lairT.some(l => l.id === this.lairIdAt(F, x, y)), label: 'lair', avoidBoss: true };
    // 逃げ出した玄室の中や、その玄室を通らないと行けないところへは、うろつきに行かない
    const free = this.wanderable(F, known);
    if (!this.lastWander || (this.lastWander.x === this.x && this.lastWander.y === this.y) || !free[this.lastWander.y * W + this.lastWander.x]) {
      // 地上へ戻ってレベルアップが必要か
      const knownCells = F.openCells().filter(p => free[p.y * W + p.x] && (!reach || reach[p.y * W + p.x]));
      this.lastWander = knownCells.length ? R.pick(knownCells) : { x: F.up.x, y: F.up.y };
    }
    const t = this.lastWander;
    return { goal: (x, y) => x === t.x && y === t.y, label: 'wander', avoidBoss: true };
  }

  // 情報欄に出す、迷宮にいるあいだ続く呪文（〈聖域の加護〉は保護、〈浮遊〉は浮遊）。なければ空
  buffText() {
    return [this.dungeonAC && '保護', this.dungeonFloat && '浮遊'].filter(Boolean).join('、');
  }

  // 情報欄に出す、いまの目標（「地下6階の探索」「傷が深いので帰還する」など）
  goalText() {
    if (this.location !== 'dungeon') return '出発の支度';
    if (this.mode === 'return') {
      const why = this.returnWhy;
      if (why === 'victory') return '迷宮の主の首を城下町へ持ち帰る';
      if (!why) return '地上へ帰還する';
      return `${WHY_GOAL[why] || `${why}ので`}帰還する`;
    }
    const tf = targetFloor(this), f = this.floor;
    // 玄室を倒し尽くしたあとの、上の階への往復（chooseGoal の lairBreak）
    const lb = this.lairBreak;
    if (lb && lb.home === tf) {
      if (f === lb.home && this.goalLabel === 'up') return `いったん地下${f - 1}階へ上がる`;
      if (f === lb.home && this.goalLabel === 'lift') return `いったん地下${this.warpUpDest() ?? f - 1}階へ上がる`;
      if (f < lb.home && (this.goalLabel === 'down' || this.goalLabel === 'warp')) return `地下${lb.home}階へ戻る`;
    }
    switch (this.goalLabel) {
      case 'boss': return '迷宮の主に挑む';
      case 'up': case 'lift': return `地下${tf}階へ戻る`;
      case 'down': case 'warp': return `地下${tf}階を目指す`;
      case 'teleport': return f < tf ? `地下${tf}階を目指す` : `地下${f}階の奥を目指す`;
      case 'elevator': return '転移装置を作動させる';
      case 'unbar': return '近道の扉を開ける';
      // お金がなくて目標の階を浅くしているときは「態勢を整える」
      case 'lair': case 'wander': return f >= tf ? `地下${f}階で${rebuilding(this) ? '態勢を整える' : '経験を積む'}` : `地下${f}階の部屋を回る`;
      default: return `地下${f}階の探索`;
    }
  }

  // この階のある区画までの歩数（行けなければ Infinity）。経路探索は自分の区画を行き先にできないので、立っていれば0歩
  stepsTo(F, known, noTele, to) {
    if (this.x === to.x && this.y === to.y) return 0;
    const p = findPath(F, known, this.x, this.y, (x, y) => x === to.x && y === to.y, noTele);
    return p ? p.length : Infinity;
  }
  // 玄室を復活させる往復で上がるときの行き先：上り階段と転移装置のうち近い方。
  // 途中で行ったり来たりしないよう、一度決めたら往復が終わるまで変えない（転移装置への道がなくなったときだけ階段にする）
  lairBreakGoal(F, known, noTele) {
    const E = F.elevator, lb = this.lairBreak;
    const se = E && this.warpUpDest() !== null ? this.stepsTo(F, known, noTele, E) : Infinity;
    if (lb.lift === undefined) lb.lift = se < this.stepsTo(F, known, noTele, F.up);
    const to = lb.lift && se < Infinity ? E : F.up;
    return { goal: (x, y) => x === to.x && y === to.y, label: to === E ? 'lift' : 'up', avoidBoss: true };
  }

  // 上へ戻るときの行き先。上り階段と転移装置について、目的の階までの合計の歩数を見積もって選ぶ。
  // 転移装置は何階分も飛ばせることがあるので、この階で近い方とは限らない。
  // ただしHPが少ないときは、この階での寄り道（階段より余分に歩く分）を LIFT_DETOUR 歩までにする
  upGoal(F, known, noTele) {
    const toUp = (x, y) => x === F.up.x && y === F.up.y;
    const stairs = { goal: toUp, label: 'up', avoidBoss: true };
    const dest = F.elevator ? this.warpUpDest() : null;
    if (dest === null) return stairs;
    const E = F.elevator;
    const toLift = (x, y) => x === E.x && y === E.y;
    const lift = { goal: toLift, label: 'lift', avoidBoss: true };
    const su = this.stepsTo(F, known, noTele, F.up), se = this.stepsTo(F, known, noTele, E);
    if (se === Infinity) return stairs;
    if (su === Infinity) return lift;
    // 一度決めた行き先は、その階を出るまで変えない（境目の区画で毎歩判断し直すと、
    // 1歩ごとに階段と転移装置を行き来して、同じ2区画を往復し続けることがあった）
    const key = `${this.stats.trips}:${this.floor}:${this.mode}`;
    if (this.upPick && this.upPick.key === key) return this.upPick.label === 'lift' ? lift : stairs;
    const pick = (r) => { this.upPick = { key, label: r.label }; return r; };
    // 目的の階（帰還中は地上＝0階）。そこへ着くまでに通り抜ける階の歩数を足す
    const T = this.mode === 'return' ? 0 : targetFloor(this);
    let viaStairs = su, viaLift = se;
    for (let k = T + 1; k < this.floor; k++) viaStairs += this.crossSteps(k, 'down');
    if (dest > T) { viaLift += this.crossSteps(dest, 'elevator'); for (let k = T + 1; k < dest; k++) viaLift += this.crossSteps(k, 'down'); }
    if (viaLift >= viaStairs) return pick(stairs);
    if (partyCondition(this).hp < LOW_HP && se - su > LIFT_DETOUR) return pick(stairs);
    return pick(lift);
  }
  // 別の階を、下り階段（または転移装置）から上り階段まで通り抜ける歩数。地図で道が分かっていればその歩数、
  // 分からなければ平均的な歩数で見積もる。その階の地図はいまは変わらないので、地図の広さで覚えておく
  crossSteps(k, from) {
    const F = getFloor(this.seed, k), known = this.knownMap(k);
    const start = from === 'elevator' ? F.elevator : F.down;
    const guess = from === 'elevator' ? CROSS_GUESS / 2 : CROSS_GUESS;
    if (!start) return guess;
    let n = 0; for (let i = 0; i < known.length; i++) n += known[i];
    const key = `${k}:${from}`;
    this.crossCache = this.crossCache || new Map();
    const c = this.crossCache.get(key);
    if (c && c.n === n) return c.v;
    const noTele = (x, y) => known[y * W + x] && F.cell(x, y).type === 'teleport' ? 'block' : false;
    const p = known[start.y * W + start.x] ? findPath(F, known, start.x, start.y, (x, y) => x === F.up.x && y === F.up.y, noTele) : null;
    const v = p ? p.length : guess;
    this.crossCache.set(key, { n, v });
    return v;
  }

  // 転移装置で別の階の転移装置へ移動
  *ride(dest) {
    const E = getFloor(this.seed, dest).elevator;
    this.log(`転移装置で地下${dest}階「${floorName(this.seed, dest)}」へ転移した。`, 'sys');
    this.floor = dest; this.x = E.x; this.y = E.y;
    this.lairsCleared = []; this.lairsFled = []; this.lastWander = null; this.unbarFloor = null;
    if (this.lairBreak && this.floor === this.lairBreak.home) this.lairBreak = null;
    this.knownMap()[this.y * W + this.x] = 1;
    if (this.mode !== 'return') this.mode = 'explore';
    yield 2;
  }
  // 上へ戻るときの転移先（使えなければ null）。帰還中は地下1階まで（地上へは転移できない）
  warpUpDest() {
    if (!this.elevators.includes(this.floor)) return null;
    const limit = this.mode === 'return' ? 1 : targetFloor(this);
    const dest = Math.max(0, ...this.elevators.filter(f => f >= 1 && f <= limit && f < this.floor));
    return dest >= 1 ? dest : null;
  }
  // 下へ向かうときの転移先（目標の階を超えない、今より深い一番深い階。使えなければ null）
  warpDownDest() {
    if (this.mode === 'return' || !this.elevators.includes(this.floor)) return null;
    // 玄室を復活させる往復の戻りは、元の階へ直接戻る
    const lb = this.lairBreak;
    if (lb && this.floor < lb.home && this.elevators.includes(lb.home)) return lb.home;
    let tf = targetFloor(this);
    // 開始の階を指定しているときは、開始の階までは転移してよいが、そこから先は階段で1階ずつ下りる
    const startFloor = /^\d+$/.test(this.settings.dest || '') ? +this.settings.dest : 0;
    if (startFloor) { if (this.floor >= startFloor) return null; tf = Math.min(tf, startFloor); }
    const dest = Math.max(0, ...this.elevators.filter(f => f > this.floor && f <= tf));
    return dest > this.floor ? dest : null;
  }

  *climb(dir) {
    if (dir < 0) {
      if (this.floor === 1) {
        this.log('階段を上り、地上へ出た。', 'sys');
        yield 1;
        this.location = 'town';
        return;
      }
      this.floor--;
      this.log(`階段を上った。地下${this.floor}階「${floorName(this.seed, this.floor)}」。`, 'sys');
    } else {
      this.floor++;
      if (this.floor > this.deepest) { this.deepest = this.floor; this.log(`地下${this.floor}階「${floorName(this.seed, this.floor)}」に初めて足を踏み入れた。`, 'good'); }
      else this.log(`階段を下りた。地下${this.floor}階「${floorName(this.seed, this.floor)}」。`, 'sys');
    }
    this.lairsCleared = [];
    this.lairsFled = [];
    this.lastWander = null;
    if (this.lairBreak && this.floor === this.lairBreak.home) this.lairBreak = null;
    this.knownMap()[this.y * W + this.x] = 1;
    if (this.mode !== 'return') this.mode = 'explore';
    yield 2;
  }

  // 手当ての要る仲間がいて、唱えられる呪文が残っている限り続ける（1回ごとに呪文の残りが減るので、必ず終わる）
  *camp(hurtBelow = 0.8, enough = null) {
    let did = false, cured = false;
    for (;;) {
      // HPが足りたら、残る麻痺や毒だけを治して終える
      const plan = campPlan(this, enough && enough() ? 0 : hurtBelow);
      if (!plan) {
        // 呪文で治せない麻痺には麻痺消し薬を、石化には黄金の霊薬を使う。僧侶の麻痺が治れば、続きの手当てはまた呪文でする
        if (!(yield* this.cureByPotion())) break;
        cured = true; continue;
      }
      if (!did) { this.log('パーティは野営して傷を手当てした。'); did = true; }
      const [caster, sp, t] = plan;
      if (HEAL_ONE(sp)) { yield* this.castHeals(caster, sp, t, hurtBelow, enough); continue; }
      yield* this.applyCampSpell(caster, sp, t);
      yield 1;
    }
    did ||= cured;
    // 呪文がなければ傷薬
    for (const c of this.party) {
      if (!isAlive(c)) continue;
      if (c.poison) {
        const i = curePotion(this, 'poison');
        if (i >= 0) { const nm = ITEMS[this.bag[i].id].name; this.bag.splice(i, 1); c.poison = false; this.log(`${c.name}は${nm}を飲んだ。`, '', FXP([c], 'heal', c)); did = true; yield 1; }
      }
      if (c.hp < c.maxhp * 0.35) {
        const i = healPotion(this, c, true);
        if (i >= 0) { this.usePotion(i, c, c); did = true; yield 1; }
      }
    }
    // 治療で麻痺が治ったり蘇生したりした仲間がいれば、隊列を組み直す（戦闘後と同じ並べ方）
    if (did) {
      const before = this.party.map(c => c.id).join(',');
      this.sortParty();
      if (this.party.map(c => c.id).join(',') !== before) { this.log('治療を終え、隊列を組み直した。'); yield 1; }
    }
    return did;
  }

  // 呪文で治せない石化・麻痺を、動ける仲間が薬で治す（〈解縛の祈り〉の回数が残っている仲間が先）。使えたら true
  *cureByPotion() {
    const by = this.party.find(canAct), { hogushi } = SPELL_BY_ID;
    if (!by) return false;
    const slots = (c) => (knowsSpell(c, hogushi) ? c.mp.priest[hogushi.lv - 1] : 0);
    for (const t of this.party.filter(c => ['stoned', 'paralyzed'].includes(c.status)).sort((a, b) => slots(b) - slots(a))) {
      const i = curePotion(this, t.status);
      if (i < 0) continue;
      this.usePotion(i, by, t);
      yield 1;
      return true;
    }
    return false;
  }
  // 袋の i 番目の薬を、by が t に使う。全快の薬で毒や石化なども治ったら、続けて1行で伝える
  usePotion(i, by, t) {
    const it = ITEMS[this.bag.splice(i, 1)[0].id], { hp, poison, status } = t, full = it.use.effect === 'fullheal';
    const text = this.healOne(it.use, t);
    const ills = full ? [status !== t.status ? STATUS_NAMES[status] : '', poison ? '毒' : ''].filter(Boolean) : [];
    this.log(`${by.name}は${it.name}を使った。${ills.length && hp === t.maxhp ? '' : text}`, '', FXP([t], 'heal', by));
    if (ills.length) this.log(`${t.name}の${ills.join('と')}が治った。`, '', FXP([t], 'heal'));
  }

  // 1人を癒やす呪文や薬の効果。結果の文を返す
  healOne(sp, t, h = sp.effect === 'heal' ? R.roll(sp.dice) : 0) {
    if (sp.effect === 'heal') { t.hp = Math.min(t.maxhp, t.hp + h); return `${t.name}の傷が${h}回復した。`; }
    if (sp.effect === 'fullheal') t.hp = t.maxhp;
    const { poison, status } = t;
    const cures = sp.effect === 'fullheal' ? ['poison', 'paralyzed', 'stoned'] : sp.cures;   // 〈解毒の祈り〉は毒だけ、〈解縛の祈り〉は麻痺だけ
    if (cures.includes('poison')) t.poison = false;
    if (cures.includes(t.status)) t.status = 'ok';
    if (sp.effect === 'fullheal') return `${t.name}の傷が完全に回復した。`;
    const names = [status !== t.status ? STATUS_NAMES[status] : '', poison && !t.poison ? '毒' : ''].filter(Boolean);
    return names.length ? `${t.name}の${names.join('と')}が治った。` : `${t.name}には効かなかった。`;
  }

  // 野営で、同じ癒やしの呪文が続くあいだは、術者ごとに「〇〇は僧Lv1〈△△〉を5回唱えた。」にまとめる。
  // HPの回復は行を出さず、唱えた行と同時に、癒やした全員のHPを増やして緑に光らせる。毒や麻痺などが治ったことは、続けて1行ずつ伝える。
  // 解毒と麻痺治しだけの呪文は、これまでどおり唱えた行のあとに結果を1行ずつ出す。
  // だれがだれに唱えるかは1回ごとに、その前の回復を見て決める（術者は1回ごとに入れ替わることがある）。
  // そこで、続く分を先に試してから元に戻し、術者ごとに並べ直して、行と一緒に反映していく。
  // 並べ直しても、だれが何回唱え、だれがどれだけ癒えるかは変わらない
  *castHeals(caster, sp, t, hurtBelow, enough) {
    const state = (c) => ({ hp: c.hp, poison: c.poison, status: c.status });
    const before = this.party.map(c => [c, state(c)]);
    const pay = (c, n) => { c.mp[sp.school][sp.lv - 1] -= n; };
    const byCaster = new Map();
    while (t) {
      pay(caster, 1);
      const h = sp.effect === 'heal' ? R.roll(sp.dice) : 0;
      this.healOne(sp, t, h);
      if (!byCaster.has(caster)) byCaster.set(caster, []);
      byCaster.get(caster).push([t, h]);
      if (enough && enough()) break;
      const next = campPlan(this, hurtBelow);
      if (!next || next[1] !== sp) break;
      [caster, , t] = next;
    }
    for (const [c, s] of before) Object.assign(c, s);
    for (const [c, casts] of byCaster) pay(c, -casts.length);
    for (const [c, casts] of byCaster) {
      const line = `${c.name}は${spellLabel(sp)}を${casts.length > 1 ? `${casts.length}回` : ''}唱えた。`;
      if (sp.effect !== 'cure') {   // 同じ出目でもう一度癒やす
        pay(c, casts.length);
        const cured = [];
        for (const [to, h] of casts) {
          const { poison, status } = to;
          this.healOne(sp, to, h);
          const names = [status !== to.status ? STATUS_NAMES[status] : '', poison && !to.poison ? '毒' : ''].filter(Boolean);
          if (names.length) cured.push([to, names, state(to)]);
          Object.assign(to, { poison, status });   // 状態の欄は、治ったことを伝える行と同時に変える（下で、手を区切る前に治す）
        }
        this.log(line, 'spell', FXP([...new Set(casts.map(([to]) => to))], 'heal', c));
        for (const [to, names, healed] of cured) {
          Object.assign(to, healed);
          this.log(`${to.name}の${names.join('と')}が治った。`, '', FXP([to], 'heal'));
        }
        yield 1;
        continue;
      }
      this.log(line, 'spell', FXP([], '', c));
      yield 1;
      for (const [to, h] of casts) {
        pay(c, 1);
        this.log(this.healOne(sp, to, h), '', FXP([to], 'heal'));
        yield 1;
      }
    }
  }

  // 唱えた行を出して一度区切り、そのあとで効果を反映して結果の行を出す（区切らないと、唱えた行と同時にHPが増えて見える）
  *applyCampSpell(caster, sp, t, quiet = false) {
    if (!quiet) { this.log(`${caster.name}は${spellLabel(sp)}を唱えた。`, 'spell', FXP([], '', caster)); yield 1; }
    caster.mp[sp.school][sp.lv - 1]--;
    let msg = '', failed = false;
    if (sp.effect === 'floatLong') {
      this.dungeonFloat = true;
      msg += 'パーティの体が宙に浮いた。';
    }
    if (sp.effect === 'acLong') {
      this.dungeonAC = sp.amount;
      msg += `パーティの守りが固くなった（AC-${sp.amount}）。`;
    }
    if (sp.effect === 'wardLong') {
      this.dungeonWard = Math.min(0.5, 0.3 + caster.level * 0.01);
      msg += `パーティは加護に包まれた（呪文・ブレスを${Math.round(this.dungeonWard * 100)}%軽減）。`;
    }
    if (sp.effect === 'heal' && sp.target === 'party') { const hs = this.party.filter(isAlive).map(p => { const h = R.roll(sp.dice); p.hp = Math.min(p.maxhp, p.hp + h); return h; }); msg += `パーティの傷が${rangeStr(hs)}回復した。`; }
    else if (HEAL_ONE(sp)) msg += this.healOne(sp, t);
    let ageLine = '';
    if (sp.effect === 'revive') {
      const p = sp.full ? 0.9 : Math.min(0.9, 0.4 + t.stats.vit * 0.025 + caster.level * 0.01);
      if (R.chance(p)) { t.status = 'ok'; t.hp = sp.full ? t.maxhp : 1; ageLine = this.ageOnRevive(t); msg += `${t.name}は生き返った！`; }
      else if (t.status === 'dead') { t.status = 'ash'; failed = true; msg += `${t.name}は灰になった…`; }
      else { t.status = 'lost'; failed = true; msg += `${t.name}は失われた…`; }
    }
    if (!quiet) {
      const tgt = sp.effect === 'heal' && sp.target === 'party' ? this.party.filter(isAlive) : ['floatLong', 'acLong', 'wardLong'].includes(sp.effect) ? this.party.filter(isAlive) : [t];
      const kind = ['floatLong', 'acLong', 'wardLong'].includes(sp.effect) ? 'buff' : sp.effect === 'revive' && t && t.status !== 'ok' ? 'dmg' : 'heal';
      this.log(msg, failed ? 'bad' : '', FXP(tgt, kind));
      if (ageLine) this.log(ageLine, 'stats');   // 蘇生で年を取ったら、次の行に（年齢が増えた値は赤）
    }
  }

  // 宝箱。this.chestView に表示状態（閉/開）を持たせ、画面に宝箱の絵を出す
  *chest(guaranteed) {
    this.chestView = { open: false };
    try { yield* this.chestBody(guaranteed); }
    finally { this.chestView = null; }
  }

  *chestBody(guaranteed) {
    const setting = this.settings.chest;
    this.log('宝箱がある。', 'sys');
    yield 2;
    if (setting === 'never') { this.log('宝箱は開けずに立ち去った。'); yield 1; return; }
    const floor = this.floor;
    const traps = ['なし', '毒針', 'ボウガン', 'ガス', '爆弾', 'しびれ針', 'テレポーター', '術者殺し', '警報'];
    const weights = [3, 2, 2, 1.5, 1 + floor * 0.2, 1 + floor * 0.15, floor >= 3 ? 1 : 0, floor >= 4 ? 0.8 : 0, floor >= 2 ? 1 : 0];
    let ti = 0; { let tot = weights.reduce((a, b) => a + b, 0), r = R.next() * tot; for (let i = 0; i < traps.length; i++) { r -= weights[i]; if (r < 0) { ti = i; break; } } }
    const trap = traps[ti];
    // 罠の識別・解除（初代の仕様が基準。素早さと運の両方を反映）
    //  基準値＝（素早さ＋運）÷2（切り捨て）
    //  識別：基準値×職業倍率（盗賊6・忍者4・ほか1）％、上限95％。〈真実の眼〉は95％
    //  解除：解除能力値＝レベル−階＋（盗賊・忍者は50）。0〜69の乱数がこれ未満なら成功（70以上は必ず成功、0以下は必ず失敗）
    //  解除に失敗したとき（罠の種類は正しい）：基準値×5％（上限95％）で発動を避け、もう一度挑戦できる
    //  罠の種類を間違えていたら、必ず発動する
    const base = (c) => Math.floor((c.stats.agi + c.stats.luk) / 2);
    const identifyRate = (c) => Math.min(95, base(c) * (c.cls === 'thief' ? 6 : c.cls === 'ninja' ? 4 : 1));
    const disarmAbility = (c) => c.level - floor + (c.cls === 'thief' || c.cls === 'ninja' ? 50 : 0);
    const able = this.party.filter(canAct);
    const trapper = able.filter(c => c.cls === 'thief' || c.cls === 'ninja');
    const identifier = [...able].sort((a, b) => identifyRate(b) - identifyRate(a))[0];
    const disarmer = [...(trapper.length ? trapper : able)].sort((a, b) => disarmAbility(b) - disarmAbility(a))[0];
    const detector = this.party.find(c => canCast(c, SPELL_BY_ID.minuki));
    const actor = disarmer;

    // 1. 罠を調べる：識別の得意な仲間（盗賊・忍者）がいればその仲間、識別率が〈真実の眼〉より低ければ〈真実の眼〉も使う
    let guess = null;
    const bestRate = identifier ? identifyRate(identifier) : 0;
    if (trapper.length && bestRate >= 80) {
      this.log(`${identifier.name}が罠を調べた。`);
      yield 1;
      guess = R.int(100) < bestRate ? trap : R.pick(traps);
      this.log(guess === 'なし' ? '罠はないようだ。' : `罠は「${guess}」のようだ。`);
      yield 1;
    } else if (detector && (floor >= 2 || setting === 'always')) {
      detector.mp.priest[1]--;
      this.log(`${detector.name}は${spellLabel(SPELL_BY_ID.minuki)}を唱えた。`, 'spell');
      yield 1;
      guess = R.int(100) < 95 ? trap : R.pick(traps);
      // 〈真実の眼〉も5%は見立て違いがあるので、盗賊が調べたときと同じく言い切らない
      this.log(guess === 'なし' ? '罠はないようだ。' : `罠は「${guess}」のようだ。`);
      yield 1;
    } else if (trapper.length) {
      this.log(`${identifier.name}が罠を調べた。`);
      yield 1;
      guess = R.int(100) < bestRate ? trap : R.pick(traps);
      this.log(guess === 'なし' ? '罠はないようだ。' : `罠は「${guess}」のようだ。`);
      yield 1;
    } else if (setting !== 'always' && floor > 2) {
      this.log('罠を調べる手段がない。宝箱はあきらめた。'); yield 1; return;
    }

    // 2. 罠を外す（罠がない見立てなら、そのまま開ける）
    let triggered = false;
    if (guess === null || guess === 'なし') {
      this.chestView.open = true;   // 絵は、この行と同時に開く
      this.tell(`${actor.name}は宝箱を開けた。`);
      yield 1;
      triggered = trap !== 'なし';
    } else {
      let done = false;
      for (let attempt = 0; attempt < 5 && !done && !triggered; attempt++) {
        this.log(`${actor.name}が罠を外そうとした。`);
        yield 1;
        if (trap === 'なし') {                       // 見立て違いで、実は罠がなかった
          this.log('……罠はなかったようだ。');
          done = true;
        } else if (guess !== trap) {                // 罠の種類を間違えていたら、必ず発動する
          triggered = true;
        } else {
          const ab = disarmAbility(actor);
          if (ab >= 70 || (ab > 0 && R.int(70) < ab)) {
            this.tell(`${actor.name}は罠を外した！`, 'good');
            done = true;
          } else if (R.int(100) < Math.min(95, base(actor) * 5)) {
            this.log('失敗した。……罠は作動しなかった。');
            yield 1;
          } else {
            this.log('失敗した。');
            yield 1;
            triggered = true;
          }
        }
      }
      if (!done && !triggered) { this.log('罠を外せなかった。宝箱はあきらめた。'); yield 1; return; }
      if (done) { this.chestView.open = true; yield 2; }
    }

    // 3. 罠が作動
    if (triggered) {
      const opener = actor;
      this.log(`罠「${trap}」が作動した！`, 'bad');
      yield 1;
      const all = this.party.filter(isAlive);
      switch (trap) {
        case '毒針': opener.poison = true; this.log(`${opener.name}は毒に冒された。`, 'bad'); break;
        case 'ボウガン': damageChar(this, opener, R.dice(floor, 8)); break;
        case 'ガス': { const hit = all.filter(c => !R.chance(c.stats.luk * 0.03)); this.log('毒ガスが広がった。', 'bad'); if (hit.length) logEach(this, hit, 'は毒に冒された。', 'bad', c => { c.poison = true; }); else this.log('誰も毒に冒されなかった。'); break; }
        case '爆弾': damageParty(this, all.map(c => [c, R.chance(c.stats.luk * 0.03) ? R.dice(floor, 3) : R.dice(floor, 6)])); break;
        case 'しびれ針': opener.status = 'paralyzed'; this.log(`${opener.name}は麻痺した。`, 'bad'); break;
        case 'テレポーター': { const p = R.pick(this.F.warpCells()); this.x = p.x; this.y = p.y; } this.knownMap()[this.y * W + this.x] = 1; this.log('どこかへ飛ばされた！', 'bad'); yield 1; return;
        // 呪文を使う仲間を、半々で麻痺か石化させる（運で避ける。もう石化している仲間はそのまま）
        case '術者殺し': for (const c of all) if ((maxSlots(c).mage[0] || maxSlots(c).priest[0]) && c.status !== 'stoned' && !R.chance(c.stats.luk * 0.03)) {
          c.status = R.chance(0.5) ? 'stoned' : 'paralyzed';
          this.log(`${c.name}は${c.status === 'stoned' ? '石になった' : '麻痺した'}。`, 'bad');
        } break;
        case '警報': { yield 1; const res = yield* battle(this, makeEncounter(floor, { seed: this.seed })); if (res.result === 'wipe') { yield* this.wipe(); return; } break; }
      }
      yield 1;
    }
    if (!this.party.some(canAct)) return;

    // 4. 中身
    this.chestView.open = true;
    this.stats.chests++;
    // アイテムは最大3個。1個目は玄室・ボス75%／通常45%、2個目以降はそれぞれ35%／20%
    let n = 0;
    if (R.chance(guaranteed ? 0.75 : 0.45)) {
      n = 1;
      while (n < 3 && R.chance(guaranteed ? 0.35 : 0.2)) n++;
    }
    // お金は約半分の宝箱に入っている（空の宝箱は作らない）。通常の宝箱は、品物があればお金はなし（45%）。
    // 玄室・ボスは、品物があるとき3回に2回はお金なし（全体の50%）。持ち物がいっぱいで品物を持ち帰れないときは必ず入っている
    if (!(n && this.bag.length < BAG_MAX && R.chance(guaranteed ? 2 / 3 : 1))) {
      const gold = (R.dice(floor * 2, 30) + (guaranteed ? floor * 50 : 0)) * 2;
      this.gold += gold;
      this.log(`${gold}Gを手に入れた。`, '');
      yield 1;
    }
    for (let i = 0; i < n; i++) {
      const it = this.dropItem(floor);
      const name = it.unknown;   // 拾った品はすべて未鑑定
      if (this.bag.length < BAG_MAX) {
        this.bag.push({ id: it.id, identified: false, from: floor });   // from：拾った階（持ち物整理で浅い階の品から手放す）
        this.log(`${name}を見つけた。`, '');
      } else {
        this.log(`${name}は持ちきれなかった。`);
      }
      yield 1;
    }
    yield 1;
  }

  dropItem(floor) {
    const cands = Object.values(ITEMS).filter(it => (it.floor === 0 && floor <= 3 && it.price >= 20) || (it.floor > 0 && it.floor <= floor && (it.deep || it.floor >= floor - 4)));
    return R.weighted(cands, it => (it.floor === 0 ? 1 : 1 + (it.floor >= floor - 1 ? 1 : 0) - (it.floor >= floor && (it.scarce || it.price > 20000) ? 0.7 : 0)) * (it.rare ? RARE_WEIGHT[it.rare] : 1));
  }

  *wipe(bossName = null) {
    this.stats.wipes++;
    const lostHead = this.markPending;
    this.markPending = false;
    this.victoryPending = false;   // ラスボスを倒しても、城下町に帰り着く前に全滅したら制覇にならない
    this.log('パーティは全滅した…', 'bad');
    if (lostHead) { yield 2; this.log(`${this.lastBossName || '迷宮の主'}の首は、迷宮の奥へ消えた…。`, 'bad'); }
    // 経歴：同じ場所での全滅が続いたら、1行にまとめて回数を数える（「地下10階でパーティ全滅（3回）」）。
    // 迷宮の主に敗れたときは「魔神ザルガドーラに挑み、敗れる」
    const key = bossName ? `boss:${bossName}` : this.floor;
    const text = bossName ? `${bossName}に挑み、敗れる` : `地下${this.floor}階でパーティ全滅`;
    for (const c of this.party) {
      const last = c.bio && c.bio[c.bio.length - 1];
      if (last && last.wipe === key) { last.n = (last.n || 1) + 1; last.text = `${text}（${last.n}回）`; }
      else addBio(c, text, c.age, { wipe: key });
    }
    yield 3;
    const lost = Math.floor(this.gold / 4);
    this.gold -= lost;
    this.log(`救助隊が亡骸を城下町へ運んだ。（謝礼として ${lost}G を支払った）`, 'sys');
    for (const c of this.party) if (c.status === 'asleep' || c.status === 'ok') die(c);
    this.location = 'town';
    yield 2;
  }

  *victory() {
    this.bossBeaten = true;
    const name = MONSTERS[this.currentBoss()].name;
    this.lastBossName = name;
    this.markPending = true;   // 名前の横の印と経歴は、城下町に生きて帰り着いたときに付く（awardMarks）
    this.stats.bossKills = (this.stats.bossKills || 0) + 1;
    if (this.cleared) {
      // 制覇後の再戦
      this.tell(`${name}を打ち倒した！（迷宮の主の撃破${this.stats.bossKills}回目）`, 'good');
      yield 3;
      yield* this.takeHead(name);
      this.mode = 'return'; this.returnWhy = 'victory';
      return;
    }
    // 初めて倒したとき：迷宮制覇は、城下町に生きて帰り着いた時点（arriveVictorious）で決まる
    this.victoryPending = true;
    this.tell(`${name}は崩れ落ちた！`, 'good');
    yield 3;
    yield* this.takeHead(name);
    this.mode = 'return'; this.returnWhy = 'victory';
  }
  // 討伐の証に首を取る。首の呪いのため、帰りは帰還の呪文を使えない（castReturn）
  *takeHead(name) {
    this.tell(`討伐の証に、${name}の首を取った。`, 'good');
    yield 3;
    this.tell('首にかかった呪いが、帰還の呪文を拒んでいる…。', 'bad');
    yield 3;
  }
  *sealHead() {
    this.tell('衛兵に、迷宮の主を討ち果たしたと告げた。', 'good');
    yield 3;
    this.tell('迷宮の主の首は、寺院で封印された。', 'good');
    yield 3;
  }
  // 制覇したあとの再戦で、迷宮の主の首を持ち帰ったとき
  *arriveWithHead() {
    yield 2;
    yield* this.sealHead();
    this.awardMarks();
    this.gold += 10000;
    this.tell('国王から、報奨金として10000Gが支払われた。', 'good');
    yield 3;
    this.tell(EMBERS, 'sys');
    yield 3;
  }
  // 迷宮の主を倒したパーティが城下町に帰り着いた：全員の、名前の横の印（bossKills）を1つ増やし、経歴に記す
  awardMarks() {
    if (!this.markPending) return;
    this.markPending = false;
    for (const c of this.party) {
      const told = (c.bio || []).some(b => b.boss);
      c.bossKills = (c.bossKills ?? (told ? 1 : 0)) + 1;   // この数を持つ前の保存では、経歴に撃破があれば1回とみなす
      if (!told) addBio(c, `${this.lastBossName || '迷宮の主'}を討ち果たす`, c.age, { boss: true });   // 初めてのときだけ
    }
  }
  // ラスボスを倒して城下町に帰り着いたとき：ここで迷宮制覇（おめでとう画面を出す）
  *arriveVictorious() {
    this.victoryPending = false;
    this.cleared = true;
    this.stats.clearedAt = Date.now();
    yield 2;
    yield* this.sealHead();
    for (const c of this.party) if (isAlive(c)) c.exp += 50000;
    this.gold += 50000;
    this.tell('国王から、報奨金として50000Gが支払われた。', 'good');
    yield 3;
    this.awardMarks();
    if (this.onVictory) this.onVictory();
    yield 1;   // おめでとう画面を閉じたあとに出す
    this.tell(EMBERS, 'sys');
    yield 3;
  }
}
