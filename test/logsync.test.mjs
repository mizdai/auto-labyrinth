// 画面とログの連動：1手で何行もログが出るとき、パーティ欄の値は、それを伝える行と同時に変わる
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { rowOf } from '../src/character.js';

test('冒険を通して、パーティ欄の値は、その仲間のことを伝える行と同時に変わる', () => {
  // main.js と同じ見せ方：続きの行があるあいだは行を出したときの値、最後の行ではいまの値。look があれば、そちらを優先する
  let changes = 0, retrained = 0, levels = 0;
  for (const seed of [3, 4]) {
    R.s = seed;
    const g = Game.newGame({}, seed), queue = [], looks = new Map();
    const rows = () => new Map(g.party.map(c => [c.id, { name: c.name, ...rowOf(c) }]));
    g.partyRows = rows;
    g.onLog = (text, cls, fx) => queue.push([text, fx, fx?.rows || rows()]);
    const it = g.run();
    // 4万手で終える。レベルアップなどの続きの行の途中に当たったら、その行が出終わるまで（長くても100手）進める
    const open = () => [...looks.values()].some(v => v !== null);
    for (let i = 0; i < 40_000 || (i < 40_100 && open()); i++) {
      it.next();
      let prev = null;
      while (queue.length) {
        const [text, fx, snap] = queue.shift();
        if (fx?.look) looks.set(...fx.look);
        const now = new Map([...(queue.length ? snap : rows())].map(([id, r]) => [id, { ...r, ...looks.get(id) }]));
        for (const [id, r] of now) {
          const p = prev?.get(id);
          if (!p) continue;
          const diff = ['cls', 'level', 'ac', 'hp', 'maxhp', 'status', 'poison', 'st'].filter(k => p[k] !== r[k]);
          if (!diff.length) continue;
          changes++;
          const about = text.includes(r.name) || (/唱えた。$/.test(text) && fx?.t?.some(([w, kind]) => w.p === id && kind === 'heal')) || /^パーティは|週間休んだ/.test(text);
          const own = (diff.includes('level') && /レベル \d+→\d+/.test(text)) || (diff.join() === 'ac' && text.includes('装備できなくなったので'));   // 転職や、盗賊の苦無で忍者になったときの、名前の出ない2・3行目
          assert.ok(about || own, `「${text}」で、${r.name}の${diff}が変わった`);
          if (own) retrained++;
        }
        if (/レベル\d+に上がった/.test(text)) levels++;
        prev = now;
      }
    }
    assert.ok(!open(), '行に合わせた値が残っている');
  }
  assert.ok(changes > 100 && retrained > 0 && levels > 0, `${changes}・${retrained}・${levels}`);
});
