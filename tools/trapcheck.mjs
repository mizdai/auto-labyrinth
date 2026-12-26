// 再発防止の確認用：罠の置き方で、たどり着けない区画ができていないかを確かめる
// ・罠のマスを通り抜けずに、上り階段から全部の区画（罠のマス自体も含む）に行けること（テレポートの門は通れる）
// ・全部の区画から、罠を通らずに上り階段へ戻れること（一方通行の扉がある階で、帰り道が罠でふさがれていない）
// ・テレポートの罠には決まった飛び先があり、その飛び先は罠のない普通の区画であること
// 使い方: node tools/trapcheck.mjs <開始seed> <seed数>
import { getFloor, MAX_FLOOR } from '../src/dungeon.js';

const s0 = +(process.argv[2] || 1), n = +(process.argv[3] || 200);
const TRAPS = ['pit', 'teleport', 'alarm'];
let floors = 0, bad = 0, teleports = 0, gates = 0;
for (let seed = s0; seed < s0 + n; seed++) {
  for (let f = 1; f <= MAX_FLOOR; f++) {
    const F = getFloor(seed, f);
    floors++;
    const all = F.openCells();
    // テレポートの門（テレポートでしか進めない階の、奥への入口）は「踏むと飛び先へ」として通れる
    const isTrap = (x, y) => TRAPS.includes(F.cell(x, y).type) && !F.isGate(x, y);
    const ok = F.reachesAll(false, isTrap);
    const back = F.reachesAll(true, isTrap);
    const problems = [];
    if (!ok) problems.push('罠を通らずに行けない区画がある');
    if (!back) problems.push('罠を通らずに上り階段へ戻れない区画がある');
    if (F.gateFloor) gates++;
    for (const p of all) {
      const c = F.cell(p.x, p.y);
      if (c.type !== 'teleport') continue;
      teleports++;
      if (!c.dest) problems.push(`飛び先のないテレポート (${p.x},${p.y})`);
      else if (F.cell(c.dest.x, c.dest.y).type) problems.push(`飛び先が普通の区画でない (${p.x},${p.y})→(${c.dest.x},${c.dest.y})`);
    }
    if (problems.length) { bad++; if (bad <= 10) console.log(`seed ${seed} 地下${f}階: ${problems.join('、')}`); }
  }
}
console.log(`${floors}階を確認、問題のある階 ${bad}、テレポートの罠 ${teleports}個、テレポートでしか進めない階 ${gates}`);
if (bad) process.exitCode = 1;
