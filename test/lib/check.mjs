// どのテストからも使う、ゲームの状態の点検
import assert from 'node:assert/strict';
import { ITEMS, BAG_MAX } from '../../src/items.js';
import { CLASSES, STATUS_NAMES } from '../../src/data.js';
import { W, H, MAX_FLOOR } from '../../src/dungeon.js';

export function checkChar(c) {
  const who = `${c.name}（${c.cls} Lv${c.level}）`;
  assert.ok(CLASSES[c.cls], `${who}：職業がおかしい`);
  assert.ok(c.status in STATUS_NAMES, `${who}：状態がおかしい ${c.status}`);
  assert.ok(Number.isInteger(c.level) && c.level >= 1, `${who}：レベルがおかしい`);
  assert.ok(Number.isInteger(c.maxhp) && c.maxhp >= 1, `${who}：最大HPがおかしい ${c.maxhp}`);
  assert.ok(Number.isInteger(c.hp) && c.hp >= 0 && c.hp <= c.maxhp, `${who}：HPがおかしい ${c.hp}/${c.maxhp}`);
  assert.ok(Number.isFinite(c.exp) && c.exp >= 0, `${who}：経験値がおかしい ${c.exp}`);
  if (c.status === 'ok') assert.ok(c.hp > 0, `${who}：HP0なのに元気`);
  if (c.status === 'dead') assert.equal(c.hp, 0, `${who}：死亡しているのにHPがある`);
  for (const school of ['mage', 'priest']) {
    assert.ok(c.mp[school].every(v => Number.isInteger(v) && v >= 0 && v <= 9), `${who}：呪文の回数がおかしい ${c.mp[school]}`);
  }
  for (const e of Object.values(c.equip)) if (e) assert.ok(ITEMS[e.id], `${who}：存在しない装備 ${e.id}`);
}

export function checkGame(g) {
  assert.ok(g.party.length <= 6, `パーティが${g.party.length}人いる`);
  assert.ok(Number.isInteger(g.gold) && g.gold >= 0, `所持金がおかしい ${g.gold}`);
  for (const e of g.bag) assert.ok(ITEMS[e.id], `存在しない持ち物 ${e.id}`);
  if (g.location === 'dungeon') {
    // 城下町では、転職で外した装備などで一時的に上限を超える（出発までに店で整理する）
    assert.ok(g.bag.length <= BAG_MAX, `持ち物が多すぎる ${g.bag.length}`);
    assert.ok(g.floor >= 1 && g.floor <= MAX_FLOOR, `階がおかしい ${g.floor}`);
    assert.ok(g.x >= 0 && g.x < W && g.y >= 0 && g.y < H, `位置がおかしい ${g.x},${g.y}`);
  }
  for (const c of g.party) checkChar(c);
  assert.ok(g.lost.every(c => c.status === 'lost') && ![...g.party, ...g.reserve].some(c => g.lost.includes(c)), '失われた冒険者の記録がおかしい');
}
