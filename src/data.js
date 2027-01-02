// 種族・職業・呪文の定義（すべてオリジナルデータ）
export const STATS = ['str', 'iq', 'pie', 'vit', 'agi', 'luk'];
export const STAT_NAMES = { str: '力', iq: '知恵', pie: '信仰', vit: '生命力', agi: '素早さ', luk: '運' };
export const ALIGN_NAMES = { G: '善', N: '中立', E: '悪' };

export const RACES = {
  human:    { name: '人間',         base: { str: 9,  iq: 8,  pie: 6,  vit: 9,  agi: 8,  luk: 8 } },
  elf:      { name: 'エルフ',       base: { str: 7,  iq: 11, pie: 9,  vit: 6,  agi: 9,  luk: 7 } },
  dwarf:    { name: 'ドワーフ',     base: { str: 11, iq: 6,  pie: 9,  vit: 11, agi: 5,  luk: 7 } },
  gnome:    { name: 'ノーム',       base: { str: 7,  iq: 8,  pie: 11, vit: 8,  agi: 9,  luk: 7 } },
  halfling: { name: 'ハーフリング', base: { str: 6,  iq: 7,  pie: 7,  vit: 7,  agi: 11, luk: 13 } },
};

// key: 装備可否判定に使う1文字
// hit: 命中ボーナス = hitBase + floor(Lv / hitDiv)
// atkDiv: 攻撃回数 = 1 + floor(Lv / atkDiv)（0なら常に1回）
// spells: { school: [習得開始Lv, 呪文レベルが解禁される間隔, 回数が1増える間隔] }
export const CLASSES = {
  fighter: { name: '戦士',   ab: '戦', key: 'F', req: { str: 11 }, align: 'GNE', hd: 10, hitBase: 2, hitDiv: 3, atkDiv: 5, maxAtk: 10, exp: 1000, spells: {}, prio: ['str', 'vit', 'agi'] },
  mage:    { name: '魔術師', ab: '魔', key: 'M', req: { iq: 11 }, align: 'GNE', hd: 4, hitBase: 0, hitDiv: 5, atkDiv: 0, maxAtk: 1, exp: 1150, spells: { mage: [1, 2, 1.5] }, prio: ['iq', 'agi', 'vit'] },
  priest:  { name: '僧侶',   ab: '僧', key: 'P', req: { pie: 11 }, align: 'GE', hd: 8, hitBase: 1, hitDiv: 4, atkDiv: 0, maxAtk: 1, exp: 1050, spells: { priest: [1, 2, 1.5] }, prio: ['pie', 'vit', 'agi'] },
  thief:   { name: '盗賊',   ab: '盗', key: 'T', req: { agi: 11 }, align: 'NE', hd: 6, hitBase: 1, hitDiv: 4, atkDiv: 0, maxAtk: 1, exp: 900, spells: {}, prio: ['agi', 'luk', 'vit'] },
  bishop:  { name: '司教',   ab: '司', key: 'B', req: { iq: 12, pie: 12 }, align: 'GE', hd: 6, hitBase: 0, hitDiv: 5, atkDiv: 0, maxAtk: 1, exp: 1450, spells: { mage: [1, 4, 3], priest: [4, 4, 3] }, prio: ['iq', 'pie', 'vit'] },
  samurai: { name: '侍',     ab: '侍', key: 'S', req: { str: 15, iq: 11, pie: 10, vit: 14, agi: 10 }, align: 'GN', hd: 12, hitBase: 2, hitDiv: 3, atkDiv: 5, maxAtk: 10, exp: 1500, spells: { mage: [4, 3, 3] }, prio: ['str', 'vit', 'agi', 'luk'] },
  lord:    { name: '君主',   ab: '君', key: 'L', req: { str: 15, iq: 12, pie: 12, vit: 15, agi: 14, luk: 15 }, align: 'G', hd: 10, hitBase: 2, hitDiv: 3, atkDiv: 5, maxAtk: 10, exp: 1550, spells: { priest: [4, 3, 3] }, prio: ['str', 'vit', 'pie'] },
  ninja:   { name: '忍者',   ab: '忍', key: 'N', req: { str: 17, iq: 17, pie: 17, vit: 17, agi: 17, luk: 17 }, align: 'E', hd: 7, hitBase: 2, hitDiv: 3, atkDiv: 4, maxAtk: 10, exp: 1700, spells: {}, prio: ['agi', 'str', 'luk'] },
};

// 呪文
// target: enemy(敵1体) group(敵1グループ) all(敵全体) ally(味方1人) party(味方全体) none
// foe: 魔物が使うか。common（使えるレベルの魔物は全員）named（monsters.js で「+id」と書いた魔物だけ）none（使わない）
// combat/camp: 戦闘中/野営中に使えるか
export const SPELLS = [
  // 魔術師系
  { id: 'hibana',   name: '火の矢',   school: 'mage', lv: 1, target: 'enemy', effect: 'damage', dice: [1, 8, 0], combat: true, foe: 'common', desc: '敵1体に火の粉を浴びせる' },
  { id: 'kagemi',   name: '魔力の衣',   school: 'mage', lv: 1, target: 'self', effect: 'ac', amount: 3, combat: true, foe: 'common', desc: '唱えた人のACを3下げる' },
  { id: 'nemuri',   name: '眠りの調べ',   school: 'mage', lv: 1, target: 'group', effect: 'sleep', combat: true, foe: 'common', desc: '敵1グループを眠らせる' },
  { id: 'hayate',   name: '疾風の剣',   school: 'mage', lv: 1, target: 'ally', effect: 'haste', amount: 1, combat: true, foe: 'none', desc: '味方1人の打撃の攻撃回数を1増やす（重ならない）' },
  { id: 'yamikumo', name: '惑わしの闇', school: 'mage', lv: 2, target: 'group', effect: 'debuff', amount: 3, combat: true, foe: 'common', desc: '敵1グループを闇で包み、ACを3上げる' },
  { id: 'tsurara',  name: '氷の刃',   school: 'mage', lv: 2, target: 'enemy', effect: 'damage', dice: [3, 6, 0], combat: true, foe: 'common', desc: '敵1体に氷の刃' },
  { id: 'katame',   name: '魔力の盾',   school: 'mage', lv: 2, target: 'ally', effect: 'ac', amount: 3, combat: true, foe: 'common', desc: '味方1人のACを3下げる' },
  { id: 'nirami',   name: '石化の睨み', school: 'mage', lv: 2, target: 'enemy', effect: 'stone', combat: true, foe: 'common', desc: '敵1体を石に変える' },
  { id: 'homura',   name: '炎の渦',   school: 'mage', lv: 3, target: 'group', effect: 'damage', dice: [4, 6, 0], combat: true, foe: 'common', desc: '敵1グループを炎で包む' },
  { id: 'hirumi',   name: '恐れの幻影',   school: 'mage', lv: 3, target: 'group', effect: 'fear', amount: 3, combat: true, foe: 'common', desc: '敵1グループを恐怖させて動きとダメージを鈍らせ、ACを3上げる' },
  { id: 'kekkai',   name: '魔導の結界', school: 'mage', lv: 3, target: 'party', effect: 'ward', combat: true, foe: 'none', desc: '魔物の呪文と息（ブレス）のダメージを減らす結界を張る（重ねがけ可）' },
  { id: 'hyouga',   name: '氷の嵐', school: 'mage', lv: 4, target: 'group', effect: 'damage', dice: [6, 6, 0], combat: true, foe: 'common', desc: '敵1グループを凍てつかせる' },
  { id: 'tsuranuki', name: '魔力の槍', school: 'mage', lv: 4, target: 'enemy', effect: 'damage', dice: [20, 3, 0], combat: true, foe: 'common', desc: '敵1体を魔力の槍で貫く' },
  { id: 'ukimi',    name: '浮遊',   school: 'mage', lv: 4, target: 'none', effect: 'floatLong', camp: true, foe: 'none', desc: '迷宮にいるあいだパーティが少し浮き、落とし穴にかからない' },
  { id: 'ishikure', name: '石化の瘴気', school: 'mage', lv: 4, target: 'group', effect: 'stone', combat: true, foe: 'named', desc: '敵1グループを石に変える' },
  { id: 'raimei',   name: '雷鳴', school: 'mage', lv: 5, target: 'group', effect: 'damage', dice: [8, 8, 0], combat: true, foe: 'common', desc: '敵1グループに雷を落とす' },
  { id: 'ugachi',   name: '魔力の奔流',   school: 'mage', lv: 5, target: 'enemy', effect: 'damage', dice: [10, 10, 0], combat: true, foe: 'common', desc: '敵1体を魔力の奔流で穿つ' },
  { id: 'shizumari', name: '静寂の帳', school: 'mage', lv: 5, target: 'all', effect: 'silence', combat: true, foe: 'common', desc: '敵全体を沈黙させる' },
  { id: 'shinigami',name: '死の囁き', school: 'mage', lv: 5, target: 'group', effect: 'death', maxLv: 8, combat: true, foe: 'common', desc: 'Lv8以下の敵1グループを即死させる' },
  { id: 'gouka',    name: '業火',   school: 'mage', lv: 6, target: 'all', effect: 'damage', dice: [6, 6, 0], combat: true, foe: 'common', desc: '敵全体を劫火で焼く' },
  { id: 'osore',    name: '恐怖の帳',   school: 'mage', lv: 6, target: 'all', effect: 'fear', amount: 3, combat: true, foe: 'common', desc: '敵全体を恐怖させて動きとダメージを鈍らせ、ACを3上げる' },
  { id: 'joubutsu', name: '鎮魂', school: 'mage', lv: 6, target: 'enemy', effect: 'damage', dice: [10, 40, 0], only: 'undead', combat: true, foe: 'none', desc: '不死の敵1体に大ダメージを与える' },
  { id: 'teni',     name: '転移の門',   school: 'mage', lv: 6, target: 'none', effect: 'return', camp: true, foe: 'none', desc: '城下町へ転移する' },
  { id: 'shinokaze', name: '死の風', school: 'mage', lv: 7, target: 'all', effect: 'deathAll', combat: true, foe: 'common', desc: '敵全体を即死させる（成功率30%、効かなかった敵は無傷）' },
  { id: 'midare',   name: '災厄の嵐',   school: 'mage', lv: 7, target: 'all', effect: 'chaos', dice: [10, 15, 0], combat: true, foe: 'common', desc: '敵全体に、大ダメージ・即死・眠り・麻痺・沈黙・恐怖・石化から、1体に2つまでをランダムに起こす' },
  { id: 'metsubou', name: '滅びの光', school: 'mage', lv: 7, target: 'all', effect: 'damage', dice: [10, 15, 0], combat: true, foe: 'common', desc: '敵全体を滅ぼす光' },
  // 僧侶系
  { id: 'iyashi',   name: '癒しの手',   school: 'priest', lv: 1, target: 'ally', effect: 'heal', dice: [1, 8, 0], combat: true, camp: true, foe: 'common', desc: '味方1人のHPを回復' },
  { id: 'tsubute',  name: '裁きの礫',   school: 'priest', lv: 1, target: 'enemy', effect: 'damage', dice: [1, 8, 0], combat: true, foe: 'common', desc: '敵1体に聖なる礫' },
  { id: 'mamori',   name: '守護の祈り',   school: 'priest', lv: 1, target: 'party', effect: 'ac', amount: 1, combat: true, foe: 'common', desc: '味方全体のACを1下げる' },
  { id: 'minuki',   name: '真実の眼',   school: 'priest', lv: 2, target: 'none', effect: 'detectTrap', camp: true, foe: 'none', desc: '宝箱の罠を見抜く' },
  { id: 'kasumi',   name: '守護の祝福',   school: 'priest', lv: 2, target: 'party', effect: 'ac', amount: 2, combat: true, foe: 'common', desc: '味方全体のACを2下げる' },
  { id: 'shizume',  name: '沈黙の戒め',   school: 'priest', lv: 2, target: 'group', effect: 'silence', combat: true, foe: 'common', desc: '敵1グループを沈黙させる' },
  { id: 'naoshi',   name: '癒しの光',   school: 'priest', lv: 3, target: 'ally', effect: 'heal', dice: [2, 8, 2], combat: true, camp: true, foe: 'common', desc: '味方1人のHPを回復' },
  { id: 'hogushi',  name: '解縛の祈り',   school: 'priest', lv: 3, target: 'ally', effect: 'cure', cures: ['paralyzed'], combat: true, camp: true, foe: 'common', desc: '麻痺を治す' },
  { id: 'harai',    name: '亡者祓い',   school: 'priest', lv: 3, target: 'group', effect: 'dispel', combat: true, foe: 'none', desc: '不死の敵1グループを祓う' },
  { id: 'ooiyashi', name: '生命の祝福', school: 'priest', lv: 4, target: 'ally', effect: 'heal', dice: [4, 8, 4], combat: true, camp: true, foe: 'common', desc: '味方1人のHPを大きく回復' },
  { id: 'seijin',   name: '裁きの刃', school: 'priest', lv: 4, target: 'group', effect: 'damage', dice: [4, 4, 0], combat: true, foe: 'common', desc: '敵1グループに聖なる刃' },
  { id: 'matoi',    name: '守護の聖域',   school: 'priest', lv: 4, target: 'none', effect: 'acLong', amount: 2, camp: true, foe: 'none', desc: '迷宮にいるあいだ、味方全体のACを2下げる' },
  { id: 'gedoku',   name: '解毒の祈り',   school: 'priest', lv: 4, target: 'ally', effect: 'cure', cures: ['poison'], combat: true, camp: true, foe: 'none', desc: '毒を治す' },
  { id: 'yomigaeri',name: '蘇生の祈り', school: 'priest', lv: 5, target: 'ally', effect: 'revive', combat: false, camp: true, foe: 'none', desc: '死者を蘇らせる（失敗すると灰になる）' },
  { id: 'yaburi',   name: '破魔の祈り',   school: 'priest', lv: 5, target: 'all', effect: 'unresist', combat: true, foe: 'none', desc: '敵全体の呪文抵抗力を40%減らす（重ならない）' },
  { id: 'shibire',  name: '束縛の戒め',   school: 'priest', lv: 5, target: 'group', effect: 'paralyze', combat: true, foe: 'common', desc: '敵1グループを麻痺させる' },
  { id: 'inochitori', name: '死の宣告', school: 'priest', lv: 5, target: 'enemy', effect: 'deathOne', combat: true, foe: 'common', desc: '敵1体の命を奪う（不死・悪魔・虫・巨像には効きにくい）' },
  { id: 'ikazuchi', name: '神鳴り', school: 'priest', lv: 5, target: 'enemy', effect: 'damage', dice: [8, 8, 0], combat: true, foe: 'common', desc: '敵1体に神の雷' },
  { id: 'kaifuku',  name: '生命の恩寵', school: 'priest', lv: 6, target: 'ally', effect: 'fullheal', combat: true, camp: true, foe: 'common', desc: '味方1人のHPを全快し、毒・麻痺・石化も治す' },
  { id: 'akumabarai', name: '悪魔祓い', school: 'priest', lv: 6, target: 'enemy', effect: 'banish', combat: true, foe: 'none', desc: '悪魔1体を消し去る' },
  { id: 'suitori',  name: '生命の収奪', school: 'priest', lv: 6, target: 'enemy', effect: 'drain', combat: true, foe: 'common', desc: '敵1体のHPを1〜8だけ残して吸い取り、自分を癒やす' },
  { id: 'kikan',    name: '帰還の祈り',   school: 'priest', lv: 6, target: 'none', effect: 'return', camp: true, foe: 'none', desc: '城下町へ帰還する' },
  { id: 'mimegumi', name: '癒しの風', school: 'priest', lv: 7, target: 'party', effect: 'heal', dice: [6, 8, 0], combat: true, camp: true, foe: 'common', desc: '味方全体のHPを回復' },
  { id: 'tenbatsu', name: '天の審判', school: 'priest', lv: 7, target: 'all', effect: 'damage', dice: [12, 6, 0], combat: true, foe: 'common', desc: '敵全体に天罰を下す' },
  { id: 'shinotsukai', name: '葬送の鐘', school: 'priest', lv: 7, target: 'group', effect: 'deathGroup', combat: true, foe: 'common', desc: '敵1グループの命を奪う（成功率は低め）' },
  { id: 'tamakaeshi', name: '復活の奇跡', school: 'priest', lv: 7, target: 'ally', effect: 'revive', full: true, ash: true, combat: false, camp: true, foe: 'none', desc: '死者・灰を完全な状態で蘇らせる' },
];
// なくした呪文 → 代わりに入れた呪文（古いセーブを読み込むときに置き換える）
export const OLD_SPELLS = { shizuka: 'nirami', utatane: 'nemuri', ibuki: 'kekkai' };
export const SPELL_BY_ID = Object.fromEntries(SPELLS.map(s => [s.id, s]));
// ログに出す呪文の呼び名：種類（魔＝魔術師呪文、僧＝僧侶呪文）とレベルを付ける（「魔Lv2〈氷の刃〉」）
export const spellLabel = (sp) => `${CLASSES[sp.school].ab}Lv${sp.lv}〈${sp.name}〉`;

export const SCHOOL_NAMES = { mage: '魔術', priest: '僧侶' };

// 宿の部屋：cost は1週間あたり、hp は1週間あたりの回復量（最大HPに対する割合）
export const INN_ROOMS = [
  { name: '大部屋',     cost: 0,   hp: 0.04 },
  { name: '簡易寝台',   cost: 10,  hp: 0.10 },
  { name: '個室',       cost: 50,  hp: 0.25 },
  { name: '上等な個室', cost: 200, hp: 0.5 },
  { name: '貴賓室',     cost: 500, hp: 1.0 },
];

// 寺院の料金（Lvあたり）
export const TEMPLE_COST = { paralyzed: 100, stoned: 200, dead: 250, ash: 500 };   // 寺院の料金（×その仲間のレベル）

export const STATUS_NAMES = { ok: '', asleep: '睡眠', paralyzed: '麻痺', stoned: '石化', dead: '死亡', ash: '灰', lost: '消失' };

// 名前の部品（すべてオリジナル）。基本の音・小さい字を含む音・語尾
export const NAME_SYLLABLES = [
  'ア', 'イ', 'ウ', 'エ', 'オ', 'カ', 'キ', 'ク', 'ケ', 'コ', 'サ', 'シ', 'ス', 'セ', 'ソ', 'タ', 'チ', 'ト', 'テ', 'ナ', 'ニ', 'ネ', 'ノ',
  'ハ', 'ヒ', 'フ', 'ヘ', 'ホ', 'マ', 'ミ', 'ム', 'メ', 'モ', 'ヤ', 'ユ', 'ヨ', 'ラ', 'リ', 'ル', 'レ', 'ロ', 'ワ',
  'ガ', 'ギ', 'グ', 'ゲ', 'ゴ', 'ザ', 'ジ', 'ズ', 'ゼ', 'ゾ', 'ダ', 'デ', 'ド', 'バ', 'ビ', 'ブ', 'ベ', 'ボ', 'パ', 'ピ', 'ペ', 'ポ',
];
export const NAME_SYLLABLES_SMALL = [
  'ファ', 'フィ', 'フェ', 'フォ', 'ティ', 'ディ', 'デュ', 'テュ', 'ヴァ', 'ヴィ', 'ヴェ', 'ヴォ', 'ウィ', 'ウェ', 'ウォ',
  'シェ', 'ジェ', 'チェ', 'ツァ', 'キャ', 'キュ', 'キョ', 'シャ', 'シュ', 'ショ', 'ジャ', 'ジュ', 'ジョ', 'リャ', 'リュ', 'リョ',
  'ミャ', 'ミュ', 'ニャ', 'ギュ', 'ビョ', 'クァ', 'グィ', 'トゥ', 'ドゥ',
];
// 語尾（付けるのは約45%。特定の字に偏らないよう、種類を多くして同じ重みで選ぶ）
export const NAME_ENDINGS = [
  'ン', 'ス', 'ル', 'ド', 'ト', 'ア', 'ク', 'ラ', 'ナ', 'ム', 'ズ', 'リ', 'ロ', 'ネ', 'ミ', 'カ', 'ガ', 'ゴ', 'ヤ', 'オ', 'イ', 'ノ', 'レ', 'キ', 'グ', 'ジ', 'フ',
  'ッド', 'ット', 'ック', 'ーン', 'ース', 'ール', 'ーナ', 'ーロ', 'ーラ', 'ーノ',
];
