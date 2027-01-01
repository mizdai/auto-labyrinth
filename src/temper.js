// 気質：仲間ごとの、戦い方の好み。加入するときにランダムで決まり、変わらない（善・中立・悪の「性格」とは別）
//
// 効き方の数字は、ここだけにまとめる。戦闘AI（utility.js）が、行動ごとに見積もった「得」に、好みの倍率を掛けて選びやすさを変える。
// 変わるのは選び方だけで、見積もりの正確さ・揺らぎの強さ・行動の効き目は、どの気質も同じ。
// likes の数字は倍率（1か、書かない：ふつう。1より大きい：好む。小さい：避ける）。どれだけ当てはまるか（0〜1）に応じて掛かる。
//   attack：倒しにいく（打撃・攻撃呪文・即死）   bind：敵を止める（眠り・麻痺・石化・沈黙・怯え。守りを崩す呪文は半分）
//   guard ：守りと障壁                           heal：回復と治療
//   self  ：自分のためになる                     ally：仲間のためになる（全員への呪文は、self と ally に半分ずつ当てはまる）
//   gamble：外れやすいが、当たれば大きい手        finish：相手を仕留められる見込み
//   danger：相手の手ごわさ（1ターンに受ける損失が、いまの敵の中でどれだけ大きいか）
export const TEMPERS = {
  brave:   { name: '勇猛', adj: '勇猛な', likes: { attack: 1.5, bind: 0.7, guard: 0.6, heal: 0.6 } },
  careful: { name: '慎重', adj: '慎重な', likes: { bind: 1.6, danger: 1.6 } },
  timid:   { name: '臆病', adj: '臆病な', likes: { self: 4, ally: 0.5, attack: 0.7 } },
  devoted: { name: '献身', adj: '献身的な', likes: { guard: 1.6, heal: 1.8, ally: 1.8, self: 0.6, attack: 0.8 } },
  calm:    { name: '冷静', adj: '冷静な', likes: { gamble: 0.3, finish: 1.5 } },
  wild:    { name: '奔放', adj: '奔放な', likes: { gamble: 5, bind: 0.5, finish: 0.7 } },
};
export const TEMPER_IDS = Object.keys(TEMPERS);

// 気質のログを出す回数の上限。battle：1回の戦闘で（パーティ全体）、member：1回の戦闘で1人につき。Infinity は制限なし
export const TEMPER_LOG = { battle: Infinity, member: Infinity };

// 気質のログ：気質がなければ first が一番だったところで、気質のせいで pick を選んだときの文（名前のあとに続く）。
// 入れ替わりをいちばん強く後押しした好みが、文の言うことと同じときだけ出す。言葉と行動が合わないときは null。
//   sort：行動の種類（attack・bind・guard・heal・haste・parry・other）   fit：好みへの当てはまり   sure：狙いどおり効く確率   finish：仕留められる見込み
const SORTS = { bind: '足止め', guard: '守り', heal: '回復', parry: '守り' };
export function temperWords(temper, pick, first) {
  const push = ([k, w]) => Math.log(w) * ((pick.fit[k] || 0) - (first.fit[k] || 0));
  const top = Object.entries(TEMPERS[temper]?.likes || {}).sort((a, b) => push(b) - push(a))[0];
  if (!top || push(top) < 0.05) return null;
  const why = top[0], { sort, fit } = pick, other = sort !== first.sort;
  switch (temper) {
    case 'brave':
      return sort === 'attack' && SORTS[first.sort] ? `${SORTS[first.sort]}より攻撃を優先した。` : null;
    case 'careful':
      if (why === 'danger' && ['attack', 'bind'].includes(sort)) return '手ごわい敵を優先した。';
      return why === 'bind' && sort === 'bind' && other ? '敵の足止めを優先した。' : null;
    case 'timid':
      if (why === 'attack') return sort === 'parry' ? '攻撃をためらった。' : null;
      if (why === 'self' && sort === 'haste' && fit.self === 1) return '自分の補助を優先した。';
      if (why !== 'self' || !['guard', 'heal', 'parry'].includes(sort)) return null;
      if (fit.self === 1) return other || first.fit.ally ? `自分の${SORTS[sort]}を優先した。` : null;
      return other ? `${SORTS[sort]}を優先した。` : null;
    case 'devoted':
      return ['guard', 'heal', 'haste'].includes(sort) && fit.ally && (other || first.fit.self === 1) ? `仲間の${SORTS[sort] || '援護'}を優先した。` : null;
    case 'calm':
      if (why === 'finish') return sort === 'attack' && pick.finish >= 0.5 ? '仕留められる敵を狙った。' : null;
      if (why !== 'gamble' || pick.sure - first.sure < 0.2) return null;
      return sort === 'parry' ? '様子を見た。' : pick.sure >= 0.6 ? '確実な手を選んだ。' : null;   // 外れやすい手しかないときは、無理をせず防御する
    case 'wild':
      return why === 'gamble' && pick.sure <= 0.5 ? '賭けに出た。' : null;
    default: return null;
  }
}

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
