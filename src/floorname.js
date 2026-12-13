// 階の名前：「修飾語＋テーマに応じた単語」。ゲームのシードで決まり、同じゲームの中では修飾語も単語も重複しない。
// 修飾語は深さ（浅い・中ほど・深い）で変わり、階に目立つ特徴（テレポートの罠など）があれば、それを表す修飾語を優先する。
// 一方通行の階・テレポートの階は必ずそれを表す修飾語にする。
// 最下層だけは専用の修飾語と単語の組み合わせ。
import { Rng } from './rng.js';
import { getFloor, W, H, MAX_FLOOR } from './dungeon.js';

// テーマごとの単語（THEMES のキーに対応）
const NOUNS = {
  A: ['地下道', '石室', '坑道', '地下牢', '石の間'],
  B: ['迷い路', '迷宮', '袋小路', '蛇行路', '隘路'],
  C: ['大路', '広路', '大坑道', '広間道', '石畳'],
  D: ['続き間', '房室', '居館跡', '僧院跡', '宿坊'],
  E: ['飛び石の間', '渡り廊', '離れ屋', '庵室群', '散り部屋'],
  G: ['升目の間', '小部屋群', '獄舎', '区画', '倉庫街'],
  H: ['列柱の間', '大広間', '柱廊', '聖堂', '大伽藍'],
  I: ['回廊', '環廊', '巡り道', '輪の間', '周廊'],
  J: ['洞穴', '岩窟', '鍾乳洞', '岩屋', '地底湖'],
};
// 深さごとの修飾語
const MODS = [
  ['苔むした', '湿った', '古びた', '忘れられた', '埃まみれの', '薄暗い', '崩れかけた', '静かな', '冷えた'],          // 1〜3階
  ['静寂の', '朽ちた', '凍える', '錆びた', '囁きの', '灰色の', '骨散る', '沈黙の', '黴びた'],                        // 4〜6階
  ['呪われた', '血塗られた', '奈落の', '嘆きの', '黒き', '腐れた', '狂気の', '亡者の', '果てなき'],                  // 7〜9階
];
// 階の特徴を表す修飾語（条件を満たす階でだけ使う）
const FEATURE_MODS = {
  oneway: ['戻らずの', '還らずの', '片道の', '引き返せぬ'],   // 一方通行の階（必ずこの修飾語）
  teleport: ['惑いの', '歪みの', '彷徨いの', '揺らぐ'],   // テレポートの階（必ずこの修飾語）
  pit: ['底抜けの', '穴だらけの'],       // 落とし穴が4つ以上
  alarm: ['鳴子の', '警鐘の'],           // 警報の罠が3つ以上
  dark: ['闇の', '光なき'],              // 暗闇の区画が20以上
};
const FEATURE_CHANCE = 0.6;
// 最下層専用
const LAST_MODS = ['深淵の', '終焉の', '永劫の', '冥府の', '最果ての', '黄昏の', '虚無の'];
const LAST_NOUNS = ['玉座', '王座の間', '祭壇', '霊廟', '神殿', '御座所'];
const MAX_LEN = 9;

function features(F) {
  const n = { pit: 0, alarm: 0, dark: 0 };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = F.cell(x, y);
    if (c.type in n) n[c.type]++;
    if (c.dark) n.dark++;
  }
  const f = [];
  if (F.oneWayFloor) f.push('oneway');
  if (F.teleportFloor) f.push('teleport');
  if (n.pit >= 4) f.push('pit');
  if (n.alarm >= 3) f.push('alarm');
  if (n.dark >= 20) f.push('dark');
  return f;
}

const cache = new Map();
// 1階から最下層までの名前の一覧（シードごとにまとめて作って覚えておく）
function namesFor(seed) {
  if (cache.has(seed)) return cache.get(seed);
  const rng = new Rng(((seed >>> 0) ^ 0x5bd1e995) >>> 0);
  const usedMod = new Set(), usedNoun = new Set();
  const names = [null];
  const pickFree = (list, used) => rng.pick(list.filter(w => !used.has(w)).length ? list.filter(w => !used.has(w)) : list);
  for (let floor = 1; floor <= MAX_FLOOR; floor++) {
    if (floor === MAX_FLOOR) {
      names.push(rng.pick(LAST_MODS) + rng.pick(LAST_NOUNS));
      break;
    }
    const F = getFloor(seed, floor);
    const nouns = NOUNS[F.theme] || NOUNS.A;
    let mods = MODS[floor <= 3 ? 0 : floor <= 6 ? 1 : 2];
    const feats = features(F).filter(k => FEATURE_MODS[k].some(w => !usedMod.has(w)));
    if (feats.includes('oneway')) mods = FEATURE_MODS.oneway;
    else if (feats.includes('teleport')) mods = FEATURE_MODS.teleport;
    else if (feats.length && rng.chance(FEATURE_CHANCE)) mods = FEATURE_MODS[rng.pick(feats)];
    let mod, noun;
    for (let t = 0; t < 20; t++) {
      mod = pickFree(mods, usedMod); noun = pickFree(nouns, usedNoun);
      if ((mod + noun).length <= MAX_LEN) break;
    }
    usedMod.add(mod); usedNoun.add(noun);
    names.push(mod + noun);
  }
  if (cache.size > 20) cache.clear();
  cache.set(seed, names);
  return names;
}

export function floorName(seed, floor) {
  return namesFor(seed)[floor] || '';
}
