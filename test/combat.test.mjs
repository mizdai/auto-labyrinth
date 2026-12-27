// 戦闘：どの階の魔物とも、どの主とも、例外なく決着し、結果の後始末が正しいこと
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { battle, makeEncounter, makeGroup, bossEncounter, BOSS_IDS, statusChance, damageChar } from '../src/combat.js';
import { chooseActions, RUN } from '../src/ai.js';
import { MONSTERS } from '../src/monsters.js';
import { MAX_FLOOR } from '../src/dungeon.js';
import { isAlive, learnSpells, restoreMP, rollMaxHP } from '../src/character.js';
import { checkGame } from './lib/check.mjs';

function partyAt(seed, level, floor) {
  R.s = seed;
  const g = Game.newGame({}, seed * 31 + 7);
  g.location = 'dungeon'; g.floor = floor; g.deepest = floor;
  for (const c of g.party) {
    c.level = level;
    for (let i = 0; i < 8; i++) learnSpells(c);
    c.hp = c.maxhp = Math.max(c.maxhp, rollMaxHP(c));
    restoreMP(c);
  }
  return g;
}

function fight(g, groups, opts = {}) {
  const before = { gold: g.gold, battles: g.stats.battles, exp: new Map(g.party.map(c => [c.id, c.exp])), ids: g.party.map(c => c.id).sort() };
  const it = battle(g, groups, opts);
  let r, n = 0;
  while (!(r = it.next()).done) {
    checkGame(g);
    assert.ok(++n < 20_000, '戦闘が終わらない');
  }
  const B = r.value;
  checkGame(g);
  assert.ok(['win', 'fled', 'wipe', 'peace'].includes(B.result), `結果がおかしい ${B.result}`);
  assert.equal(g.battle, null, '戦闘が終わったのに、戦闘中のまま');
  assert.deepEqual(g.party.map(c => c.id).sort(), before.ids, '戦闘の前後で仲間の顔ぶれが変わった');
  assert.ok(g.party.every(c => c.status !== 'asleep'), '戦闘のあとも眠っている');
  if (B.result === 'win') {
    assert.ok(B.groups.every(x => x.units.every(u => u.hp <= 0)), '勝ったのに魔物が残っている');
    assert.equal(g.stats.battles, before.battles + 1, '勝利の回数が増えていない');
    assert.equal(g.gold, before.gold + B.gold, '所持金の増え方がおかしい');
    const alive = g.party.filter(isAlive), each = Math.floor(B.exp / alive.length);
    for (const c of alive) assert.equal(c.exp, before.exp.get(c.id) + each, `${c.name}の経験値の増え方がおかしい`);
  } else {
    assert.equal(g.stats.battles, before.battles, '勝っていないのに勝利の回数が増えた');
    assert.equal(g.gold, before.gold, '勝っていないのに所持金が変わった');
  }
  if (B.result === 'wipe') assert.ok(!g.party.some(c => c.status === 'ok'), '全滅なのに動ける仲間がいる');
  return B;
}

test('各階の遭遇は、弱い隊でも強い隊でも決着する', () => {
  const seen = {};
  for (let floor = 1; floor <= MAX_FLOOR; floor++) for (let s = 1; s <= 30; s++) {
    const g = partyAt(floor * 1000 + s, s % 2 ? floor * 2 : Math.max(1, floor - 2), floor);
    const B = fight(g, makeEncounter(floor, { seed: g.seed, lair: s % 3 === 0 }), { lair: s % 3 === 0 });
    seen[B.result] = (seen[B.result] || 0) + 1;
  }
  for (const k of ['win', 'fled', 'wipe', 'peace']) assert.ok(seen[k], `「${k}」の結果が一度も出ていない：${JSON.stringify(seen)}`);
});

test('すべての魔物と戦える', () => {
  let s = 0;
  for (const m of Object.values(MONSTERS)) {
    if (m.flags.boss) continue;
    for (const n of [1, 4]) fight(partyAt(++s, Math.max(3, m.lv), Math.min(9, m.floors[0])), [makeGroup(m, n)]);
  }
});

test('迷宮の主とは、逃げずに決着がつき、強い隊なら倒せる', () => {
  for (const id of BOSS_IDS) {
    let wins = 0;
    for (let s = 1; s <= 10; s++) {
      const B = fight(partyAt(s, 40, 10), bossEncounter(id), { boss: true });
      if (B.result === 'win') { wins++; assert.ok(B.bossKilled, '主を倒した印が付いていない'); }
    }
    assert.ok(wins > 0, `${id}に一度も勝てない`);
  }
});

test('戦闘中に倒れた仲間はHP 0%と数えて、逃げるかどうかを決める', () => {
  // 6人のうち4人が倒れ、残る2人のHPは7割。before は、戦闘の前から倒れていた人数
  const runs = (before, opts = {}) => {
    const g = partyAt(1, 12, 9);
    const kill = (c) => { c.hp = 0; c.status = 'dead'; };
    g.party.slice(6 - before).forEach(kill);
    const B = { groups: [makeGroup(MONSTERS.lesserdemon, 3), makeGroup(MONSTERS.jonin, 3)], round: 4, partyAC: 0, baseAC: 0, ward: 0,
      noRun: false, earlyChecked: true, aliveAtStart: g.party.filter(isAlive).map(c => c.id), ...opts };
    g.party.slice(2).forEach(kill);
    for (const c of g.party.slice(0, 2)) c.hp = Math.ceil(c.maxhp * 0.7);
    return chooseActions(g, B) === RUN;
  };
  assert.equal(runs(0), true, '4人倒れたのに、逃げようとしない');
  assert.equal(runs(4), false, '戦闘の前から倒れていた仲間まで、0%と数えている');
  assert.equal(runs(0, { noRun: true }), false, '逃げられない戦闘で、逃げようとした');
});

test('逃走は、敵味方の誰よりも先に決まる：成功すればそのまま終わり、失敗すれば敵だけが動く', () => {
  let fled = 0, failed = 0;
  for (let s = 1; s <= 200; s++) {
    // 深手の6人が、合計Lvで上回る魔物の群れに出会う
    const g = partyAt(s, 10, 9);
    for (const c of g.party) c.hp = Math.ceil(c.maxhp * 0.3);
    const from = g.logs.length;
    fight(g, [makeGroup(MONSTERS.lesserdemon, 3), makeGroup(MONSTERS.jonin, 3)]);
    const turns = [];
    for (const l of g.logs.slice(from)) l.cls === 'turn' ? turns.push([]) : turns.at(-1)?.push(l.text);
    for (const lines of turns) {
      const ok = lines.indexOf('パーティは逃げ出した！'), ng = lines.indexOf('逃げ出そうとしたが、回り込まれた！');
      if (ok >= 0) { fled++; assert.deepEqual(lines, ['パーティは逃げ出した！'], `シード${s} 逃げたターンに、ほかの行動がある`); }
      if (ng >= 0) {
        failed++;
        assert.equal(ng, 0, `シード${s} 逃走の前に、ほかの行動がある`);
        assert.ok(!lines.some(t => g.party.some(c => new RegExp(`^${c.name}は(.+を攻撃。|<)`).test(t))), `シード${s} 逃走に失敗したターンに、味方が動いた`);
      }
    }
  }
  assert.ok(fled > 20 && failed > 20, `逃走の成功${fled}回・失敗${failed}回では、確かめるのに足りない`);
});

test('HPが0になると死亡し、死んだ仲間はそれ以上傷つかない', () => {
  const g = partyAt(1, 5, 1), c = g.party[0];
  c.poison = true;
  damageChar(g, c, c.hp - 1);
  assert.deepEqual([c.hp, c.status], [1, 'ok']);
  damageChar(g, c, 999);
  assert.deepEqual([c.hp, c.status, c.poison], [0, 'dead', false]);
  const lines = g.logs.length;
  damageChar(g, c, 10);
  assert.equal(g.logs.length, lines);
});

test('状態異常の成功率は5〜95%に収まり、術者が強いほど上がる', () => {
  assert.equal(statusChance('nemuri', 1, 99), 0.05);
  assert.equal(statusChance('nemuri', 99, 1), 0.95);
  assert.ok(statusChance('nemuri', 10, 5) > statusChance('nemuri', 5, 10));
});

test('レベル吸収は、迷宮の主も含めて1回に1レベルだけ', () => {
  const drainers = Object.values(MONSTERS).filter(m => m.flags.drain);
  assert.ok(drainers.some(m => m.id === 'undeadking'));
  for (const m of drainers) assert.equal(m.flags.drain, 1, m.name);
});

test('魔物の打撃は、書いてある式（サイコロ＋固定値）の範囲のダメージになる', () => {
  R.s = 1;
  const g = Game.newGame({}, 38);
  const orc = MONSTERS.orc, [n, d, b] = orc.atk[0];
  assert.ok(b > 0, '固定値のある魔物で確かめる');
  const seen = new Set();
  let byOrc = false;   // 直前の「〜を攻撃。」がオークのものか（味方の打撃の行と見分ける）
  g.onLog = (x) => {
    const m = /^1回ヒット、(\d+)のダメージ/.exec(x);
    if (m && byOrc) seen.add(+m[1]);
    byOrc = x.startsWith(`${orc.name}は`) && x.includes('を攻撃。');
  };
  for (let i = 0; i < 300; i++) {
    for (const c of g.party) { c.status = 'ok'; c.hp = c.maxhp = 500; c.spells = []; }
    for (const _ of battle(g, [makeGroup(orc, 4)]));
  }
  assert.equal(Math.min(...seen), n + b);
  assert.equal(Math.max(...seen), n * d + b);
});

test('魔物の単体攻撃呪文のダメージも、受ける仲間の信仰で増減する', () => {
  // 信仰10なら〈氷の刃〉（3d6）のまま、35なら半分になる
  const hits = (pie) => {
    const out = [];
    for (let seed = 1; seed <= 30; seed++) {
      const g = partyAt(seed, 12, 5);
      for (const c of g.party) { c.stats.pie = pie; for (const k in c.mp) c.mp[k].fill(0); c.hp = c.maxhp = 500; }
      const log = g.log; let cast = false;
      g.log = function (text, ...rest) {
        const m = cast && /は(\d+)のダメージを受けた/.exec(text);
        if (m) out.push(+m[1]);
        cast = /は〈氷の刃〉を唱えた/.test(text);
        return log.call(this, text, ...rest);
      };
      fight(g, [makeGroup(MONSTERS.sorcerer, 6)]);
    }
    return out;
  };
  const plain = hits(10), half = hits(35);
  assert.ok(plain.length >= 20 && half.length >= 20, '〈氷の刃〉がほとんど唱えられていない');
  assert.ok(plain.every(d => d >= 3 && d <= 18) && Math.max(...plain) > 9);
  assert.ok(half.every(d => d >= 2 && d <= 9), `信仰で減っていない ${Math.max(...half)}`);
});

test('<亡者祓い>は、不死の魔物の呪文無効を受け、基本成功率は80%', () => {
  assert.equal(statusChance('harai', 13, 13), 0.8);
  // 術者のLvを十分に上げて成功率を上限の95%にそろえ、無効率の違いだけを見る
  const rate = (mon) => {
    let tried = 0, killed = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const g = partyAt(seed, 30, 1), c = g.party[0];
      for (const x of g.party) { x.spells = []; x.stats.agi = 1; x.hp = x.maxhp = 9999; }
      c.spells = ['harai']; c.stats.agi = 40; for (const k in c.mp) c.mp[k].fill(9);
      const grp = makeGroup(mon, 5), log = g.log; let first = true;
      g.log = function (text, ...rest) {
        const m = /(\d+)体が塵と消えた|は祓えなかった/.exec(text);
        if (m && first) { first = false; tried += grp.units.length; killed += +(m[1] || 0); }
        return log.call(this, text, ...rest);
      };
      const it = battle(g, [grp]);
      for (let i = 0; first && i < 400 && !it.next().done; i++);
    }
    return { tried, rate: killed / tried };
  };
  // 同じリッチで、無効率だけを0%と50%にして比べる
  const lich = MONSTERS.lich, bare = { ...lich, flags: { ...lich.flags, resist: 0 } };
  assert.equal(lich.flags.resist, 0.5);
  const plain = rate(bare), half = rate(lich);
  assert.ok(plain.tried >= 100 && half.tried >= 100, `<亡者祓い>がほとんど唱えられていない ${plain.tried}・${half.tried}`);
  assert.ok(plain.rate > 0.75, `無効のない相手に効いていない ${plain.rate}`);
  assert.ok(half.rate < 0.65 && half.rate > 0.3, `無効率が効いていない ${half.rate}`);
});

test('逃げる特性の魔物は、格差があると戦う前に1体ずつ逃げ出す。格差がないときと玄室では逃げない', () => {
  // 魔物の組み合わせ（各4体）ごとに60回戦い、逃げ出した数と、戦わずに終わった回数を数える
  const many = (level, ids, opts) => {
    const out = { scared: 0, some: 0, peace: 0, names: new Set() };
    for (let seed = 1; seed <= 60; seed++) {
      const g = partyAt(seed, level, 1);
      const exp = g.party.map(c => c.exp);
      const lines = [];
      g.onLog = (x) => { const m = /^(.+?)(\d+)体は、こちらを見て逃げ出した。$/.exec(x); if (m) lines.push([m[1], +m[2]]); };
      const groups = ids.map(id => makeGroup(MONSTERS[id], 4));
      const B = fight(g, groups, opts);
      assert.ok(lines.length <= 1, '同じグループの逃走が、何行にも分かれた');
      for (const [name, n] of lines) {
        out.scared += n; out.names.add(name);
        if (n < 4) out.some++;
        assert.equal(groups[0].units.length, 4 - n, 'ログの数と、残った数が合わない');
      }
      if (B.result === 'peace') { out.peace++; assert.equal(lines[0][1], 4); assert.deepEqual(g.party.map(c => c.exp), exp, '逃げた魔物の経験値が入った'); }
    }
    return out;
  };
  const lv = MONSTERS.imp.lv;
  const alone = many(lv + 6, ['imp']);
  assert.ok(alone.scared > 90 && alone.scared < 150, `逃げた数が偏っている：${alone.scared}/240`);
  assert.ok(alone.some > 40, `一部だけ逃げることが少なすぎる：${alone.some}/60`);
  // 逃げない魔物が残れば、そのまま戦う
  const mixed = many(lv + 6, ['imp', 'slime']);
  assert.deepEqual([...mixed.names], [MONSTERS.imp.name]);
  assert.equal(mixed.peace, 0);
  assert.equal(many(lv + 5, ['imp']).scared, 0, '格差が足りないのに逃げた');
  assert.equal(many(lv + 6, ['imp'], { lair: true }).scared, 0, '玄室の魔物が逃げた');
});

// 敵を動けない状態にして1戦し、その敵が最初に動くまでに飛ばした行動の数を返す
function skipped(state, turns) {
  const g = partyAt(3, 20, 5);
  for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; c.stats.str = 1; c.equip.weapon = null; }
  const grp = makeGroup(MONSTERS.titan, 1), u = grp.units[0];
  u.hp = u.max = 99999; u[state] = turns;
  const it = battle(g, [grp], { noRun: true });
  let round = 0, acted = 0;
  g.onLog = (x) => { if (/ターン目/.test(x)) round++; if (x.startsWith('タイタンは') && x.includes('を攻撃')) acted ||= round; };
  for (let i = 0; !acted && i < 2000 && !it.next().done; i++);
  return acted - 1;
}

test('敵の麻痺・石化は、敵の行動順が来るたびに1減り、0になると次から動く', () => {
  assert.equal(skipped('paralyzed', 3), 3);
  assert.equal(skipped('stoned', 4), 4);
});

test('敵の眠りは、ダメージを受けると覚める（麻痺・石化は解けない）', () => {
  const g = partyAt(1, 20, 5), grp = makeGroup(MONSTERS.titan, 1), u = grp.units[0];
  for (const c of g.party) c.spells = [];
  u.hp = u.max = 99999; u.asleep = 50; u.paralyzed = 50; u.stoned = 50;
  const it = battle(g, [grp], { noRun: true });
  while (u.hp === u.max) assert.ok(!it.next().done);
  assert.equal(u.asleep, 0);
  assert.ok(u.paralyzed > 0 && u.stoned > 0, '麻痺・石化まで解けた');
});

test('〈石化の瘴気〉は敵を倒さず、動けなくする。石化した敵を倒したときに経験値が入る', () => {
  let stoned = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = partyAt(seed, 25, 9), c = g.party[0];
    for (const x of g.party) { x.spells = []; x.hp = x.maxhp = 9999; }
    c.spells = ['ishikure']; for (const k in c.mp) c.mp[k].fill(9);
    const grp = makeGroup(MONSTERS.frostgiant, 4), hp = grp.units.map(u => u.hp);
    const it = battle(g, [grp], { noRun: true });
    let first = true, r;
    while (!(r = it.next()).done) {
      if (first && grp.units.some(u => u.stoned > 0)) {
        first = false; stoned++;
        assert.ok(grp.units.every((u, i) => u.hp > 0 && u.hp <= hp[i]), '石化しただけで倒れた');
        assert.equal(g.battle.result, null, '石化しただけで戦闘が終わった');
      }
    }
    if (r.value.result === 'win') assert.ok(r.value.exp > 0);
  }
  assert.ok(stoned >= 10, `石化がほとんど起きていない ${stoned}`);
});
