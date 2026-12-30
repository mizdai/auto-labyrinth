// docs/monster-list.md の「魔物一覧」の表と種別の内訳を、src/monsters.js から書き出し直す
// 使い方: node tools/monster_list.mjs（魔物を変えたら実行する）
import { SPELL_BY_ID } from '../src/data.js';
import fs from 'fs';
import { MONSTERS, SPECIAL_RATE, breathRate, castRate } from '../src/monsters.js';
import { BOSSES } from '../src/combat.js';
import { diceAvg } from '../src/rng.js';
const file = new URL('../docs/monster-list.md', import.meta.url);
const TYPE = { beast: '獣', caster: '術者', undead: '不死', human: '人間', demon: '魔神', spirit: '霊体', humanoid: '亜人', dragon: '竜', golem: '巨像', giant: '巨人', slime: '粘体', insect: '虫' };
const dice = ([n, d, b]) => `${n}d${d}${b ? `+${b}` : ''}`;
const pct = (x) => `${Math.round(x * 100)}%`;
const traits = (m) => {
  const f = m.flags, o = [];
  if (f.boss) o.push('迷宮の主');
  if (f.mage) o.push(`魔術師呪文Lv${f.mage}まで`);
  if (f.priest) o.push(`僧侶呪文Lv${f.priest}まで`);
  for (const [ids, what] of [[m.addSpells, 'も唱える'], [m.banSpells, 'は唱えない']]) if (ids.length) o.push(ids.map(id => `〈${SPELL_BY_ID[id].name}〉`).join('') + what);
  if (f.mage || f.priest) o.push(`唱える確率${pct(castRate(m))}`);
  if (f.breath) o.push(`息を吐く${pct(breathRate(m))}`);
  if (f.breathShare) o.push(`息の威力は残りHPの${f.breathShare}%`);
  if (f.breathStone) o.push(`息で石化${f.breathStone}%`);
  for (const [k, n] of [['poison', '毒'], ['paralyze', '麻痺'], ['stone', '石化'], ['drain', 'レベル吸収']]) {
    if (f[k]) o.push(n + (k === 'drain' ? f.drain : '') + (f[k + 'Rate'] != null && f[k + 'Rate'] / 100 !== SPECIAL_RATE[k] ? `（発生率${f[k + 'Rate']}%）` : ''));
  }
  if (f.crit) o.push(`急所${m.lv * 2 + 1}%`);
  if (f.call) o.push('仲間を呼ぶ');
  if (f.regen) o.push('再生');
  if (f.resist) o.push(`呪文無効率${pct(f.resist)}`);
  if (f.physHalf) o.push('武器ダメージ半減');
  if (f.spellHalf) o.push('攻撃呪文ダメージ半減');
  if (f.noSleep) o.push('眠らない');
  if (f.noStone) o.push('石化しない');
  if (f.swift) o.push('素早い');
  if (f.slow) o.push('鈍い');
  if (f.flee) o.push('逃げる');
  const known = ['boss', 'mage', 'priest', 'cast', 'breath', 'breathRate', 'breathStone', 'breathShare', 'poison', 'paralyze', 'stone', 'drain', 'poisonRate', 'paralyzeRate', 'stoneRate', 'drainRate', 'crit', 'call', 'regen', 'resist', 'physHalf', 'spellHalf', 'noSleep', 'noStone', 'flee', 'swift', 'slow', 'undead'];
  for (const k of Object.keys(f)) if (!known.includes(k)) throw new Error(`${m.id}: 一覧に書き方のない特徴 ${k}`);
  if (f.boss) o.push(`取り巻き：${BOSSES[m.id].escort.map(([id, n]) => MONSTERS[id].name + (n > 1 ? `×${n}` : '')).join('、')}`);
  return o.join('、') || '―';
};
const all = Object.values(MONSTERS);
const key = (m) => m.flags.boss ? 99 : m.floors[0];
const list = [...all].sort((a, b) => key(a) - key(b) || a.lv - b.lv);
const row = (m) => {
  const [a, b] = m.floors;
  const melee = m.atk.reduce((s, d) => s + diceAvg(d), 0);
  return `| ${[m.id, m.name, TYPE[m.type], m.flags.boss ? '最深部' : a === b ? a : `${a}〜${b}`, m.lv, `${dice(m.hp)}（${diceAvg(m.hp)}）`, m.ac, m.atk.map(dice).join('、'), melee, dice(m.group), traits(m), m.exp.toLocaleString('en-US')].join(' | ')} |`;
};
const table = ['| ID | 今の名前 | 種別 | 出現階 | Lv | HP（平均） | AC | 攻撃（1回ごと） | 打撃の合計（平均） | 出現数 | 特徴 | 経験値 |', '|---|---|---|---|---|---|---|---|---|---|---|---|', ...list.map(row)].join('\n');
const count = {};
for (const m of all) count[TYPE[m.type]] = (count[TYPE[m.type]] || 0) + 1;
let s = fs.readFileSync(file, 'utf8');
const put = (re, text) => { if (!re.test(s)) throw new Error(`見つからない: ${re}`); s = s.replace(re, () => text); };
put(/現在の魔物全\d+種/, `現在の魔物全${all.length}種`);
put(/## 種別の内訳\n\n[^\n]*/, `## 種別の内訳\n\n${Object.entries(count).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}種`).join('、')}`);
put(/\| ID \| 今の名前[^\n]*\n(\|[^\n]*\n?)+/, table + '\n');
fs.writeFileSync(file, s);
console.log(`${all.length}種を書き出した`);
