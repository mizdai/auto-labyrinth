// 城下町と施設の名前。ゲームのシードで決まり、同じゲームの中ではずっと同じ。
// 町は国を思わせる響き（前半＋後半の部品）、施設は「人名（または屋号）＋種別」。
// 既存作品の固有名詞やそれに似すぎた名前は使わない（NG に当たったら作り直す）。
import { Rng } from './rng.js';

const TOWN_HEAD = ['ヴァル', 'アスト', 'ロー', 'カル', 'エル', 'グラン', 'ヴェル', 'セル', 'オル', 'ベル', 'ダル', 'イス', 'ノル', 'ザン', 'フェル', 'ミル', 'エスト', 'ラド'];
const TOWN_MID = ['', '', 'デ', 'ド', 'ラ', 'ガ', 'ム', 'ネ', 'ヴィ'];
const TOWN_TAIL = ['ミア', 'ガルド', 'ハイム', 'ドニア', 'ラント', 'ヴィス', 'ニア', 'ベルグ', 'ローム', 'ディア', 'シア', 'ノール'];

// 店主・聖人などの人名（仲間の名前とは別の、硬めの響き）
const P_HEAD = ['グ', 'ベル', 'ハル', 'オル', 'セ', 'ガ', 'ミル', 'ドラ', 'ヴェ', 'ロ', 'ザ', 'ト', 'バ', 'フェ', 'エ', 'ア', 'ノ', 'ギ', 'デ', 'ラ'];
const P_MID = ['', '', 'ル', 'ラ', 'ド', 'ロ', 'リ', 'ヴァ', 'ミ', 'ナ', 'ジ'];
const P_TAIL = ['ック', 'ルド', 'デン', 'ム', 'ス', 'ツ', 'ゴ', 'ク', 'ン', 'ザ', 'ナ', 'ヴァ', 'リム', 'ドン', 'ロウ', 'マン'];

// 宿屋・酒場の屋号
const INN_SIGNS = ['灰色熊亭', '眠れる獅子亭', '錆びた剣亭', '月影亭', '白鹿亭', '三本角亭', '古狼亭', '銀の杯亭', '黒猫亭', '星読み亭', '鉄鍋亭', '旅烏亭'];
const TAVERN_SIGNS = ['酔いどれ竜', '跳ね馬', '赤い角笛', '樽と斧', 'ほろ酔い小鬼', '欠けた月', '片目の山羊', '歌う骸骨'];

// 使わない名前（既存作品の固有名詞と、それに似すぎたもの）
const NG = ['リルガ', 'ボルタ', 'カント', 'ギルガ', 'トレボ', 'ワードナ', 'ニルダ', 'アドベン'];
// 同じ音が続く名前（「ルル」「ロロ」など）は締まりがないので使わない
const ok = (s) => !NG.some(w => s.includes(w)) && !/(.)\1/.test(s);

const MAX_TOWN = 6, MAX_FACILITY = 9;

const cache = new Map();
export function townNames(seed) {
  if (cache.has(seed)) return cache.get(seed);
  const rng = new Rng(((seed >>> 0) ^ 0x7f4a7c15) >>> 0);
  const gen = (head, mid, tail, max) => {
    for (let t = 0; t < 50; t++) {
      const s = rng.pick(head) + rng.pick(mid) + rng.pick(tail);
      if (s.length >= 3 && s.length <= max && ok(s)) return s;
    }
    return rng.pick(head) + rng.pick(tail);
  };
  const usedPeople = new Set();
  const person = () => {
    for (let t = 0; t < 50; t++) {
      const s = gen(P_HEAD, P_MID, P_TAIL, 5);
      if (!usedPeople.has(s)) { usedPeople.add(s); return s; }
    }
    return gen(P_HEAD, P_MID, P_TAIL, 5);
  };
  const fit = (make) => { for (let t = 0; t < 20; t++) { const s = make(); if (s.length <= MAX_FACILITY) return s; } return make(); };
  const names = {
    town: gen(TOWN_HEAD, TOWN_MID, TOWN_TAIL, MAX_TOWN),
    inn: fit(() => rng.chance(0.5) ? rng.pick(INN_SIGNS) : person() + rng.pick(['亭', 'の宿'])),
    temple: fit(() => { const r = rng.next(); const p = person(); return r < 0.3 ? `聖${p}寺院` : p + rng.pick(['寺院', '聖堂', '僧院', '神殿']); }),
    shop: fit(() => person() + rng.pick(['商店', '商会', 'よろず屋', '道具店'])),
    training: fit(() => (rng.chance(0.3) ? '王立' : person()) + rng.pick(['訓練場', '修練場', '練兵場'])),
    tavern: fit(() => rng.chance(0.5) ? rng.pick(TAVERN_SIGNS) + '酒場' : person() + 'の酒場'),
  };
  if (cache.size > 20) cache.clear();
  cache.set(seed, names);
  return names;
}
