// アイテム定義（オリジナル）
// [id, 名前, 未鑑定名, 種類, 価格, 装備可能職(キー文字), 性能, 出現開始階(0=店売り)]
// 価格：普通の品は、強くなるほど上がり方をゆるめる（終盤は拾って売る数が多く、お金が余りすぎるため）。
// レア（rare）は、特別感が出るように桁を上げておく
// deep：出始めの階から最下層まで、ずっと宝箱から出る品（ほかの品は、出始めの階から4階下まで）
// scarce：出始めの階では出にくい品（レアの高い品と同じ扱い。game.js の dropItem）
import { parseDice } from './rng.js';
import { SPELL_BY_ID } from './data.js';

const ALL = 'FMPTBSLN';
const RAW = [
  // 武器
  ['dagger',      '短剣',         '短い刃物', 'weapon', 10,    'FMTBSLN', { dmg: '1d4' }, 0],
  ['staff',       '杖',       '杖',       'weapon', 10,    ALL,       { dmg: '1d5' }, 0],
  ['mace',        '槌鉾',     '鈍器',     'weapon', 30,    'FPBSL',   { dmg: '1d7' }, 0],
  ['shortsword',  '小剣',         '剣',       'weapon', 15,    'FTSLN',   { dmg: '1d6' }, 0],
  ['longsword',   '長剣',         '剣',       'weapon', 25,    'FSL',     { dmg: '1d8' }, 0],
  ['axe',         '戦斧',         '斧',       'weapon', 60,    'FSL',     { dmg: '1d10', hit: -1 }, 0],
  ['dagger1',     '鋼の短剣',       '短い刃物', 'weapon', 600,   'FMTBSLN', { dmg: '1d4+1', hit: 1 }, 2],
  ['mace1',       '鋼の槌鉾',       '鈍器',     'weapon', 1000,  'FPBSL',   { dmg: '1d7+1', hit: 1 }, 2],
  ['shortsword1', '鋼の小剣',       '剣',       'weapon', 800,   'FTSLN',   { dmg: '1d6+1', hit: 1 }, 2],
  ['longsword1',  '鋼の長剣',       '剣',       'weapon', 1200,  'FSL',     { dmg: '1d8+1', hit: 1 }, 2],
  ['cursedblade', '血錆の剣',     '剣',       'weapon', 50,    'FSL',     { dmg: '1d8', hit: -3, cursed: true }, 2],
  ['axe1',        '鋼の戦斧',       '斧',       'weapon', 1500,  'FSL',     { dmg: '1d10+1' }, 3],
  ['staff1',      '白樺の杖',         '杖',       'weapon', 700,   ALL,       { dmg: '1d5+1', hit: 1 }, 3],
  ['longsword2',  '白鋼の長剣',       '剣',       'weapon', 3200,  'FSL',     { dmg: '1d8+2', hit: 2 }, 4],
  ['mace2',       '修道騎士の槌',       '鈍器',     'weapon', 3000,  'FPBSL',   { dmg: '1d7+2', hit: 2 }, 4],
  ['shortsword2', '銀狐の小剣',       '剣',       'weapon', 2700,  'FTSLN',   { dmg: '1d6+2', hit: 2 }, 4],
  ['katana',      '秋水の打刀',         '刀',       'weapon', 5300,  'SN',      { dmg: '2d6+1', hit: 2 }, 5],
  ['mageslayer',  '魔断ちの剣',   '剣',       'weapon', 6200,  'FSL',     { dmg: '1d10+2', hit: 3, slay: 'caster' }, 6],
  ['shadowknife', '影縫いの短刀', '短い刃物', 'weapon', 5700,  'TN',      { dmg: '1d6+3', hit: 4 }, 6],
  ['dragonspear', '竜殺しの槍',   '槍',       'weapon', 7000,  'FSL',     { dmg: '2d6+2', hit: 2, slay: 'dragon' }, 7],
  ['holymace',    '聖者の戦槌',     '鈍器',     'weapon', 8200,  'PBL',     { dmg: '2d6+3', hit: 3, slay: 'undead' }, 7],
  ['longsword3',  '王家の長剣',       '剣',       'weapon', 10000, 'FSL',     { dmg: '1d8+3', hit: 3 }, 7],
  ['wavesword',   '海鳴りの剣',     '剣',       'weapon', 20000, 'FSL',     { rare: 1, dmg: '2d6+3', hit: 3 }, 6],
  ['dawnsword',   '黎明の剣',     '剣',       'weapon', 30000, 'FSL',     { rare: 1, dmg: '2d8+3', hit: 4 }, 8],
  ['rainkatana',  '時雨丸',       '刀',       'weapon', 30000, 'SN',      { rare: 1, dmg: '2d8+2', hit: 4, crit: 0.05 }, 8],
  ['requiemmace', '鎮魂の戦槌',     '鈍器',     'weapon', 30000, 'PBL',     { rare: 1, dmg: '2d8+3', hit: 3, slay: 'undead' }, 8],
  ['mistknife',   '霧隠れの短刀', '短い刃物', 'weapon', 18000, 'TN',      { rare: 1, dmg: '1d8+3', hit: 4 }, 6],
  ['starsword',   '星銀の剣',     '剣',       'weapon', 60000, 'FSL',     { rare: 2, dmg: '2d10+5', hit: 6, extraAtk: 1 }, 9],
  ['rasetsu',     '羅刹の爪',     '鉤爪',     'weapon', 70000, 'N',       { rare: 2, dmg: '2d10+4', hit: 6 }, 9],   // 忍者専用。これを持つ忍者は、レベルが上がっても素手にならない
  ['greatkatana', '鬼哭丸', '刀',       'weapon', 80000, 'S',       { rare: 2, dmg: '3d10+3', hit: 7, crit: 0.15 }, 9],
  // 盗賊がこれを装備すると、能力値も性格も問わず、経験値も能力値もそのまま忍者になり（レベルは経験値に合わせて下がる）、苦無は砕ける（game.js の promote）。武器としては使わない
  ['thiefkunai',   '盗賊の苦無', '短い刃物', 'weapon', 50000, 'T',       { rare: 2, dmg: '1d6+3', hit: 4, promote: 'ninja' }, 9],
  // 鎧
  ['robe',        '長衣',         '衣',   'armor', 15,    ALL,       { ac: 1 }, 0],
  ['leather',     '革鎧',         '鎧',   'armor', 50,    'FPTBSLN', { ac: 2 }, 0],
  ['chain',       '鎖帷子',       '鎧',   'armor', 90,    'FPBSLN',   { ac: 3 }, 0],
  ['breast',      '胸甲',         '鎧',   'armor', 200,   'FPSLN',    { ac: 4 }, 0],
  ['plate',       '板金鎧',       '鎧',   'armor', 750,   'FSL',     { ac: 5 }, 0],
  ['robe1',       '絹織の長衣',       '衣',   'armor', 400,   ALL,       { ac: 2 }, 2],
  ['leather1',    '鋲打ちの革鎧',       '鎧',   'armor', 1000,  'FPTBSLN', { ac: 3 }, 2],
  ['chain1',      '鋼の鎖帷子',     '鎧',   'armor', 1200,  'FPBSLN',   { ac: 4 }, 2],
  ['cursedarmor', '棺守りの鎧',       '鎧',   'armor', 50,    'FPSL',    { ac: -2, cursed: true }, 3],
  ['leather2',    '黒鹿の革鎧',       '鎧',   'armor', 2700,  'FPTBSLN', { ac: 4 }, 4],
  ['plate1',      '鋼の甲冑',     '鎧',   'armor', 4300,  'FSL',     { ac: 6 }, 4],
  ['chain2',      '白鋼の鎖帷子',     '鎧',   'armor', 3200,  'FPBSLN',   { ac: 5 }, 5],
  ['plate2',      '古強者の鎧',     '鎧',   'armor', 8200,  'FSL',     { ac: 7 }, 6],
  ['obsidianmail','黒曜の鎧',     '鎧',   'armor', 30000, 'FSL',     { rare: 1, ac: 8 }, 8],
  ['silkchain',   '銀糸の鎖帷子', '鎧',   'armor', 16000, 'FPBSLN',   { rare: 1, ac: 6 }, 6],
  ['shadowgarb',  '夜鴉の装束',     '衣',   'armor', 7000,  'TN',      { ac: 6 }, 7],
  ['dragonmail',  '古竜の甲冑',     '鎧',   'armor', 70000, 'FSL',     { rare: 2, ac: 10, save: 0.1 }, 9],
  // 盾
  ['smallshield', '小盾',         '盾',   'shield', 20,    'FPTBSLN', { ac: 1 }, 0],
  ['shoulder',    '肩当て',       '盾',   'shield', 1500,  'FTSLN', { ac: 2 }, 3],
  ['largeshield', '大盾',         '盾',   'shield', 40,    'FPSL',  { ac: 2 }, 0],
  ['shield1',     '鋼の大盾',       '盾',   'shield', 1500,  'FPSL',  { ac: 3 }, 3],
  ['shield2',     '獅子紋の盾',       '盾',   'shield', 5300,  'FPSLN',  { ac: 4 }, 6],
  ['bastionshield','不落の盾',     '盾',   'shield', 30000, 'FPL',   { rare: 1, ac: 5 }, 8],
  ['wardshield',  '聖堂騎士の盾',     '盾',   'shield', 40000, 'FPL',   { rare: 2, ac: 6, save: 0.1 }, 9],
  // 兜
  ['helm',        '兜',         '兜',   'helm', 100,   'FPSLN', { ac: 1 }, 0],
  ['helm1',       '鋼の兜',       '兜',   'helm', 2700,  'FPSLN', { ac: 2 }, 4],
  ['helm2',       '獅子面の兜',       '兜',   'helm', 8200,  'FPSL', { ac: 3 }, 8],
  // 籠手
  ['leatherglove', '革の手甲',    '籠手', 'gloves', 300,   'FPTBSLN', { ac: 1 }, 0],
  ['gauntlet',    '鉄の籠手',     '籠手', 'gloves', 2000,  'FPSL',  { ac: 1 }, 3],
  ['silverglove', '月銀の籠手',     '籠手', 'gloves', 10000, 'FPSLN', { ac: 3 }, 7],
  // 装身具
  ['ringguard',   '翡翠の指輪',   '指輪', 'acc', 2700,  ALL, { ac: 1 }, 3],
  ['ringheal',    '若葉の指輪',   '指輪', 'acc', 10000, ALL, { regen: 1 }, 6],
  ['moonring',    '月光の指輪', '指輪', 'acc', 20000, ALL, { rare: 1, ac: 2, save: 0.1 }, 6],
  ['amulet',      '聖遺物の首飾り', '首飾り', 'acc', 11700, ALL, { ac: 1, save: 0.15, scarce: true }, 8],
  // 消耗品：薬の効き目は、呪文（spell）と同じ。呪文を直せば、薬も変わる
  ['potion',      '傷薬',         '薬',   'item', 100,  ALL, { spell: 'iyashi' }, 0],
  ['highpotion',  '高級傷薬',     '薬',   'item', 500,  ALL, { spell: 'naoshi' }, 0],
  ['antidote',    '毒消し薬',     '薬',   'item', 200,  ALL, { spell: 'gedoku' }, 0],
  ['unparalyze',  '麻痺消し薬',   '薬',   'item', 400,  ALL, { spell: 'hogushi' }, 0],
  ['elixir',      '黄金の霊薬',   '薬',   'item', 2000, ALL, { spell: 'kaifuku', deep: true }, 4],
];

export const SLOTS = ['weapon', 'armor', 'shield', 'helm', 'gloves', 'acc'];
export const SLOT_NAMES = { weapon: '武器', armor: '鎧', shield: '盾', helm: '兜', gloves: '籠手', acc: '装身具', item: '道具' };

export const ITEMS = {};
for (const [id, name, unknown, type, price, classes, props, floor] of RAW) {
  const it = { id, name, unknown: '?' + unknown, type, price, classes, floor, ...props };
  if (props.dmg) it.dmg = parseDice(props.dmg);
  if (props.spell) it.use = SPELL_BY_ID[props.spell];   // 薬の効き目
  it.hit = props.hit || 0;
  it.ac = props.ac || 0;
  ITEMS[id] = it;
}
export const SHOP_BASE = RAW.filter(r => r[7] === 0).map(r => r[0]);

// レアな品（rare）：出現しにくく、画面では名前に色を付ける
//   rare: 2 … 最上位（金色）。地下9階からの最強の品
//   rare: 1 … 普通レア（水色）。その階の品より一段強い品で、制覇までに各1.5個ほど（地下6階からの4品と地下8階からの5品）
// 名前はメンテ画面で上書きされることがあるので、その都度いまの名前を返す
export const rareNames = (tier) => Object.values(ITEMS).filter(it => tier ? it.rare === tier : it.rare).map(it => it.name);
export const RARE_WEIGHT = { 1: 0.07, 2: 0.025 };   // 宝箱から出るときの重みの倍率。最上位は、その階でほかの品より重くなり、出る階に長くいるので、普通レアより小さくする（制覇までに、6種類のうち半分ほどが出る目安）

export function itemName(entry) {
  const it = ITEMS[entry.id];
  return entry.identified ? it.name : it.unknown;
}
export const BAG_MAX = 30;   // 持ち物の上限
export const BAG_READY = 24; // 迷宮に入る前に、持ち物をこの数以下に整理する（上限より6個少なく）
// 商店の鑑定料：品の値段の1/4（売値は1/2。司教がいなくても、いらない品を鑑定して売れば1/4が手元に残る）
export const identifyFee = (it) => Math.ceil(it.price / 4);
