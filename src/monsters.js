// モンスター定義（オリジナル）
// [id, 名前, Lv, HP, AC, 攻撃, 出現数, 出現階, 種別, 特殊能力]
// 攻撃：1ターンの打撃を「,」で区切る。書いた式がそのままダメージになる（共通の加算はない）。
//   固定値は、剣士なら多めで安定、大型の魔物なら少なめで大振り、のように魔物ごとに決める
// 特殊能力: poison paralyze stone sleep drainN crit breath regen mageN priestN resistN noSleep flee call undead boss castN（呪文を唱える確率％。指定がなければ45）
//   drainN（レベル吸収。何レベルも一度に失うのは理不尽なので、主も含めてどの魔物も1にそろえる）
//   breathRateN（息を吐く確率％。指定がなければ30）
//   breathShareN（迷宮の主だけ：息の威力を、残りHPのN%にする。指定がなければ25）
//   breathStoneN（息を浴びた冒険者を1人ずつN%で石化させる。さらに抵抗できる）
//   +呪文のid（data.js で foe が named の呪文を、その魔物も唱える。いちばん上のレベルの候補に加わる）
//   -呪文のid（foe が common の呪文を、その魔物だけ唱えない）
//   physHalf（武器のダメージ半減：硬い体・不定形・霊体）spellHalf（攻撃呪文のダメージ半減：竜の鱗）
//   noStone（石化の呪文が効かない：石や金属の体・石像・自分が石化させる魔物）
//   swift（素早い：行動順の値に+3。combat.js の SWIFT_INIT）
//   slow（鈍い：行動順の値に-3。combat.js の SLOW_INIT）
//   poisonRateN・paralyzeRateN・stoneRateN・drainRateN（その魔物だけ特殊攻撃の発生率をN%にする。書かなければ SPECIAL_RATE）
import { parseDice, diceAvg, Rng } from './rng.js';

const RAW = [
  ['rat',        '大ネズミ',       1, '1d4',  8, '1d3',           '2d3', '1-1', 'beast', ''],
  ['bat',        'ケイブバット',   1, '1d3',  7, '1d2',           '2d4', '1-1', 'beast', 'flee swift'],
  ['slime',      'ブルースライム',       1, '2d4',  9, '1d4',           '1d4', '1-2', 'slime', 'noSleep physHalf slow'],
  ['kobold',     'コボルト',     1, '1d6',  8, '1d4',           '1d5', '1-3', 'humanoid', 'flee'],
  ['footpad',    '追い剥ぎ',       1, '1d6',  9, '1d5',           '1d3', '1-2', 'human', 'flee'],
  ['apprentice', '見習いメイジ',   1, '1d4', 10, '1d3',           '1d3', '1-3', 'caster', 'mage1 cast60'],
  ['bonedog',    'スカルハウンド',           2, '2d4',  7, '1d4',           '1d3', '1-3', 'undead', 'undead noSleep'],
  ['goblin',     'ゴブリン',     2, '2d6',  6, '1d8',           '2d3', '2-4', 'humanoid', 'flee'],
  ['wilddog',    '飢えた野犬',     2, '2d6',  7, '1d5',           '2d3', '2-3', 'beast', 'swift flee'],
  ['viper',      'ヴァイパー',           2, '2d5',  6, '1d3',           '1d3', '2-4', 'beast', 'poison'],
  ['zombie',     'ゾンビ',       2, '2d8',  9, '1d10',          '1d4', '2-4', 'undead', 'undead noSleep slow paralyze'],
  ['acolyte',    '背教の修道士',   2, '2d6',  8, '1d4',           '1d3', '2-4', 'caster', 'priest1 cast60'],
  ['skeleton',   'スケルトン',         3, '3d6',  5, '1d7+2',         '2d3', '2-5', 'undead', 'undead noSleep'],
  ['bandit',     'バンディット',       3, '3d8',  5, '2d6+1',         '1d4', '3-5', 'human', 'flee'],
  ['spider',     'パラライズスパイダー',       3, '3d6',  6, '1d4+1',         '1d3', '3-5', 'insect', 'paralyze'],
  ['sorcerer',   '呪術師',         3, '3d4',  9, '1d4',           '1d4', '3-5', 'caster', 'mage2 cast70'],
  ['beetle',     'アイアンビートル',         3, '3d8',  3, '1d6+1',         '1d3', '3-5', 'insect', 'physHalf slow'],
  ['orc',        'オーク',     4, '4d8',  5, '2d8+2',         '2d3', '4-6', 'humanoid', ''],
  ['ghoul',      'グール',       4, '4d6',  6, '1d3+2,1d6+2', '1d4', '4-6', 'undead', 'undead paralyze noSleep'],
  ['wisp',       'ウィルオウィスプ',           4, '3d6',  2, '1d6+1',         '1d4', '4-6', 'spirit', 'resist20 noSleep mage1 physHalf swift'],
  ['magician',   'アデプトメイジ',         5, '4d6',  8, '1d4',           '1d4', '4-6', 'caster', 'mage3 cast70'],
  ['werewolf',   'ワーウルフ',           5, '5d8',  5, '1d8+1,1d8+1,1d10+1', '1d3', '4-6', 'beast', 'swift paralyze'],
  ['bladehare',  '首狩りウサギ',       5, '3d8',  3, '1d4+5',         '2d3', '4-6', 'beast', 'crit swift'],
  ['basilisk',   'バジリスク',     7, '7d8',  3, '1d8+4,1d6+4',   '1d2', '6-8', 'beast', 'stone noStone breath breathStone25'],
  ['troll',      'トロール',     6, '6d8',  4, '1d8+3,1d8+3,3d8', '1d3', '5-7', 'giant', 'regen slow'],
  ['darkpriest', '黒衣の司祭',     6, '5d8',  5, '1d6',           '1d4', '5-7', 'caster', 'priest5 cast70'],
  ['minotaur',   'ミノタウロス',         7, '11d8',  4, '3d10,1d20+3',   '1d2', '5-7', 'giant', ''],
  ['wraith',     'レイス',       7, '7d8',  2, '1d10+8',        '1d3', '6-8', 'undead', 'undead drain1 noSleep resist20'],
  ['firespirit', '炎の精霊',         7, '6d8',  3, '2d6+5',         '1d2', '6-8', 'spirit', 'breath breathRate40 noSleep resist30'],
  ['chimera',    'キメラ',         8, '8d8',  3, '1d8+3,1d8+3,2d6+3', '1d2', '6-8', 'beast', 'breath'],
  ['archmage',   'アーチメイジ',       8, '6d8',  4, '1d6',           '1d3', '6-8', 'caster', 'mage5 resist20 cast65'],
  ['golem',      'ストーンゴーレム',       8, '10d8', 1, '4d10+1',        '1d1', '6-8', 'golem', 'noSleep resist50 physHalf noStone slow'],
  ['youngdragon','レッサードラゴン',         9, '9d8',  0, '1d10+5,1d10+5,2d8+5', '1d2', '7-9', 'dragon', 'breath breathRate45 spellHalf resist10'],
  ['vampire',    'ヴァンパイア',        10, '10d8', 0, '1d10+8',        '1d2', '7-9', 'undead', 'undead drain1 regen mage3 noSleep resist30 swift paralyze'],
  ['gargoyle',   'ガーゴイル',         8, '8d8',  0, '1d6+4,1d6+4,1d8+4', '1d4', '7-9', 'demon', 'noSleep physHalf stone noStone resist40'],
  ['frostgiant', 'フロストジャイアント',      11, '16d8', 2, '4d12,4d12',     '1d2', '8-10', 'giant', 'breath slow resist30'],
  ['lesserdemon','レッサーデーモン',      11, '11d8',-1, '2d6+8,2d6+8',   '1d3', '8-10', 'demon', 'mage5 resist40 call cast50'],
  ['necromancer','ネクロマンサー',      12, '9d8',  2, '1d8',           '1d2', '8-10', 'caster', 'mage6 priest6 resist30 cast75'],
  ['poisondragon','ヴェノムドラゴン',         12, '12d8',-1, '2d8+7,2d8+7,3d6+7', '1d2', '8-10', 'dragon', 'breath breathRate45 poison spellHalf resist35'],
  ['elderdragon','エルダードラゴン',        15, '15d10',-3, '3d8+8,3d8+8,4d6+8', '1d2', '10-10', 'dragon', 'breath breathRate50 resist45 spellHalf'],
  ['lich',       'リッチ',      15, '12d10',-2, '1d10+5',       '1d1', '10-10', 'undead', 'undead drain1 paralyze mage7 resist50 noSleep cast65'],
  ['greaterdemon','グレーターデーモン',     16, '14d10',-4, '3d6+8,3d6+8',  '1d2', '10-10', 'demon', 'mage6 resist80 call noSleep cast55 paralyze'],
  ['shadowmaster','忍びの頭領', 14, '12d8',-4, '2d8+8,2d8+8',   '1d3', '9-10', 'human', 'crit resist50 swift'],
  // ---- 追加の45種（ゲームごとに各階の約6割が選ばれる） ----
  ['mosshopper', '苔ガエル',       1, '1d5',  8, '1d3',           '2d3', '1-1', 'beast', ''],
  ['cavecrab',   'ケイブクラブ',       1, '1d6',  6, '1d4',           '1d4', '1-2', 'beast', 'physHalf slow'],
  ['greenooze',  'グリーンスライム',       1, '2d4',  9, '1d3',           '1d3', '1-3', 'slime', 'poison noSleep physHalf slow'],
  ['genin',      '下忍',           4, '4d8',  4, '1d6+2,1d4+2',   '2d2', '3-5', 'human', 'crit swift'],
  ['chunin',     '中忍',           8, '7d8',  1, '1d8+6,1d6+6',   '1d3', '6-8', 'human', 'crit poison resist10 swift flee'],
  ['jonin',      '上忍',          13, '10d8', -2, '2d6+8,1d8+8',   '1d3', '9-10', 'human', 'crit noSleep resist30 swift flee'],
  ['imp',        'インプ',         1, '1d4',  7, '1d2',           '2d4', '1-3', 'demon', 'flee'],
  ['streetseer', '放浪の祈祷師',     1, '1d5', 10, '1d3',           '1d2', '1-3', 'caster', 'priest1 cast60'],
  ['deserter',   '逃亡兵',         2, '2d6',  7, '1d6',           '1d4', '1-3', 'human', 'flee'],
  ['ratman',     'ラットマン',     2, '2d5',  7, '1d4',           '2d3', '2-3', 'humanoid', 'flee'],
  ['thornlizard','スパイクリザード',         2, '2d6',  6, '1d4',           '1d3', '2-4', 'beast', 'poison'],
  ['wanderbone', 'さまよう骸骨',     2, '2d5',  8, '1d5',           '1d4', '2-4', 'undead', 'undead noSleep'],
  ['mudman',     'マッドマン',         2, '3d6',  8, '1d6',           '1d3', '2-4', 'golem', 'noSleep noStone slow'],
  ['hedgewitch', '森の魔女',       3, '2d6',  9, '1d4',           '1d2', '2-4', 'caster', 'mage1 priest1 cast60'],
  ['lizardman',  'リザードマン',   3, '3d8',  5, '1d12+2',        '1d4', '2-5', 'humanoid', ''],
  ['crow',       'キャリオンクロウ',         3, '2d8',  5, '1d4+1,1d4+1',   '2d3', '2-5', 'beast', 'flee swift'],
  ['jar',        '人喰い壺',       4, '3d8',  4, '1d6+5',         '1d2', '3-5', 'golem', 'noSleep paralyze noStone slow'],
  ['bogshade', '沼の亡霊', 4, '3d8', 4, '1d6+1', '1d3', '3-5', 'spirit', 'noSleep resist10 mage1 physHalf'],
  ['ironhound', 'アイアンハウンド', 4, '3d6', 3, '1d6+5', '1d4', '4-6', 'golem', 'noSleep breath physHalf noStone'],
  ['cultist', '邪教の信徒', 4, '3d8', 7, '1d6', '1d4', '4-6', 'caster', 'priest4 cast70'],
  ['banditchief', 'バンディットロード', 5, '5d8', 4, '1d8+3,1d8+3', '1d2', '4-6', 'human', 'flee'],
  ['harpy',      'ハーピー',       5, '5d6',  4, '1d6+3',         '1d2', '4-6', 'humanoid', 'paralyze poison swift flee'],
  ['mummy', 'マミー', 5, '6d8', 5, '1d8+5', '1d3', '4-6', 'undead', 'undead noSleep poison slow'],
  ['dustdevil',  'ダストデビル',       5, '4d8',  2, '1d6+3',         '1d3', '5-6', 'spirit', 'breath breathRate40 noSleep swift'],
  ['ogre', 'オーガ', 6, '6d8', 5, '3d10,2d10+1', '1d3', '5-6', 'giant', 'slow'],
  ['ghostwolf', 'ゴーストウルフ', 6, '6d8', 3, '1d8+2,1d8+2', '2d3', '5-7', 'spirit', 'noSleep resist10 physHalf swift'],
  ['mercenary', 'ソードマン', 6, '6d8', 2, '2d6+4,2d6+4', '1d4', '5-7', 'human', 'flee'],
  ['witchdoctor','呪医',           6, '5d8',  6, '1d6',           '1d3', '5-7', 'caster', 'priest4 mage2 cast70'],
  ['gorgon',     'メデューサ',     7, '6d8',  4, '1d6',           '1d2', '6-8', 'caster', 'stone mage3 +ishikure -hibana -tsurara -nirami -kagemi -katame noStone resist20 cast70'],
  ['manticore',  'マンティコア',         7, '9d8',  3, '1d8+3,1d8+3,1d6+3', '1d3', '6-8', 'beast', 'poison'],
  ['cockatrice', 'コカトリス',     5, '3d8',  4, '1d4+5',         '2d2', '5-7', 'beast', 'stone noStone breath breathStone25'],
  ['icesprite',  '氷の精霊',         7, '7d8',  2, '1d8+5',         '1d3', '6-8', 'spirit', 'breath breathRate40 noSleep resist30'],
  ['bonegiant',  'スカルジャイアント',       8, '18d8',  3, '5d10+4',        '1d2', '6-8', 'undead', 'undead noSleep slow'],
  ['hydra',      'ヒドラ',     9, '20d8', 3, '2d8+1,2d8+1,2d8+1,2d8+1', '1d2','7-8', 'dragon', 'regen'],
  ['blackknight', '黒騎士', 8, '8d8', 0, '2d8+9,2d6+7', '1d3', '7-8', 'human', 'physHalf resist10'],
  ['wyvern',     'ワイバーン',          10, '15d8', 1, '3d6+8,2d8+8',   '1d2', '7-9', 'dragon', 'poison spellHalf swift flee'],
  ['banshee',    'バンシー',    10, '8d8',  0, '1d8+3',         '1d2', '7-9', 'undead', 'undead drain1 noSleep resist40 mage4 cast50'],
  ['nightmare', 'ナイトメア', 10, '9d8', 0, '2d6+8,2d6+8', '1d2', '8-10', 'demon', 'breath noSleep mage4 resist30 swift'],
  ['warlock', 'ウォーロック', 11, '8d8', 2, '1d8', '1d2', '8-10', 'caster', 'mage6 resist40 cast75'],
  ['highpriest', '邪教の大神官', 12, '9d8', 1, '1d8', '1d2', '8-10', 'caster', 'priest7 resist30 call cast75'],
  ['chaosbeast', 'カオスビースト', 12, '12d8', -1, '2d8+5,2d8+5,1d10+5', '1d2', '8-10', 'beast', 'paralyze noStone regen breath breathStone25'],
  ['nightmaiden', 'サキュバス', 11, '9d8', -1, '1d8+8,1d8+8', '1d2', '8-10', 'demon', 'drain1 priest4 mage5 resist40 cast60 flee'],
  ['titan', 'タイタン', 14, '26d8', 0, '6d10+8,6d10+8', '1d1', '9-10', 'giant', 'resist30 physHalf slow'],
  ['colossus', 'アイアンコロッサス', 13, '16d8', -2, '5d12', '1d1', '9-10', 'golem', 'noSleep resist50 breath physHalf noStone slow'],
  ['deathknight', 'デスナイト', 13, '12d8', -3, '3d8+7,3d8+7', '1d2', '9-10', 'undead', 'undead drain1 noSleep mage5 resist30'],
  ['firedrake', 'ファイアドラゴン', 14, '15d8', -2, '2d8+8,2d8+8,3d6+8', '1d2', '9-10', 'dragon', 'breath breathRate45 resist45 spellHalf'],
  ['phantom',    'ファントム',    12, '10d8',-3, '2d8+5,2d8+5',   '1d3', '9-10', 'spirit', 'crit noSleep resist40 physHalf'],
  // 迷宮の主（ゲームごとに1体。src/combat.js の BOSSES）
  ['abysslord',  '魔神ザルガドーラ', 20, '45d10+80', -6, '4d8,4d8', '1d1', '0-0', 'demon', 'mage7 priest5 resist60 noSleep boss breath'],
  ['ancientdragon', '古の龍オルン', 20, '65d10+120', -9, '8d10+8,8d10+8,7d10+8', '1d1', '0-0', 'dragon', 'breath breathShare30 regen spellHalf resist40 noSleep boss'],
  ['undeadking', '不死王ネフェス', 20, '65d10+120', -8, '4d8,4d8', '1d1', '0-0', 'undead', 'undead drain1 priest7 mage7 resist70 physHalf noSleep boss cast75'],
];

// 戦闘の長さ：迷宮の主のほかの魔物は、上の表より硬くする（狙いは、地下4階以下の戦闘が平均4ターンほど）。
// HPのサイコロの数は、Lv1で LONG_HP[0] 倍、Lvとともに増やして、LONG_LV 以上で LONG_HP[1] 倍（四捨五入）。
// ACは、Lvと同じだけ下げる（LONG_LV まで）。打撃が外れるようになり、ACを上げる弱体化の呪文に意味が出る。
// 息の威力（残りHPの半分）は、増やしたHPのぶんを割り引いて、表のHPのときと同じにする。経験値も、表のHPとACから計算する
const LONG_HP = [1.4, 1.7], LONG_LV = 8;
function toughen(m) {
  if (m.flags.boss) return;
  const base = diceAvg(m.hp), k = Math.min(1, (m.lv - 1) / (LONG_LV - 1));
  m.hp = [Math.round(m.hp[0] * (LONG_HP[0] + (LONG_HP[1] - LONG_HP[0]) * k)), m.hp[1], m.hp[2]];
  m.ac -= Math.min(LONG_LV, m.lv);
  m.breathShare *= base / diceAvg(m.hp);
}

// 特殊攻撃の基本の発生率（打撃が当たったとき）。石化は使う魔物が少ないので、高めにして出番を確保する。このあと冒険者の抵抗の判定がある
export const SPECIAL_RATE = { poison: 0.7, paralyze: 0.6, stone: 0.75, drain: 0.4 };
export const specialRate = (m, k) => (m.flags[k + 'Rate'] != null ? m.flags[k + 'Rate'] / 100 : SPECIAL_RATE[k]);

// 魔物の打撃の命中：必要な出目 = 19 − Lv × MON_HIT_LV − 相手のAC（d20、1は必ず外れ、20は必ず当たる）
export const MON_HIT_LV = 1.4;

// 1行動で息を吐く確率と、（息を吐かなかったときに）呪文を唱える確率
export const breathRate = (m) => (!m.flags.breath ? 0 : m.flags.breathRate != null ? m.flags.breathRate / 100 : 0.3);
export const castRate = (m) => (!(m.flags.mage || m.flags.priest) ? 0 : m.flags.cast != null ? m.flags.cast / 100 : m.flags.boss ? 0.55 : 0.45);

// 魔物の強さ（経験値の元）。自動プレイで測った「1体あたりの実害」に合うよう重みを決めた。
//   √(① 倒しにくさ × (② 戦闘中の被害 ＋ ③ 後に残る損失))
const SPELL_PT = { mage: 3, priest: 1, pow: 2 };              // 呪文の点数：係数 × 使えるレベル^2
const LOSS = { death: 1.5, stone: 0.4, drain: 0.3, paralyze: 0.4, poison: 0.1 };   // 損失の重さ（死亡＝1）
const PARTY_PHYS = 0.7;   // パーティの与えるダメージのうち打撃の割合（残りは呪文）
const PARTY_SAVE = 0.35;  // 冒険者の抵抗の目安
const BREATH_K = 3.75;    // 息1回の被害 ＝ HP × この値（5人に当たる分を含む）
// 強さ → 経験値：係数 × 強さ^指数。地下6階の中くらいの魔物（強さ約24）で旧来の式（16.6 × 強さ^1.388）と同じ値になるよう係数を合わせ、
// 指数を下げて、序盤はやや多め・終盤（強い魔物）は控えめにした
const EXP_K = 30.147, EXP_E = 1.2;
export function monsterPower(m) {
  const F = m.flags, hp = diceAvg(m.hp);
  // ① 倒しにくさ：HP ÷ パーティの攻撃1点が実際に効く割合
  const H = 2 + Math.floor(m.lv / 3);
  const p = Math.min(0.95, Math.max(0.1, (21 - (15 - H - m.ac)) / 20));
  const spellMul = (1 - (F.resist || 0)) * (F.spellHalf ? 0.55 : 1);
  const dealt = PARTY_PHYS * p * (F.physHalf ? 0.55 : 1) + (1 - PARTY_PHYS) * spellMul;
  let tough = (hp + (F.regen ? Math.floor(m.lv / 2) * 2 : 0)) / dealt;
  if (F.noSleep) tough *= 1.05;
  if (F.call) tough *= 1.3;
  // ② 戦闘中の被害（1行動あたり）：打撃・呪文・ブレス
  const need = 19 - m.lv * MON_HIT_LV - (3 - m.lv);   // 出会う頃のパーティのAC ≒ 3 − Lv
  const hit = Math.min(0.95, Math.max(0.05, (21 - need) / 20));
  const melee = m.atk.reduce((s, a) => s + diceAvg(a), 0) * hit * 2.4;
  const spell = (SPELL_PT.mage * Math.pow(F.mage || 0, SPELL_PT.pow) + SPELL_PT.priest * Math.pow(F.priest || 0, SPELL_PT.pow)) * castRate(m) / 0.45;
  const pb = breathRate(m), ps = castRate(m);
  const dmg = pb * hp * BREATH_K * (1 - PARTY_SAVE / 2) + (1 - pb) * ((1 - ps) * melee + spell);   // 呪文を唱えた手番は殴らない
  // ③ 後に残る損失（1行動あたり、死亡換算の人数 × 冒険者1人のHP）
  const pm = (1 - pb) * (1 - ps) * (1 - Math.pow(0.4, m.atk.length)) * (1 - PARTY_SAVE);
  let loss = 0;
  if (F.crit) loss += pm * ((m.lv * 2 + 1) / 100) * LOSS.death;
  if (F.stone) loss += pm * LOSS.stone * specialRate(m, 'stone');
  if (F.drain) loss += pm * LOSS.drain * F.drain * specialRate(m, 'drain');
  if (F.paralyze) loss += pm * LOSS.paralyze * specialRate(m, 'paralyze');
  if (F.poison) loss += pm * LOSS.poison * specialRate(m, 'poison');
  return Math.sqrt(tough * Math.max(1, dmg + loss * (10 * m.lv + 10)));
}

export const MONSTERS = {};
for (const [id, name, lv, hp, ac, atk, grp, fl, type, flags] of RAW) {
  const [f1, f2] = fl.split('-').map(Number);
  const m = {
    id, name, lv, ac, type,
    hp: parseDice(hp),
    atk: atk.split(',').map(parseDice),
    group: parseDice(grp),
    floors: [f1, f2],
    flags: {},
    breathShare: 1 / 2,   // 息の威力：残りHPに対する割合（下で、迷宮の主は1/4に）
    addSpells: [], banSpells: [],
  };
  for (const tok of flags.split(/\s+/).filter(Boolean)) {
    if (tok[0] === '+' || tok[0] === '-') { (tok[0] === '+' ? m.addSpells : m.banSpells).push(tok.slice(1)); continue; }
    const mm = /^([a-zA-Z]+)(\d+)?$/.exec(tok);
    m.flags[mm[1]] = mm[2] ? parseInt(mm[2], 10) : true;
  }
  if (m.flags.resist) m.flags.resist /= 100;
  // 経験値は強さ（monsterPower）から算出。ラスボスだけは従来どおりLvから
  if (m.flags.boss) {
    let bonus = 1;
    for (const k of ['poison', 'paralyze', 'stone', 'drain', 'crit', 'breath', 'regen', 'mage', 'priest', 'call', 'physHalf', 'spellHalf']) if (m.flags[k]) bonus += 0.25;
    m.exp = Math.round((Math.pow(lv, 2.1) * 30 + 10) * bonus);
  } else m.exp = Math.max(5, Math.round(EXP_K * Math.pow(monsterPower(m), EXP_E) / 5) * 5);
  m.gold = lv * 10 + 10;
  if (m.flags.boss) m.breathShare = m.flags.breathShare ? m.flags.breathShare / 100 : 1 / 4;
  toughen(m);
  MONSTERS[id] = m;
}

// その階に出られる魔物すべて
export function allMonstersForFloor(floor) {
  return Object.values(MONSTERS).filter(m => m.floors[0] <= floor && floor <= m.floors[1]);
}

// ゲームごとの顔ぶれ：各階で出られる魔物のうち約6割を、ゲームのシードで選ぶ。
// 偏らないよう、呪文を使う魔物（と6階以降は息を吐く魔物）を最低1種入れ、種別がなるべくばらけるように選ぶ。
export const MONSTER_SHARE = 0.6;
const rosterCache = new Map();
export function monstersForFloor(floor, seed) {
  const all = allMonstersForFloor(floor);
  if (seed == null) return all;
  const key = seed + ':' + floor;
  if (rosterCache.has(key)) return rosterCache.get(key);
  const rng = new Rng(((seed >>> 0) ^ Math.imul(floor + 1, 0x9E3779B1)) >>> 0);
  const cand = rng.shuffle(all.slice());
  const want = Math.max(1, Math.round(all.length * MONSTER_SHARE));
  const chosen = [];
  const take = (m) => { if (m && !chosen.includes(m) && chosen.length < want) chosen.push(m); };
  take(cand.find(m => m.flags.mage || m.flags.priest));
  if (floor >= 6) take(cand.find(m => m.flags.breath));
  // すでに選ばれた種別ほど選ばれにくくする（同じ種別ばかりにならない程度に）
  while (chosen.length < want) {
    const rest = cand.filter(m => !chosen.includes(m));
    if (!rest.length) break;
    take(rng.weighted(rest, m => 1 / (1 + chosen.filter(c => c.type === m.type).length)));
  }
  chosen.sort((a, b) => a.lv - b.lv);
  if (rosterCache.size > 200) rosterCache.clear();
  rosterCache.set(key, chosen);
  return chosen;
}

// 呪文無効率：〈破魔の祈り〉を唱えると、もとの値の4割が減る（70%なら42%。重ならない。戦闘が終わるまで続く）
export const RESIST_CUT = 0.4;
export const RESIST_CUT_MAX = 1;   // 効く回数
export const resistRate = (m, cut = 0) => (m.flags.resist || 0) * (cut ? 1 - RESIST_CUT : 1);
