// 玄室から逃げたあとの流れ：手当てをして、整う限り再挑戦し、だめなら町へ帰る
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';

const RETRY = '態勢を立て直して、もう一度挑もう。', HOME = 'いったん町へ戻ろう。', AVOID = 'この玄室は避けて進もう。';

test('探索中に玄室から逃げたら、再挑戦するか町へ帰るかをその場で決める', () => {
  const seen = { retry: 0, home: 0 };
  for (const seed of [3, 5]) {   // 再挑戦は1周に数回しか起きないので、余裕をもって起きるシードを使う
    R.s = seed;
    const g = Game.newGame({}, seed * 31 + 7);
    let waiting = false;   // 玄室から逃げて、まだどうするか決めていない
    let inLair = false, cleared = 0, floor = g.floor, tripHome = null;
    g.onLog = (text) => {
      const at = `シード${seed}：${text}`;
      if (text === '玄室に入った。' || text.startsWith('帰り道はここしかない。')) {
        assert.ok(!waiting, `${at} 逃げたあと、決めないうちに玄室へ入った`);
        inLair = true;
      } else if (text === 'パーティは逃げ出した！' || text === 'パーティは戦いを切り上げて退いた。') {
        waiting = inLair && g.mode !== 'return';
        inLair = false;
      }
      if (text === RETRY && g.mode !== 'return') {
        assert.ok(waiting, at);
        const last = g.lairsFled.at(-1);
        assert.equal(g.lairsFled.filter(l => l === last).length, 1, `${at} 探索中に逃げた分は1回と数える`);
        assert.equal(g.lairUnready(), null, `${at} 態勢が整っていない`);
        waiting = false; seen.retry++;
      }
      if (text.endsWith(HOME)) {
        assert.ok(waiting, at);
        assert.equal(g.mode, 'return', at);
        waiting = false; seen.home++; tripHome = g.stats.trips;
      }
      if (text === AVOID) assert.equal(g.mode, 'return', `${at} 避けるのは帰り道だけ`);
      if (text.includes('全滅')) waiting = inLair = false;
    };
    const it = g.run();
    for (let t = 0; t < 30_000 && !g.cleared; t++) {
      it.next();
      if (g.floor !== floor) { floor = g.floor; inLair = false; }   // 階を移ると倒した玄室の記録も消えるので、下の数え方だけでは、済んだ玄室を見落とす
      if (g.lairsCleared.length !== cleared) { cleared = g.lairsCleared.length; inLair = false; }   // 勝ったか、戦わずに済んだ
      if (tripHome === g.stats.trips && g.location === 'dungeon') assert.equal(g.mode, 'return', '町へ帰ると決めたあとに探索へ戻った');
    }
  }
  assert.ok(seen.retry > 0 && seen.home > 0, `どちらの流れも起きるはず ${JSON.stringify(seen)}`);
});
