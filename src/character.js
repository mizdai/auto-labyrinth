// キャラクター生成・能力計算
import { R, diceAvg } from './rng.js';
import { RACES, CLASSES, STATS, STAT_NAMES, SPELLS, SPELL_BY_ID, spellLabel, NAME_SYLLABLES, NAME_SYLLABLES_SMALL, NAME_ENDINGS, STATUS_NAMES } from './data.js';
import { ITEMS, SLOTS } from './items.js';
import { TEMPER_IDS } from './temper.js';

let nextId = 1;
export function setNextId(n) { nextId = n; }
export function getNextId() { return nextId; }

// 名前の生成：音を2〜3個つなげ、ときどき長音（ー）や促音（ッ）を挟み、語尾を付ける。
// まれに「・」でつないだ2語の名前にする。全体で6文字まで
function namePart(minS, maxS) {
  const n = R.range(minS, maxS);
  return makePart(n);
}
// 音の数：1つ（語尾付き）20%、2つ 50%、3つ 30%
function nameSyllables() { const r = R.next(); return r < 0.2 ? 1 : r < 0.7 ? 2 : 3; }
function makePart(n) {
  let s = '', prev = '';
  for (let i = 0; i < n; i++) {
    let syl;
    do { syl = R.chance(0.22) ? R.pick(NAME_SYLLABLES_SMALL) : R.pick(NAME_SYLLABLES); } while (syl === prev);
    prev = syl;
    // 促音は、カ行・サ行・タ行・パ行・濁音などの前だけ
    if (i > 0 && R.chance(0.06) && !/[ーッン]$/.test(s) && /^[カ-ドバ-ポフヴ]/.test(syl) && !/^[ナ-ノ]/.test(syl)) s += 'ッ';
    s += syl;
    if (i < n - 1 && R.chance(0.12)) s += 'ー';
  }
  // 語尾は約45%で付ける。音が1つだけで1文字のときは、必ず付ける（2文字以上にする）
  let end = R.chance(0.45) || s.length < 2 ? R.pick(NAME_ENDINGS) : '';
  if (!(s.endsWith('ー') && /^[ーッ]/.test(end))) s += end;
  return s;
}
// 名前の文字数は、まず2〜6文字から同じ確率で決め、その長さになるまで作り直す（いろいろな長さが偏らず出る）
export function randomName(used = new Set()) {
  const len = R.range(2, 6);
  for (let t = 0; t < 300; t++) {
    const n = len >= 4 && R.chance(0.12) ? namePart(1, 2) + '・' + namePart(1, 2) : makePart(nameSyllables());
    if (n.length === len && !used.has(n)) return n;
  }
  for (let t = 0; t < 300; t++) {
    const n = makePart(nameSyllables());
    if (n.length >= 2 && n.length <= 6 && !used.has(n)) return n;
  }
  return 'ナナシ' + nextId;
}

export function rollBonus() {
  let b = R.range(5, 9);
  if (R.chance(0.12)) b += 10;
  if (R.chance(0.03)) b += 20;
  return b;
}

export function meetsReq(stats, cls) {
  const req = CLASSES[cls].req;
  return Object.entries(req).every(([k, v]) => stats[k] >= v);
}

// 目標職に就けるよう自動でボーナスを振る。成功時は stats を返す
export function allocate(race, cls, bonus, align = null) {
  const base = { ...RACES[race].base };
  const req = CLASSES[cls].req;
  let need = 0;
  for (const k of STATS) need += Math.max(0, (req[k] || 0) - base[k]);
  if (need > bonus) return null;
  const st = { ...base };
  for (const k of STATS) st[k] = Math.max(st[k], req[k] || 0);
  let rest = bonus - need;
  // 残りの振り方：
  // 1. 職業の優先する能力値を、順番に1点ずつ15まで（15あれば十分。18まではレベルアップで伸びる）
  // 2. 将来の転職先（性格で変わる。善の戦士→侍→君主など）の条件に届くまで、足りない分の大きい能力値から
  // 3. まだ余れば、低い能力値から順に底上げする（能力値はどれも同じ速さで伸びるので、低いものほど転職の足かせになる）
  const prio = CLASSES[cls].prio;
  for (let moved = true; rest > 0 && moved;) {
    moved = false;
    for (const k of prio) if (rest > 0 && st[k] < 15) { st[k]++; rest--; moved = true; }
  }
  // 目標の値にいちばん足りない能力値へ1点ずつ振る
  const fill = (goal) => {
    while (rest > 0) {
      const short = (k) => (goal[k] || 0) - st[k];
      const k = STATS.reduce((a, b) => short(b) > short(a) ? b : a);
      if (short(k) <= 0) return;
      st[k]++; rest--;
    }
  };
  for (const future of futureClasses(cls, align)) fill(CLASSES[future].req);
  fill(Object.fromEntries(STATS.map(k => [k, 18])));
  return st;
}
// 能力値が余ったときに見据える、将来の転職先（性格ごと、この順に条件を満たしていく）。
// 侍の条件は君主の条件に含まれるので、まず侍に届かせ、善なら残りで君主に近づける。
// 悪は忍者（全能力17）が遠すぎて点を散らすだけなので、侍まで（性格が善に変われば君主も狙える）
const FUTURE_CLASS = {
  fighter: { G: ['samurai', 'lord'], N: ['samurai'], E: ['samurai'] },
  mage:    { G: ['samurai', 'lord'], N: ['samurai'], E: ['samurai'] },
  priest:  { G: ['samurai', 'lord'], E: ['samurai'] },
  samurai: { G: ['lord'], N: ['lord'] },
};
function futureClasses(cls, align) {
  const byAlign = FUTURE_CLASS[cls];
  if (!byAlign) return [];
  return byAlign[align] || byAlign[Object.keys(byAlign)[0]];
}
// 作成時の性格：指定があって職業がなれるならそれ、なければ善→その職業の最初の性格
const alignFor = (cls, align) => align && CLASSES[cls].align.includes(align) ? align : (CLASSES[cls].align.includes('G') ? 'G' : CLASSES[cls].align[0]);

// 職業ごとの種族の出やすさ（重み）。向いている種族が多いが、どの種族もまれに出る
const RACE_WEIGHT = {
  fighter: { dwarf: 4, human: 3, gnome: 1, elf: 1, halfling: 0.4 },
  mage:    { elf: 4, human: 3, gnome: 2, halfling: 1, dwarf: 0.4 },
  priest:  { gnome: 4, dwarf: 3, elf: 2, human: 1.5, halfling: 0.4 },
  thief:   { halfling: 4, human: 2, gnome: 2, elf: 1.5, dwarf: 0.4 },
  bishop:  { elf: 3, gnome: 3, human: 1.5, dwarf: 1, halfling: 0.4 },
  samurai: { dwarf: 3, human: 3, elf: 1, gnome: 1, halfling: 0.3 },
  lord:    { dwarf: 3, human: 3, gnome: 1, elf: 1, halfling: 0.3 },
  ninja:   { human: 3, dwarf: 2, elf: 1.5, gnome: 1, halfling: 1 },
};
function pickRace(cls) {
  const w = Object.entries(RACE_WEIGHT[cls]);
  let r = R.next() * w.reduce((t, [, v]) => t + v, 0);
  for (const [race, v] of w) { if ((r -= v) < 0) return race; }
  return w[0][0];
}

// 職業 cls のキャラを作成。上位職は振り直しを繰り返し、だめなら fallback 職
export function createCharacter(cls, opts = {}) {
  const { align = null, fallback = null, tries = 150, used = new Set() } = opts;
  let stats = null, race = null, target = cls;
  for (let t = 0; t < tries && !stats; t++) {
    race = pickRace(cls);
    stats = allocate(race, cls, rollBonus(), alignFor(cls, align));
  }
  // 目指した職業に届かなければ代わりの職業。ボーナスは普通に振る（以前は30点固定で、忍者に届かない悪の構成の戦士が別格に強くなっていた）
  if (!stats && fallback) {
    target = fallback;
    for (let t = 0; t < tries && !stats; t++) { race = pickRace(fallback); stats = allocate(race, fallback, rollBonus(), alignFor(fallback, align)); }
    stats ||= { ...RACES[race].base };
  }
  if (!stats) { stats = allocate(race, cls, 40, alignFor(cls, align)) || { ...RACES[race].base }; }
  const c = CLASSES[target];
  let al = alignFor(target, align);
  const ch = {
    id: nextId++, name: randomName(used), race, cls: target, align: al,
    level: 1, exp: 0, stats, age: START_AGE + R.int(4), weeks: 0,
    hp: 0, maxhp: 0, status: 'ok', poison: false,
    equip: { weapon: null, armor: null, shield: null, helm: null, gloves: null, acc: null },
    mp: { mage: [0, 0, 0, 0, 0, 0, 0], priest: [0, 0, 0, 0, 0, 0, 0] },
    kills: 0, died: 0,
  };
  ch.maxhp = Math.max(3, c.hd + R.int(Math.ceil(c.hd * 0.5)) + vitBonus(ch));
  ch.hp = ch.maxhp;
  ch.spells = [];
  ch.temper = R.pick(TEMPER_IDS);   // 気質（ずっと変わらない）
  learnSpells(ch);
  restoreMP(ch);
  return ch;
}

// 今の職業・レベル・生命力で、最大HPを1から振り直した値（1レベル目は作成時と同じ振り方）
export function rollMaxHP(c) {
  const hd = CLASSES[c.cls].hd, vb = vitBonus(c);
  let t = Math.max(3, hd + R.int(Math.ceil(hd * 0.5)) + vb);
  for (let l = 2; l <= c.level; l++) t += Math.max(1, R.d(hd) + vb);
  return t;
}
// 初期年齢は種族によらず16〜19歳
export const START_AGE = 16;
// 週を進める（52週ごとに1歳）
export function passWeeks(c, n) {
  for (let i = 0; i < n; i++) { c.weeks = (c.weeks || 0) + 1; if (c.weeks % 52 === 0) c.age++; }
}
export const vitBonus = (c) => { const v = c.stats.vit; return v <= 3 ? -2 : v <= 5 ? -1 : v >= 18 ? 3 : v >= 17 ? 2 : v >= 16 ? 1 : 0; };
export const strBonus = (c) => { const v = c.stats.str; return v <= 5 ? -1 : v >= 18 ? 3 : v >= 17 ? 2 : v >= 16 ? 1 : 0; };
export const agiBonus = (c) => { const v = c.stats.agi; return v <= 5 ? -1 : v >= 18 ? 3 : v >= 16 ? 2 : v >= 14 ? 1 : 0; };

// 行動順の補正：素早さ13で+1、1ごとに1ずつ上がり、18で+6（5以下は-2）
export const initBonus = (c) => { const v = c.stats.agi; return v <= 5 ? -2 : Math.max(0, Math.min(6, v - 12)); };

export const isAlive = (c) => c.status !== 'dead' && c.status !== 'ash' && c.status !== 'lost';
// 死亡させ、死亡した回数（経歴に出す）を数える。灰になる・失われるのは、同じ死の続きなので数えない
export function die(c) {
  if (isAlive(c)) c.died = (c.died || 0) + 1;
  c.status = 'dead'; c.hp = 0;
}
export const canAct = (c) => c.status === 'ok';
export const isHealthy = (c) => c.status === 'ok' || c.status === 'asleep';

// 今の職業とレベルで使える呪文の回数（転職前に覚えた呪文は含まない）
function classSlots(c) {
  const res = { mage: [0, 0, 0, 0, 0, 0, 0], priest: [0, 0, 0, 0, 0, 0, 0] };
  const sp = CLASSES[c.cls].spells;
  for (const school of Object.keys(sp)) {
    // 解禁は step ごと、回数は解禁から grow レベルごとに1増える（専門職1.5、兼職3）
    const [start, step, grow = step] = sp[school];
    for (let s = 1; s <= 7; s++) {
      const first = start + step * (s - 1);
      if (c.level >= first) res[school][s - 1] = Math.min(9, 1 + Math.floor((c.level - first) / grow + 1e-9));
    }
  }
  return res;
}
// 呪文の回数：その呪文レベルの呪文を1つも覚えていなければ0。覚えていれば、今の職業とレベルの回数と、
// そのレベルで覚えている呪文の数の多いほう（上限9）。転職前に覚えた呪文も数に入る
export function maxSlots(c) {
  const res = classSlots(c);
  const has = { mage: [0, 0, 0, 0, 0, 0, 0], priest: [0, 0, 0, 0, 0, 0, 0] };
  for (const id of spellIds(c)) { const s = SPELL_BY_ID[id]; if (s) has[s.school][s.lv - 1]++; }
  for (const sc of ['mage', 'priest']) for (let i = 0; i < 7; i++) res[sc][i] = has[sc][i] ? Math.min(9, Math.max(res[sc][i], has[sc][i])) : 0;
  return res;
}
// 仲間としての有用さ（レベル相当）。控えの復帰や蘇生の順番に使う。
// レベルに加えて、転職前に覚えた呪文（今の職業ではまだ使えない最高レベル×1.5）と、
// 職業・レベルの割に高いHP（1レベル分の平均の伸びで割った値×0.7）を足す
export function charValue(c) {
  const own = classSlots(c);
  let v = c.level;
  for (const sc of ['mage', 'priest']) {
    let hi = 0;
    for (const id of c.learned || []) { const s = SPELL_BY_ID[id]; if (s && s.school === sc && own[sc][s.lv - 1] === 0) hi = Math.max(hi, s.lv); }
    v += hi * 1.5;
  }
  const hd = CLASSES[c.cls].hd, perLv = hd / 2 + 0.5;
  const expected = hd * 1.25 + perLv * (c.level - 1);
  v += Math.max(0, c.maxhp - expected) / perLv * 0.7;
  return v;
}
// ---- 編成の系統（戦士系・僧侶系・魔術師系・盗賊系） ----
// 1人は1人分として数え、何役も兼ねる仲間はその1人分を分け合う。
//  戦士・侍・君主は戦士系1、忍者は戦士系0.5＋盗賊系0.5、司教は僧侶系0.5＋魔術師系0.5。
//  転職前に覚えた呪文で、今の職業にない役割も担える仲間（元僧侶の魔術師など）は、その分も入れて1人分を分ける
export const KINDS = ['W', 'P', 'M', 'T'];
export const KIND_NAMES = { W: '戦士系', P: '僧侶系', M: '魔術師系', T: '盗賊系' };
const CLASS_KIND = {
  fighter: { W: 1 }, samurai: { W: 1 }, lord: { W: 1 }, ninja: { W: 0.5, T: 0.5 },
  priest: { P: 1 }, mage: { M: 1 }, bishop: { P: 0.5, M: 0.5 }, thief: { T: 1 },
};
export function headcount(c) {
  const v = { W: 0, P: 0, M: 0, T: 0, ...CLASS_KIND[c.cls] };
  const learned = (c.learned || []).map(id => SPELL_BY_ID[id]).filter(Boolean);
  if (!v.P && learned.some(s => s.school === 'priest' && s.effect === 'heal')) v.P = 1;
  if (!v.M && learned.some(s => s.school === 'mage' && s.effect === 'damage')) v.M = 1;
  const sum = KINDS.reduce((t, k) => t + v[k], 0);
  for (const k of KINDS) v[k] /= sum;
  return v;
}
export function headcountTotals(list) {
  const t = { W: 0, P: 0, M: 0, T: 0 };
  for (const c of list) { const v = headcount(c); for (const k of KINDS) t[k] += v[k]; }
  return t;
}
// 系統ごとの職業の候補（上から順に、なれるいちばん上の職業）。B は司教（僧侶系0.5＋魔術師系0.5）
const KIND_CLASSES = { W: ['ninja', 'lord', 'samurai', 'fighter'], T: ['ninja', 'thief'], P: ['priest'], M: ['mage'], B: ['bishop', 'priest'] };
const KIND_RACE = { W: 'fighter', T: 'thief', P: 'priest', M: 'mage', B: 'bishop' };
// 系統で新人を作る。ボーナスは10回振って最良を使い、能力値と性格でなれる職業のうち、候補のいちばん上に就く。
// alignOf(cls)：その職業に就くときの性格（就けない性格方針なら null）
export function createRecruit(kind, alignOf, used = new Set()) {
  const race = pickRace(KIND_RACE[kind]);
  let bonus = 0;
  for (let i = 0; i < 10; i++) bonus = Math.max(bonus, rollBonus());
  let cls = null, stats = null, align = null;
  for (const k of KIND_CLASSES[kind]) {
    const a = alignOf(k);
    if (!a) continue;
    const st = allocate(race, k, bonus, a);
    if (st) { cls = k; stats = st; align = a; break; }
  }
  if (!cls) {   // どの候補にもなれない（性格方針と合わないなど）：候補の最後の職業で作る
    cls = KIND_CLASSES[kind][KIND_CLASSES[kind].length - 1];
    align = alignOf(cls) || alignFor(cls, null);
    stats = allocate(race, cls, Math.max(bonus, 40), align) || { ...RACES[race].base };
  }
  const c = CLASSES[cls];
  const ch = {
    id: nextId++, name: randomName(used), race, cls, align, bonus,   // bonus：作ったときのボーナスポイント（経歴に出す）
    level: 1, exp: 0, stats, age: START_AGE + R.int(4), weeks: 0,
    hp: 0, maxhp: 0, status: 'ok', poison: false,
    equip: { weapon: null, armor: null, shield: null, helm: null, gloves: null, acc: null },
    mp: { mage: [0, 0, 0, 0, 0, 0, 0], priest: [0, 0, 0, 0, 0, 0, 0] },
    kills: 0, died: 0,
  };
  ch.maxhp = Math.max(3, c.hd + R.int(Math.ceil(c.hd * 0.5)) + vitBonus(ch));
  ch.hp = ch.maxhp;
  ch.spells = [];
  ch.temper = R.pick(TEMPER_IDS);   // 気質（ずっと変わらない）
  learnSpells(ch);
  restoreMP(ch);
  return ch;
}
// 覚えた呪文の一覧（c.spells）。一覧を持たない古いセーブの仲間は、前の仕組み（使える呪文レベルの呪文は全部、
// それに転職前に覚えた呪文）で覚えていた呪文を一覧にする
function spellIds(c) {
  if (!c.spells) {
    const m = classSlots(c);
    c.spells = SPELLS.filter(s => m[s.school][s.lv - 1] > 0 || (c.learned && c.learned.includes(s.id))).map(s => s.id);
  }
  return c.spells;
}
export const knowsSpell = (c, sp) => spellIds(c).includes(sp.id);
export function restoreMP(c) { const m = maxSlots(c); c.mp = { mage: [...m.mage], priest: [...m.priest] }; }
export function knownSpells(c) { const ids = spellIds(c); return SPELLS.filter(s => ids.includes(s.id)); }
// 呪文の習得判定（作成時・転職時・レベルアップ時）。
// 今の職業とレベルで使える呪文レベル、または1つでも覚えている呪文レベルの、まだ覚えていない呪文を1つずつ判定する。
// 魔術師系は知恵、僧侶系は信仰：0〜29の乱数がその値より小さければ覚える（18なら60%）。覚え損ねた呪文は次の機会にまた判定する。
// 使えるようになった呪文レベルで1つも覚えられなかったときは、そのレベルの呪文から1つを必ず覚える
export function learnSpells(c) {
  const ids = spellIds(c);
  const open = classSlots(c);
  for (const sc of ['mage', 'priest']) {
    const attr = sc === 'mage' ? c.stats.iq : c.stats.pie;
    for (let lv = 1; lv <= 7; lv++) {
      const pool = SPELLS.filter(s => s.school === sc && s.lv === lv);
      const unlocked = open[sc][lv - 1] > 0;
      const has = () => pool.some(s => ids.includes(s.id));
      if (!unlocked && !has()) continue;
      for (const s of pool) if (!ids.includes(s.id) && R.int(30) < attr) ids.push(s.id);
      if (unlocked && !has()) ids.push(R.pick(pool).id);
    }
  }
}
export function canCast(c, sp) {
  return canAct(c) && c.mp[sp.school][sp.lv - 1] > 0 && knowsSpell(c, sp);
}

// 今の職業で装備できない品を外し、外した品を返す
function takeOffUnfit(c) {
  const removed = [];
  for (const s of SLOTS) {
    const e = c.equip[s];
    if (e && !canEquip(c, ITEMS[e.id])) { removed.push(e); c.equip[s] = null; }
  }
  return removed;
}

// 転職：レベル1・経験値0に戻り、能力値は8ずつ下がる（種族の基本値が下限）。
// 最大HPと、それまでに覚えた呪文は残る（呪文の回数は、覚えている呪文の数だけ残る）
export const CLASS_CHANGE_WEEKS = 252;
export const CLASS_CHANGE_STAT_LOSS = 8;
export function changeClass(c, cls) {
  const from = c.cls;
  c.learned = [...new Set([...(c.learned || []), ...spellIds(c)])];
  c.history = [...(c.history || []), from];
  c.cls = cls;
  c.level = 1; c.exp = 0;
  // 能力値は転職前から8ずつ下がる（種族の基本値より下にはならない。転職先の条件を割ることもある）
  const base = RACES[c.race].base;
  c.stats = Object.fromEntries(STATS.map(k => [k, Math.max(base[k], c.stats[k] - CLASS_CHANGE_STAT_LOSS)]));
  c.status = 'ok'; c.hp = c.maxhp;
  passWeeks(c, CLASS_CHANGE_WEEKS);   // 転職の修行で、そのキャラだけ時間が経つ
  const removed = takeOffUnfit(c);
  if (c.heldWeapon) { removed.push(c.heldWeapon); c.heldWeapon = null; }   // 以前の版の保存データで、忍者が別に持ち歩いていた武器
  learnSpells(c);   // 転職先の職業でレベル1から使える呪文の習得判定
  restoreMP(c);
  return { from, removed };
}
// 品の力による転職（〈盗賊の苦無〉）：経験値・能力値・最大HP・年齢・覚えた呪文はそのままで、職業が変わる。
// レベルは、今の経験値で新しい職業なら届くレベルに合わせる（必要な経験値の多い職業になれば下がる。上がりはしない）
export function promoteClass(c, cls) {
  const from = c.cls;
  c.history = [...(c.history || []), from];
  c.kept = (c.kept || 0) + 1;
  c.cls = cls;
  while (c.level > 1 && c.exp < expFor(cls, c.level)) c.level--;
  return { from, removed: takeOffUnfit(c) };
}
// レベル1からやり直した転職の回数（経験値を保った転職は数えない）。レベルの割に強い分を、AIが見積もるのに使う
export const restarts = (c) => (c.history || []).length - (c.kept || 0);
// 性格の変化：友好的な魔物を襲うと善の仲間が悪に、立ち去ると悪の仲間が善に変わることがある（中立は変わらない）。
// 今の職業に関係なく変わる（悪の君主や善の忍者もありうる）。職業の性格の条件は、作成時と転職時だけに効く
export const ALIGN_SHIFT = { fight: { from: 'G', to: 'E', p: 0.2 }, leave: { from: 'E', to: 'G', p: 0.1 } };
export function shiftAlignment(c, act) {
  const s = ALIGN_SHIFT[act];
  if (!s || c.align !== s.from || !isAlive(c)) return false;
  if (!R.chance(s.p)) return false;
  c.align = s.to;
  return true;
}

// パーティ欄の「状態」：いちばん重いものを1つだけ（死亡など→石化→麻痺→睡眠→恐怖→沈黙→毒）。恐怖と沈黙は、戦闘中だけのもの
// ステータス画面には全部を出す（倒れているときは、それだけ）
export function conditionsOf(c) {
  if (['dead', 'ash', 'lost'].includes(c.status)) return [STATUS_NAMES[c.status]];
  return [STATUS_NAMES[c.status], c._afraid > 0 && '恐怖', c._silenced && '沈黙', c.poison && '毒'].filter(Boolean);
}
const conditionOf = (c) => conditionsOf(c)[0] || '';
// 状態の欄を黄色にするもの：治すまで続く状態異常。睡眠・恐怖・沈黙は、放っておいても戦闘が終わるまでに消えるので色を付けない
export const needsCure = (name) => ['毒', '麻痺', '石化'].includes(name);
// パーティ欄の1行に出す値。buff：隊全体にかかっているACの下げ幅。mp は呪文の残り回数（全レベルの合計）の割合で、呪文を使えなければ null
export function rowOf(c, buff = 0) {
  const ms = maxSlots(c);
  let max = 0, now = 0;
  for (const sc of ['mage', 'priest']) for (let i = 0; i < 7; i++) { max += ms[sc][i]; now += Math.min(c.mp[sc][i], ms[sc][i]); }
  const { race, cls, history, align, temper, level, hp, maxhp, status, poison } = c;
  return { race, cls, history, align, temper, level, hp, maxhp, status, poison, st: conditionOf(c), ac: charAC(c, buff), mp: max ? now / max : null };
}

export function hasMP(c) { return c.mp.mage.some(v => v > 0) || c.mp.priest.some(v => v > 0); }
export function mpRatio(c) {
  const m = maxSlots(c); let a = 0, b = 0;
  for (const sc of ['mage', 'priest']) for (let i = 0; i < 7; i++) { a += c.mp[sc][i] * (i + 1); b += m[sc][i] * (i + 1); }
  return b ? a / b : 1;
}

export function equipItems(c) { return SLOTS.map(s => c.equip[s]).filter(Boolean).map(e => ITEMS[e.id]); }

export function charAC(c, buff = 0) {
  let ac = 10;
  for (const it of equipItems(c)) ac -= it.ac;
  if (c.cls === 'ninja') {
    const armored = c.equip.armor || c.equip.shield;
    ac -= armored ? Math.floor(c.level / 5) : Math.floor(c.level / 3) + 2;
  }
  ac -= agiBonus(c) > 1 ? 1 : 0;
  return ac - buff;
}
export function hitBonus(c) {
  const cl = CLASSES[c.cls];
  const w = c.equip.weapon ? ITEMS[c.equip.weapon.id] : null;
  return cl.hitBase + Math.floor(c.level / cl.hitDiv) + strBonus(c) + (w ? w.hit : 0);
}
export function numAttacks(c) {
  const cl = CLASSES[c.cls];
  const w = c.equip.weapon ? ITEMS[c.equip.weapon.id] : null;
  let n = cl.atkDiv ? 1 + Math.floor(c.level / cl.atkDiv) : 1;
  n = Math.min(cl.maxAtk, n) + (w && w.extraAtk ? w.extraAtk : 0);
  return n;
}
export function weaponDice(c) {
  const w = c.equip.weapon ? ITEMS[c.equip.weapon.id] : null;
  if (w) return w.dmg;
  if (c.cls === 'ninja') return [2, 4 + Math.floor(c.level / 4), 0];
  return [1, 2, 0];
}

// 忍者はLv15から素手で戦う（羅刹の爪を持っていれば、それで戦う）
export const NINJA_BARE_LV = 15;
export function ninjaWantsBare(c, e) { return c.cls === 'ninja' && c.level >= NINJA_BARE_LV && !(e && e.id === 'rasetsu'); }

export function canEquip(c, item) { return item.classes.includes(CLASSES[c.cls].key); }

// Lv l から次のLvまでに必要な経験値：職業の基準値 × (0.3 ＋ 6.6 × l^5 ÷ (l^4 ＋ 11^4))。全レベルでこの1つの式を使う。
// 低いうちはほぼ 0.3 で一定、中盤で急に増え、高くなるとレベルに比例する増え方に落ち着く（11は、切り替わりの真ん中のレベル）
export const expStep = (cls, l) => Math.round(CLASSES[cls].exp * (0.3 + 6.6 * l ** 5 / (l ** 4 + 11 ** 4)));
// 経験値テーブル（Lv に到達するのに必要な累計経験値）
export function expFor(cls, level) {
  let t = 0;
  for (let l = 1; l < level; l++) t += expStep(cls, l);
  return t;
}
export const expNext = (c) => expFor(c.cls, c.level + 1);

// 宿屋で呼ぶ。上がった場合は、1レベルごとに
//   「〇〇はレベル6に上がった！」「HP 53→71　力 15→16」「僧Lv1〈癒しの手〉の呪文を覚えた！」
// の形の行を、[文, その行が出たときの姿] の並びで返す（2行目は変化した値だけ、3行目からは覚えた呪文があるときだけ、1つずつ）。
// 仲間には全部を一度に反映する（途中で保存しても、伸びた分が失われないように）。姿は、画面をログの行にそろえるための写しで、
// Lvは1行目、HPと能力値は2行目、老衰は最後の行で変わる。最後の行の姿は null（いまの仲間そのもの）
export function tryLevelUp(c) {
  const lines = [];
  while (c.exp >= expNext(c)) {
    const beforeSpells = new Set(knownSpells(c).map(s => s.id));
    const was = { hp: c.hp, maxhp: c.maxhp, stats: { ...c.stats } };
    c.level++;
    const statChanges = [];
    // 能力値の増減（初代の仕様が基準）：能力値ごとに独立して判定する。
    // 25%で変化なし。残りは0〜129の乱数が満年齢未満なら−1、以上なら+1（若いほど上がりやすい）。
    // 上限18より上には上がらないが、上限でも下がる判定はふつうに行う。1未満にはならない
    for (const k of STATS) {
      if (R.chance(0.25)) continue;
      const old = c.stats[k];
      if (R.int(130) < c.age) c.stats[k] = Math.max(1, c.stats[k] - 1);
      else c.stats[k] = Math.min(18, c.stats[k] + 1);
      if (c.stats[k] !== old) statChanges.push(`${STAT_NAMES[k]} ${old}→${c.stats[k]}`);
    }
    // HP：全レベル分を振り直し、今の最大HPより高ければその値に、届かなければ1だけ増える
    const rolled = rollMaxHP(c);
    const gain = Math.max(1, rolled - c.maxhp);
    c.maxhp += gain; c.hp += gain;
    const changes = [`HP ${was.maxhp}→${c.maxhp}`, ...statChanges];
    learnSpells(c);   // 能力値が変わったあとの知恵・信仰で判定する
    const m = maxSlots(c);
    for (const sc of ['mage', 'priest']) for (let i = 0; i < 7; i++) c.mp[sc][i] = Math.max(c.mp[sc][i], m[sc][i]);
    const learned = knownSpells(c).filter(s => !beforeSpells.has(s.id)).map(spellLabel);
    const now = structuredClone(c);
    lines.push([`${c.name}はレベル${c.level}に上がった！`, { ...now, ...was }]);
    lines.push([changes.join('　'), now]);
    for (const n of learned) lines.push([`${n}の呪文を覚えた！`, now]);
    // 生命力が2以下になったら老衰で亡くなる（蘇生できない）
    if (c.stats.vit <= 2) {
      die(c); c.status = 'lost'; c.oldAge = true;
      lines.push([`${c.name}は老いて力尽きた…（老衰）`, null]);
      break;
    }
  }
  if (lines.length) lines.at(-1)[1] = null;
  return lines;
}

export function drainLevel(c, n) {
  for (let i = 0; i < n && c.level > 1; i++) {
    c.level--;
    const loss = Math.max(1, Math.round(CLASSES[c.cls].hd / 2 + 0.5));
    c.maxhp = Math.max(1, c.maxhp - loss);
    c.hp = Math.min(c.hp, c.maxhp);
  }
  c.exp = Math.min(c.exp, Math.max(0, expFor(c.cls, c.level + 1) - 1));
  const m = maxSlots(c);
  for (const sc of ['mage', 'priest']) for (let i = 0; i < 7; i++) c.mp[sc][i] = Math.min(c.mp[sc][i], m[sc][i]);
}

export function itemScore(c, item) {
  if (!canEquip(c, item) || item.cursed) return -1;
  if (item.promote) return 0;   // 転職のための品。武器としては欲しがらない
  if (item.type === 'weapon') {
    if (ninjaWantsBare(c, item)) return 0;   // 素手で戦う忍者は、武器を欲しがらない
    let s = diceAvg(item.dmg) + item.hit * 1.2;
    if (item.extraAtk) s += 8;
    if (item.crit) s += 6;
    if (item.slay) s += 2;
    return s;
  }
  // 防具と装身具：AC1につき3点、抵抗1%につき0.4点、毎ターンの回復は8点
  return item.ac * 3 + Math.round((item.save || 0) * 100) * 0.4 + (item.regen ? 8 : 0);
}
// 魔物の状態異常の攻撃（毒・麻痺・石化・吸収・急所）とブレス（成功でダメージ半分）への抵抗率：20 ＋（自分のLv − 魔物のLv）× 2 ＋ 運（%）＋ 装飾品。5〜95%
export function statusResist(c, monLv) {
  let s = (20 + (c.level - monLv) * 2 + c.stats.luk) / 100;
  for (const e of Object.values(c.equip)) if (e && ITEMS[e.id].save) s += ITEMS[e.id].save;
  return Math.max(0.05, Math.min(0.95, s));
}

export function roleOf(c) {
  const k = c.cls;
  return { fighter: 'front', samurai: 'front', lord: 'front', ninja: 'front', priest: 'mid', thief: 'back', mage: 'back', bishop: 'back' }[k];
}
