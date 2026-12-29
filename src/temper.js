// 気質：仲間ごとの、戦い方の好み。加入するときにランダムで決まり、変わらない（善・中立・悪の「性格」とは別）
//
// 効き方の数字は、ここだけにまとめる。戦闘AI（utility.js）が、行動ごとに見積もった「得」に、好みの倍率を掛けて選びやすさを変える。
// 変わるのは選び方だけで、見積もりの正確さ・揺らぎの強さ・行動の効き目は、どの気質も同じ。
// likes の数字は倍率（1か、書かない：ふつう。1より大きい：好む。小さい：避ける）。どれだけ当てはまるか（0〜1）に応じて掛かる。
//   attack：倒しにいく（打撃・攻撃呪文・即死）   bind：敵を止める（眠り・麻痺・石化・呪文封じ・怯え。守りを崩す呪文は半分）
//   guard ：守りと障壁                           heal：回復と治療
//   self  ：自分のためになる                     ally：仲間のためになる（全員への呪文は、self と ally に半分ずつ当てはまる）
//   gamble：外れやすいが、当たれば大きい手        finish：相手を仕留められる見込み
//   danger：相手の手ごわさ（1ターンに受ける損失が、いまの敵の中でどれだけ大きいか）
export const TEMPERS = {
  brave:   { name: '勇猛', likes: { attack: 1.5, bind: 0.7, guard: 0.6, heal: 0.6 } },
  careful: { name: '慎重', likes: { bind: 1.6, danger: 1.6 } },
  timid:   { name: '臆病', likes: { self: 4, ally: 0.5, attack: 0.7 } },
  devoted: { name: '献身', likes: { guard: 1.6, heal: 1.8, ally: 1.8, self: 0.6, attack: 0.8 } },
  calm:    { name: '冷静', likes: { gamble: 0.3, finish: 1.5 } },
  wild:    { name: '奔放', likes: { gamble: 5, bind: 0.5, finish: 0.7 } },
};
export const TEMPER_IDS = Object.keys(TEMPERS);

// 気質のない古い保存の仲間に割り当てる気質。冒険のシードと仲間の番号から決めるので、保存する前に何度読み込んでも同じになる
export function temperFor(seed, id) {
  let h = Math.imul((seed ^ Math.imul(id, 0x9E3779B1)) >>> 0, 0x85EBCA6B);
  h = Math.imul(h ^ (h >>> 15), 0xC2B2AE35);
  return TEMPER_IDS[((h ^ (h >>> 16)) >>> 0) % TEMPER_IDS.length];
}

// 行動の当てはまり具合 f（{ attack: 1, gamble: 0.4, … }）に掛かる倍率。strength：効きの強さ（0：気質なし、1：表のとおり）
export function taste(temper, f, strength = 1) {
  let m = 1;
  for (const [k, w] of Object.entries(TEMPERS[temper]?.likes || {})) if (f[k]) m *= w ** (f[k] * strength);
  return m;
}
