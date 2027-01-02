// 戦闘：どの階の魔物とも、どの主とも、例外なく決着し、結果の後始末が正しいこと
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { battle, makeEncounter, makeGroup, bossEncounter, BOSS_IDS, statusChance, damageChar, monsterSpells, killResist, MON_ACT, AC_BUFF_MAX, FOE_AC_MAX, meleeOdds, acBuffOf, parryOf, PARRY_AC, shownUnits, shownAble, untoldUnits } from '../src/combat.js';
import { chooseActions, campPlan, RUN, strikeChance } from '../src/ai.js';
import { UTILITY } from '../src/utility.js';
import { SPELLS, SPELL_BY_ID, spellLabel } from '../src/data.js';
import { MONSTERS, resistRate } from '../src/monsters.js';
import { MAX_FLOOR } from '../src/dungeon.js';
import { isAlive, learnSpells, rowOf, maxSlots, numAttacks, restoreMP, rollMaxHP } from '../src/character.js';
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

// 呪文の働きを確かめるあいだ、唱えられるなら必ずその呪文を選ばせる（ありえないHPの相手では、有用度では選ばれないため）
const forcing = (spell, f) => {
  UTILITY.probe = (c, cands) => cands.find(a => a.act.spell === spell);
  try { return f(); } finally { UTILITY.probe = null; }
};

// もとの決まり（比較のために残してある）で選ばせる
const byRules = (f) => {
  UTILITY.on = false;
  try { return f(); } finally { UTILITY.on = true; }
};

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
      const B = fight(partyAt(s, 60, 10), bossEncounter(id), { boss: true });
      if (B.result === 'win') { wins++; assert.ok(B.bossKilled, '主を倒した印が付いていない'); }
    }
    assert.ok(wins > 0, `${id}に一度も勝てない`);
  }
});

test('動けない仲間はHP 0%と数えて、逃げるかどうかを決める', () => {
  // 6人のうち4人が status になり（死亡・灰のほかはHPが満タン）、残る2人のHPは7割。before は、戦闘の前からそうなっていた人数
  const runs = (status, before = 0, opts = {}) => {
    const g = partyAt(1, 12, 9);
    const down = (c) => { c.status = status; if (!isAlive(c)) c.hp = 0; };
    g.party.slice(6 - before).forEach(down);
    const B = { groups: [makeGroup(MONSTERS.lesserdemon, 3), makeGroup(MONSTERS.jonin, 3)], round: 4, partyAC: 0, baseAC: 0, ward: 0,
      noRun: false, earlyChecked: true, aliveAtStart: g.party.filter(isAlive).map(c => c.id), ...opts };
    g.party.slice(2).forEach(down);
    for (const c of g.party.slice(0, 2)) c.hp = Math.ceil(c.maxhp * 0.7);
    return chooseActions(g, B) === RUN;
  };
  for (const st of ['dead', 'ash', 'stoned', 'paralyzed']) {
    assert.equal(runs(st), true, `4人が${st}なのに、逃げようとしない`);
    assert.equal(runs(st, 4), true, `戦闘の前から4人が${st}なのに、逃げようとしない`);
  }
  assert.equal(runs('asleep'), false, '眠っているだけの仲間まで、0%と数えている');
  assert.equal(runs('paralyzed', 0, { noRun: true }), false, '逃げられない戦闘で、逃げようとした');
});

test('傷つく前に退くと決めたら、失敗しても逃げ続け、相手が手ごわくなくなったら戦いに戻る', () => {
  let began = 0;
  for (let s = 1; s <= 40; s++) {
    const g = partyAt(s, 12, 9);
    const B = { groups: [makeGroup(MONSTERS.lesserdemon, 4), makeGroup(MONSTERS.greaterdemon, 3)], round: 1, partyAC: 0, baseAC: 0, ward: 0,
      noRun: false, aliveAtStart: g.party.filter(isAlive).map(c => c.id) };
    const first = chooseActions(g, B) === RUN;
    const next = () => { B.round++; return chooseActions(g, B) === RUN; };
    if (!first) { assert.ok(![next(), next(), next()].some(Boolean), `シード${s} 最初に退かなかったのに、無傷のまま逃げ出した`); continue; }
    began++;
    assert.deepEqual([next(), next()], [true, true], `シード${s} 退くと決めたのに、次のターンに戦いに戻った`);
    const gone = B.groups.pop();
    B.groups[0].units.splice(1);
    assert.equal(next(), false, `シード${s} 相手が1体になったのに、まだ逃げようとした`);
    B.groups.push(gone);
    assert.equal(next(), false, `シード${s} 戦いに戻ったあと、無傷のまままた逃げ出した`);
  }
  assert.ok(began >= 5, `退くと決めたのが${began}回では、確かめるのに足りない`);
});

test('不意打ちのターンに退くかどうかを決め、攻撃したあとに、傷もないのに逃げ出さない', () => {
  let left = 0, fought = 0;
  for (let s = 1; s <= 600; s++) {
    const g = partyAt(s, 12, 9), full = g.party.map(c => c.hp).join();
    let ambush = false, unhurt = true, turn = 0;
    const from = g.logs.length;
    const log = g.log.bind(g);
    g.log = (t, ...r) => {
      if (t.startsWith('── ')) turn++, unhurt = g.party.every(c => c.status === 'ok') && g.party.map(c => c.hp).join() === full;   // ターンの初めに無傷か
      if (t === '魔物たちはまだこちらに気づいていない！') ambush = true;
      if (ambush && turn > 1 && t === 'パーティは逃げ出した！') assert.ok(!unhurt, `シード${s} 不意打ちで攻撃したあと、無傷のまま逃げ出した`);
      return log(t, ...r);
    };
    fight(g, [makeGroup(MONSTERS.lesserdemon, 4), makeGroup(MONSTERS.greaterdemon, 3)]);
    if (!ambush) continue;
    const lines = g.logs.slice(from).map(l => l.text), at = lines.indexOf('パーティは逃げ出した！'), first = lines.indexOf('── 1ターン目 ──');
    assert.ok(!lines.slice(first, lines.indexOf('── 2ターン目 ──')).includes('逃げ出そうとしたが、回り込まれた！'), `シード${s} 気づかれていないのに、逃げるのに失敗した`);
    if (at !== first + 1) { fought++; continue; }
    left++;
    assert.equal(at, lines.length - 1, `シード${s} 引き返したのに、戦闘が続いた`);
  }
  assert.ok(left >= 5 && fought >= 5, `引き返した${left}回・戦った${fought}回では、確かめるのに足りない`);
});

test('もとの決まり：〈魔導の結界〉は、軽減が5ポイント以上増えるときだけ重ねる', () => byRules(() => {
  const casts = (ward) => {
    const g = partyAt(1, 25, 9);
    const B = { groups: [makeGroup(MONSTERS.greaterdemon, 3)], round: 3, partyAC: 0, baseAC: 0, ward,
      boss: true, noRun: true, aliveAtStart: g.party.map(c => c.id) };
    return [...chooseActions(g, B).values()].filter(a => a.spell === 'kekkai').length;
  };
  assert.equal(casts(0), 1, '結界がないのに張らない');
  assert.equal(casts(0.22), 1, '1回張っただけで、重ねるのをやめた');
  assert.equal(casts(0.35), 1, 'ちょうど5ポイント増えるのに、重ねない');
  assert.equal(casts(0.38), 0, '2ポイントしか増えないのに、重ねた');
  assert.equal(casts(0.4), 0, '上限に届いているのに、重ねた');
}));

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

test('レベルを下げられたログには、下がる前と後のLvを出し、Lv1で下がらないときは出さない', () => {
  const drains = (level) => {
    let n = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { g, grp } = duel(seed, 'wraith', 99999, (g) => { for (const c of g.party) c.level = level; });
      const lv = new Map(g.party.map(c => [c.name, c.level]));
      const it = battle(g, [grp], { noRun: true });
      let from = g.logs.length;
      while (!it.next().done && g.battle.round <= 3) {
        for (const l of g.logs.slice(from)) {
          const text = [l].flat().map(x => x?.text ?? x).find(x => typeof x === 'string' && x.includes('レベルを')) ?? '';
          const m = /^(.+)はレベルを下げられた！（Lv(\d+)→(\d+)）$/.exec(text);
          if (!m) continue;
          assert.equal(+m[2], lv.get(m[1]));
          assert.equal(+m[3], +m[2] - 1);
          lv.set(m[1], +m[3]); n++;
        }
        from = g.logs.length;
      }
      for (const c of g.party) assert.equal(c.level, lv.get(c.name), `${c.name}の下がったレベルがログに出ていない`);
    }
    return n;
  };
  assert.ok(drains(18) > 0);
  assert.equal(drains(1), 0);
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
        cast = /は魔Lv2〈氷の刃〉を唱えた/.test(text);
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

test('<亡者祓い>は、不死の魔物の呪文無効と、命を奪う呪文への抵抗を受け、基本成功率は55%', () => {
  assert.equal(statusChance('harai', 13, 13), 0.55);
  // 術者のLvを十分に上げて成功率を上限の95%にそろえ、無効率の違いだけを見る
  const rate = (mon) => {
    let tried = 0, killed = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const g = partyAt(seed, 30, 1), c = g.party[0];
      for (const x of g.party) { x.spells = []; x.stats.agi = 1; x.hp = x.maxhp = 9999; }
      c.spells = ['harai']; c.stats.agi = 40; for (const k in c.mp) c.mp[k].fill(9);
      const grp = makeGroup(mon, 5), log = g.log; let first = true;
      g.log = function (text, ...rest) {
        const m = /(\d+)体が塵と消えた|5体には効かなかった/.exec(text);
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
  assert.equal(killResist(lich), 0.3);   // Lv15×2%。無効がなければ 95%×70% ＝ 約67%
  assert.ok(plain.rate > 0.58 && plain.rate < 0.76, `無効のない相手への成功率がおかしい ${plain.rate}`);
  assert.ok(half.rate < 0.45 && half.rate > 0.22, `無効率が効いていない ${half.rate}`);
});

test('逃げる特性の魔物は、格差があると、無傷でも自分の番に1体ずつ逃げ出す', () => {
  // 4体と60回戦い、最初のターンに無傷のまま動いた魔物の数と、そのうち逃げ出した数を数える
  const many = (level, id, opts) => {
    const out = { turns: 0, fled: 0 };
    for (let seed = 1; seed <= 60; seed++) {
      const g = partyAt(seed, level, 1);
      const G = makeGroup(MONSTERS[id], 4);
      let round = 0;
      g.onLog = (x, cls, fx) => {
        if (cls === 'turn') round++;
        if (round !== 1) return;
        const away = x === `${G.mon.name}は逃げ出した。`;
        if (away) out.fled++;
        if (away || (fx?.a?.g === G && /を攻撃/.test(x))) out.turns++;
      };
      // 打撃で傷つくと負傷の判定と区別できないので、一撃で倒れるか無傷かのどちらかになるようにする
      for (const u of G.units) u.hp = u.max = 1;
      fight(g, [G], opts);
    }
    return out;
  };
  const lv = MONSTERS.imp.lv;
  for (const opts of [undefined, { lair: true }]) {
    const { turns, fled } = many(lv + 6, 'imp', opts);
    assert.ok(turns > 40 && fled / turns > 0.15 && fled / turns < 0.45, `逃げた割合が偏っている：${fled}/${turns}`);
  }
  assert.equal(many(lv + 5, 'imp').fled, 0, '格差が足りないのに、無傷で逃げた');
  assert.equal(many(lv + 6, 'slime').fled, 0, '逃げる特性のない魔物が逃げた');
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

test('〈石化の瘴気〉は敵を倒さず、動けなくする。石化した敵を倒したときに経験値が入る', () => forcing('ishikure', () => {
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
}));

test('魔物の僧侶は、普通の回復呪文で別の群れも治す。麻痺は〈解縛の祈り〉、石化は〈生命の恩寵〉を使える魔物だけ', () => {
  // 後ろの群れの僧侶が、前のタイタンを治すか（自然に解けないよう、回数は大きくしておく）
  const cured = (priest, kind) => {
    let n = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = partyAt(seed, 20, 9);
      for (const c of g.party) { c.spells = []; c.stats.str = 1; c.equip.weapon = null; c.hp = c.maxhp = 99999; }
      const front = makeGroup(MONSTERS.titan, 1), back = makeGroup(priest, 2), t = front.units[0];
      for (const u of [t, ...back.units]) u.hp = u.max = 99999;
      if (kind === 'hp') t.hp = 50000; else t[kind] = 1000;
      const it = battle(g, [front, back], { noRun: true });
      for (let i = 0; i < 300 && !it.next().done; i++) if (kind === 'hp' ? t.hp === t.max : !t[kind]) { n++; break; }
    }
    return n;
  };
  assert.ok(cured(MONSTERS.cultist, 'paralyzed') >= 10);       // 僧侶の呪文レベル4
  assert.equal(cured(MONSTERS.cultist, 'stoned'), 0);
  assert.ok(cured(MONSTERS.necromancer, 'stoned') >= 10);      // 6
  assert.ok(cured(MONSTERS.highpriest, 'stoned') >= 10);       // 7
  assert.ok(cured(MONSTERS.highpriest, 'hp') >= 10);
  assert.equal(cured(MONSTERS.acolyte, 'paralyzed'), 0);       // 1
});

test('前の3人が全員倒れたターンは、魔物の打撃が後列に届かない。隊列を組み直した次のターンからは届く', () => {
  let sameTurn = 0, nextTurn = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = partyAt(seed, 20, 9);
    for (const c of g.party) { c.spells = []; c.stats.str = 1; c.equip.weapon = null; c.hp = c.maxhp = 99999; }
    const front = g.party.slice(0, 3), back = g.party.slice(3);
    for (const c of front) c.hp = 1;
    const titans = makeGroup(MONSTERS.titan, 6);   // 打撃しかしない魔物
    for (const u of titans.units) u.hp = u.max = 99999;
    const hurt = () => back.some(c => c.hp < c.maxhp);
    const it = battle(g, [titans], { noRun: true });
    let fell = 0;   // 前の3人が全員倒れたターン
    for (let i = 0; i < 1000 && !it.next().done; i++) {
      if (!fell && !front.some(isAlive)) fell = g.battle.round;
      if (!hurt()) continue;
      if (!fell || g.battle.round === fell) sameTurn++; else nextTurn++;
      break;
    }
  }
  assert.equal(sameTurn, 0);
  assert.ok(nextTurn >= 15, `${nextTurn}`);
});

test('魔物の〈癒しの風〉は、傷の深い仲間がいる群れを、別の群れでもまとめて癒やす', () => {
  let n = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = partyAt(seed, 20, 9);
    for (const c of g.party) { c.spells = []; c.stats.str = 1; c.equip.weapon = null; c.hp = c.maxhp = 99999; }
    const front = makeGroup(MONSTERS.titan, 2), back = makeGroup(MONSTERS.highpriest, 2);
    for (const u of [...front.units, ...back.units]) u.hp = u.max = 99999;
    const it = battle(g, [front, back], { noRun: true });
    for (let i = 0; i < 300; i++) {
      for (const u of front.units) u.hp = 50000;
      if (it.next().done) break;
      if (front.units.every(u => u.hp > 50000)) { n++; break; }   // 1回の呪文で2体とも回復した
    }
  }
  assert.ok(n >= 10, `${n}`);
});

test('冒険者の〈生命の恩寵〉は、野営で石化も治す。〈解縛の祈り〉は石化を治さない', () => {
  const g = partyAt(1, 20, 9);
  const [t, caster] = g.party;
  for (const c of g.party) { c.spells = []; c.mp.priest = c.mp.priest.map(() => 0); c.mp.mage = c.mp.mage.map(() => 0); }
  t.status = 'stoned';
  caster.spells = ['hogushi']; caster.mp.priest[2] = 5;
  assert.equal(campPlan(g), null);
  caster.spells = ['hogushi', 'kaifuku']; caster.mp.priest[5] = 5;
  const [who, sp, target] = campPlan(g);
  assert.deepEqual([who, sp.id, target], [caster, 'kaifuku', t]);
  g.healOne(SPELL_BY_ID.hogushi, t);
  assert.equal(t.status, 'stoned');
  g.healOne(sp, t);
  assert.equal(t.status, 'ok');
});

test('カオスビーストの打撃は冒険者を石化させ、石化した仲間を続けて麻痺させない', () => {
  let stoned = 0, paralyzed = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = partyAt(seed, 12, 9);
    for (const c of g.party) { c.spells = []; c.stats.str = 1; c.equip.weapon = null; c.hp = c.maxhp = 99999; }
    const beast = makeGroup(MONSTERS.chaosbeast, 2);
    for (const u of beast.units) u.hp = u.max = 99999;
    const it = battle(g, [beast], { noRun: true });
    for (let i = 0; i < 150; i++) {
      const before = new Map(g.party.map(c => [c, c.status]));
      if (it.next().done) break;
      for (const c of g.party) {
        if (c.status === 'stoned' && before.get(c) !== 'stoned') stoned++;
        if (c.status === 'paralyzed' && before.get(c) !== 'paralyzed') { paralyzed++; assert.notEqual(before.get(c), 'stoned'); }
      }
    }
  }
  assert.ok(stoned >= 10 && paralyzed >= 5, `石化${stoned} 麻痺${paralyzed}`);
});

test('罠〈術者殺し〉は、呪文を使う仲間だけを麻痺か石化させる。石化した仲間は石化のまま', () => {
  let stoned = 0, paralyzed = 0, sprung = 0;
  for (let seed = 1; seed <= 1500; seed++) {
    const g = partyAt(seed, 8, 6);
    g.settings.chest = 'always';
    for (const c of g.party) { c.hp = c.maxhp = 9999; c.stats.luk = 3; }
    const caster = (c) => maxSlots(c).mage[0] || maxSlots(c).priest[0];
    const already = g.party.filter(caster)[0];
    already.status = 'stoned';
    const logged = [], log = g.log.bind(g);
    g.log = (t, ...a) => { logged.push(t); return log(t, ...a); };
    for (const _ of g.chest(true)) if (logged.some(t => t.includes('罠「警報」'))) break;
    if (!logged.some(t => t.includes('罠「術者殺し」が作動した'))) continue;
    sprung++;
    assert.equal(already.status, 'stoned');
    for (const c of g.party) {
      if (c === already) continue;
      if (c.status === 'stoned') stoned++;
      if (c.status === 'paralyzed') paralyzed++;
      if (!caster(c)) assert.equal(c.status, 'ok');
    }
  }
  assert.ok(stoned >= 5 && paralyzed >= 5, `作動${sprung} 石化${stoned} 麻痺${paralyzed}`);
});

test('〈生命の収奪〉は、敵が唱えても味方が唱えても、HPを1〜8だけ残して吸い取る', () => {
  // 冒険者は〈生命の収奪〉だけを覚え、敵は邪教の大神官が唱える
  let ours = 0, theirs = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = partyAt(seed, 20, 9);
    for (const c of g.party) { c.stats.str = 1; c.equip.weapon = null; c.spells = ['suitori']; c.hp = 400; c.maxhp = 1000; }
    const priest = makeGroup(MONSTERS.highpriest, 1), titan = makeGroup(MONSTERS.titan, 1);
    for (const u of [...priest.units, ...titan.units]) u.hp = u.max = 1000;
    const logs = [], log = g.log.bind(g);
    g.log = (t, ...a) => { logs.push(t); return log(t, ...a); };
    const it = battle(g, [titan, priest], { noRun: true });
    for (let i = 0; i < 200; i++) {
      const units = [...priest.units, ...titan.units].map(u => [u, u.hp]), party = g.party.map(c => [c, c.hp]);
      const from = logs.length;
      if (it.next().done) break;
      const m = logs.slice(from).join('').match(/生命力を(\d+)吸い取った/);
      if (m && +m[1]) { ours++; const [, was] = units.find(([u, h]) => h - u.hp === +m[1]); assert.ok(was - +m[1] >= 1 && was - +m[1] <= 8, `${was}から${m[1]}`); }
      if (logs.slice(0, from).at(-1)?.includes('大神官は僧Lv6〈生命の収奪〉')) {
        const hit = party.find(([c, h]) => c.hp < h);
        if (hit) { theirs++; assert.ok(hit[0].hp >= 1 && hit[0].hp <= 8, `${hit[1]}から${hit[0].hp}`); }
      }
    }
  }
  assert.ok(ours >= 5 && theirs >= 5, `味方${ours} 敵${theirs}`);
});

test('ゾンビ・ワーウルフ・ヴァンパイア・グレーターデーモンの打撃は、冒険者を麻痺させる', () => {
  for (const id of ['zombie', 'werewolf', 'vampire', 'greaterdemon']) {
    let n = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = partyAt(seed, 8, 9);
      for (const c of g.party) { c.spells = []; c.stats.str = 1; c.equip.weapon = null; c.hp = c.maxhp = 99999; }
      const group = makeGroup(MONSTERS[id], 1);
      group.units[0].hp = group.units[0].max = 99999;
      const it = battle(g, [group], { noRun: true });
      for (let i = 0; i < 150 && !it.next().done; i++) if (g.party.some(c => c.status === 'paralyzed')) { n++; break; }
    }
    assert.ok(n >= 5, `${id} ${n}`);
  }
});

// 魔物1体と戦わせ、「何かをした直後の行」に石化の知らせが出た戦闘の数を数える
function stonedAfter(m, trigger, setup = () => {}) {
  let n = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = partyAt(seed, 8, 9);
    for (const c of g.party) { c.spells = []; c.stats.str = 1; c.equip.weapon = null; c.hp = c.maxhp = 99999; }
    setup(g);
    const group = makeGroup(m, 1);
    group.units[0].hp = group.units[0].max = 9999;
    const lines = [], log = g.log.bind(g);
    g.log = (t, ...a) => { lines.push(t); log(t, ...a); };
    const it = battle(g, [group], { noRun: true });
    for (let i = 0; i < 300 && !it.next().done; i++) if (g.party.every(c => c.status === 'stoned')) break;
    let from = '';
    for (const t of lines) {
      if (t.startsWith(m.name)) from = t;
      if (t.endsWith('は石になった。') && from.includes(trigger)) { n++; break; }
    }
  }
  return n;
}

test('息で石化させる魔物は、息を浴びた冒険者を石化させ、自分には石化の呪文が効かない', () => {
  const list = Object.values(MONSTERS).filter(m => m.flags.breathStone);
  assert.deepEqual(list.map(m => m.name).sort(), ['カオスビースト', 'コカトリス', 'バジリスク'].sort());
  for (const m of list) {
    assert.ok(m.flags.noStone, m.name);
    const n = stonedAfter(m, '息を吐きかけた');
    assert.ok(n >= 5, `${m.name} ${n}`);
  }
  // 石化の性質を持たない息では石化しない
  assert.equal(stonedAfter(MONSTERS.colossus, '息を吐きかけた'), 0);
});

test('メデューサは〈石化の瘴気〉を唱え、冒険者を石化させる', () => {
  const n = stonedAfter(MONSTERS.gorgon, '〈石化の瘴気〉を唱えた');
  assert.ok(n >= 3, String(n));
  // ほかの魔物は、使えるレベルが足りていても〈石化の瘴気〉を唱えない
  assert.deepEqual(Object.values(MONSTERS).filter(m => m.addSpells.includes('ishikure')).map(m => m.id), ['gorgon']);
});

test('打撃で石化させる魔物は、どれも冒険者を石化させ、自分には石化の呪文が効かない', () => {
  const list = Object.values(MONSTERS).filter(m => m.flags.stone);
  assert.deepEqual(list.map(m => m.name).sort(), ['ガーゴイル', 'コカトリス', 'バジリスク', 'メデューサ'].sort());
  for (const m of list) {
    assert.ok(m.flags.noStone, m.name);
    let stoned = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = partyAt(seed, 8, 9);
      for (const c of g.party) { c.spells = []; c.stats.str = 1; c.equip.weapon = null; c.hp = c.maxhp = 99999; }
      const group = makeGroup(m, 1);
      group.units[0].hp = group.units[0].max = 99999;
      const it = battle(g, [group], { noRun: true });
      for (let i = 0; i < 150 && !it.next().done; i++) if (g.party.some(c => c.status === 'stoned')) { stoned++; break; }
    }
    assert.ok(stoned >= 5, `${m.name} ${stoned}`);
  }
});

test('〈石化の睨み〉は敵1体だけを石にし、石にならない敵には効かない', () => forcing('nirami', () => {
  const most = (m) => {
    let max = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = partyAt(seed, 12, 9);
      for (const x of g.party) { x.spells = []; x.hp = x.maxhp = 9999; }
      const c = g.party[5];
      c.spells = ['nirami']; for (const k in c.mp) c.mp[k].fill(0);
      c.mp.mage[1] = 1;
      const grp = makeGroup(m, 2);
      for (const u of grp.units) u.hp = u.max = 9999;
      const it = battle(g, [grp], { noRun: true });
      for (let i = 0; i < 200 && !it.next().done; i++) max = Math.max(max, grp.units.filter(u => u.stoned > 0).length);
    }
    return max;
  };
  assert.equal(most(MONSTERS.titan), 1);
  assert.equal(most(MONSTERS.basilisk), 0);
}));

test('魔術師呪文Lv2を使う魔物は〈石化の睨み〉を唱え、冒険者を1人ずつ石化させる', () => {
  assert.ok(stonedAfter(MONSTERS.sorcerer, '〈石化の睨み〉を唱えた') >= 3);
  assert.equal(stonedAfter(MONSTERS.apprentice, '〈石化の睨み〉を唱えた'), 0);
});

test('魔物の守りを崩す呪文は、1度の戦闘に1回だけパーティのACを上げ、怯えは戦闘が終わると消える', () => {
  const SP = { sorcerer: '惑わしの闇', necromancer: '恐怖の帳' };
  for (const [id, name] of Object.entries(SP)) {
    let casts = 0, scared = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = partyAt(seed, 8, 9), lines = [], log = g.log.bind(g);
      for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; }
      g.log = (t, ...a) => { lines.push(t); log(t, ...a); };
      const grp = makeGroup(MONSTERS[id], 1);
      grp.units[0].hp = grp.units[0].max = 300;
      const it = battle(g, [grp], { noRun: true });
      let low = 0;
      for (let i = 0; i < 600 && !it.next().done; i++) if (g.battle) { low = Math.min(low, g.battle.partyAC); if (g.party.some(c => c._afraid > 0)) scared++; }
      const n = lines.filter(t => /^パーティ(は闇に包まれた|に隙ができた)/.test(t)).length;
      assert.ok(n <= 1, `${n}回重なった`);
      assert.equal(low, n ? -3 : 0);
      if (!g.battle) assert.ok(g.party.every(c => !c._afraid));
      casts += lines.some(t => t.includes(`〈${name}〉を唱えた`));
    }
    assert.ok(casts >= 3, `${name} ${casts}`);
    assert.equal(scared > 0, name === '恐怖の帳');
  }
});

test('魔物の守りの呪文は1回の戦闘に1度までで、そのあと魔物全体に打撃が当たりにくくなる', () => {
  // 劣る行動も選ばせて、守りの呪文の前から、司祭だけでなくオークも殴るようにする
  const { cutoff } = UTILITY;
  UTILITY.cutoff = 0;
  try {
  let cast = 0;
  const swings = { before: [0, 0], after: [0, 0] };   // [振った行動の数, 外れた数]
  for (let seed = 1; seed <= 120; seed++) {
    const g = partyAt(seed, 6, 5);
    for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 9999; }
    const log = g.log;
    let n = 0;
    g.log = function (text, ...rest) {
      if (/〈守護の(祈り|祝福)〉を唱えた/.test(text)) n++;
      const m = /はオークを攻撃。(外れた)?/.exec(text);   // 唱えた司祭とは別の群れ
      if (m) { const k = swings[n ? 'after' : 'before']; k[0]++; if (m[1]) k[1]++; }
      return log.call(this, text, ...rest);
    };
    const orc = makeGroup(MONSTERS.orc, 4);
    for (const u of orc.units) u.hp = u.max = 300;
    fight(g, [orc, makeGroup(MONSTERS.cultist, 3)]);
    assert.ok(n <= 1, `シード${seed} 守りの呪文を${n}回唱えた`);
    cast += n;
  }
  assert.ok(cast >= 40, `守りの呪文がほとんど唱えられていない ${cast}`);
  const miss = ([a, b]) => b / a;
  assert.ok(miss(swings.after) > miss(swings.before), `守りの呪文のあとも、外れやすくなっていない ${JSON.stringify(swings)}`);
  } finally { UTILITY.cutoff = cutoff; }
});

test('魔術師呪文Lv5を使う魔物は〈静寂の帳〉を唱え、沈黙した冒険者は戦闘が終わると元に戻る', () => {
  const run = (id) => {
    let casts = 0, sealed = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = partyAt(seed, 8, 9), lines = [], log = g.log.bind(g);
      for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; }
      g.log = (t, ...a) => { lines.push(t); log(t, ...a); };
      const grp = makeGroup(MONSTERS[id], 1);
      grp.units[0].hp = grp.units[0].max = 300;
      const it = battle(g, [grp], { noRun: true });
      let hit = false;
      for (let i = 0; i < 600 && !it.next().done; i++) if (g.battle && g.party.some(c => c._silenced)) hit = true;
      if (!g.battle) assert.ok(g.party.every(c => !c._silenced));
      casts += lines.some(t => t.includes('〈静寂の帳〉を唱えた'));
      sealed += hit;
    }
    return { casts, sealed };
  };
  const mage5 = run('archmage'), mage4 = run('banshee');
  assert.ok(mage5.casts >= 3 && mage5.sealed >= 3, JSON.stringify(mage5));
  assert.equal(mage4.casts, 0);
});

test('即死の呪文を使う魔物は冒険者の命を奪い、〈死の宣告〉で倒れるのは1回に1人だけ', () => {
  // 呪文ごとに [唱えた回数, 倒れた人数, 1回で倒れた最大の人数]
  const count = (m, spell, luk = 0) => {
    let casts = 0, deaths = 0, most = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = partyAt(seed, 12, 9);
      for (const c of g.party) { c.spells = []; c.stats.str = 1; c.stats.luk = luk; c.equip = { weapon: null }; c.hp = c.maxhp = 99999; }
      const group = makeGroup(m, 1);
      group.units[0].hp = group.units[0].max = 9999;
      const log = g.log.bind(g);
      let on = false, n = 0;
      g.log = (t, ...a) => {
        if (t.startsWith(m.name)) { on = t.includes(`〈${spell}〉を唱えた`); n = 0; if (on) casts++; }
        else if (on && t.endsWith('は死んだ…')) { deaths++; most = Math.max(most, ++n); }
        log(t, ...a);
      };
      const it = battle(g, [group], { noRun: true });
      for (let i = 0; i < 300 && !it.next().done; i++);
      for (const c of g.party) if (c.status === 'dead') assert.equal(c.hp, 0);
    }
    return { casts, deaths, most };
  };
  const one = count(MONSTERS.darkpriest, '死の宣告');
  assert.ok(one.deaths > 0 && one.most === 1, JSON.stringify(one));
  // 冒険者の抵抗（運など）が高いほど助かりやすい
  const lucky = count(MONSTERS.darkpriest, '死の宣告', 70);
  assert.ok(lucky.deaths / lucky.casts < one.deaths / one.casts * 0.5, JSON.stringify([one, lucky]));
  for (const [m, spell] of [[MONSTERS.highpriest, '葬送の鐘'], [MONSTERS.lich, '死の風']]) {
    const r = count(m, spell);
    assert.ok(r.most >= 2, `${spell} ${JSON.stringify(r)}`);
  }
  // 使えるレベルが足りない魔物は唱えない
  assert.equal(count(MONSTERS.cultist, '死の宣告').casts, 0);
  assert.equal(count(MONSTERS.necromancer, '死の風').casts, 0);
});

test('魔物の呪文は、使えるいちばん上のレベルから50・30・20の重みで選ぶ', () => {
  const share = (id, B = {}) => {
    const pool = monsterSpells(MONSTERS[id], { groups: [], ...B }), sum = pool.reduce((s, sp) => s + sp.w, 0), out = {};
    for (const sp of pool) { const { school, lv } = SPELL_BY_ID[sp.id], k = sp.id === 'ishikure' ? 'miasma' : school + lv; out[k] = (out[k] || 0) + sp.w / sum * 100; }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Math.round(v * 10) / 10]));
  };
  assert.deepEqual(share('lich'), { mage5: 20, mage6: 30, mage7: 50 });
  assert.deepEqual(share('lich', { weakened: true }), { mage5: 20, mage6: 30, mage7: 50 });   // 〈恐怖の帳〉が外れても、レベルの割合は変わらない
  assert.deepEqual(share('sorcerer'), { mage1: 37.5, mage2: 62.5 });
  assert.deepEqual(share('apprentice'), { mage1: 100 });
  assert.deepEqual(share('necromancer'), { mage4: 10, mage5: 15, mage6: 25, priest4: 10, priest5: 15, priest6: 25 });
  const g = share('gorgon', { weakened: true });
  assert.deepEqual(g, { mage1: 28.6, mage3: 35.7, miasma: 35.7 });   // 守りを崩す呪文が外れるとLv2が空になり、Lv3とLv1の50：20で割り直す
});

test('〈魔導の結界〉は呪文と息のダメージを減らし、状態異常は防がない', () => {
  // 1体の敵と戦い、最初の1ターンに受けるダメージの合計と、麻痺・石化・沈黙の人数
  const run = (id, walls) => {
    let dmg = 0, ail = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const g = partyAt(seed, 8, 9);
      for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; c.level = 9; }   // Lv9：〈死の囁き〉はLv8以下にだけ効く
      const grp = makeGroup(MONSTERS[id], 1);
      grp.units[0].hp = grp.units[0].max = 5000;
      const it = battle(g, [grp], { noRun: true });
      it.next(); Object.assign(g.battle, walls);
      while (!it.next().done && g.battle && g.battle.round <= 1);
      dmg += g.party.reduce((s, c) => s + c.maxhp - c.hp, 0);
      ail += g.party.filter(c => c._silenced || c.status !== 'ok').length;
    }
    return { dmg, ail };
  };
  const ratio = (id, walls) => run(id, walls).dmg / run(id, {}).dmg;
  assert.ok(ratio('elderdragon', { ward: 0.9 }) < 0.5, '息を減らしていない');
  assert.ok(ratio('archmage', { ward: 0.9 }) < 0.5, '呪文を減らしていない');
  const ail = run('archmage', {}).ail;
  assert.ok(ail > 0);
  assert.equal(run('archmage', { ward: 0.9 }).ail, ail, '障壁が状態異常を防いでいる');
});

test('もとの決まり：自動戦闘は、息を吐く魔物と呪文を使う魔物に〈魔導の結界〉を1ターンに1回張る', () => byRules(() => {
  const walls = (id) => {
    const g = partyAt(1, 25, 9);
    const B = { groups: [makeGroup(MONSTERS[id], 3)], round: 1, partyAC: 0, baseAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
    return [...chooseActions(g, B).values()].map(a => a.spell).filter(s => s === 'kekkai');
  };
  assert.deepEqual(walls('poisondragon'), ['kekkai']);
  assert.deepEqual(walls('greaterdemon'), ['kekkai']);
  assert.deepEqual(walls('nightmare'), ['kekkai']);
}));

test('魔物ごとに足した呪文は唱え、外した呪文は唱えない。書いていない魔物は共通のリストのまま', () => {
  // 1体の守りの呪文と〈死の囁き〉は相手がいるときだけ候補に入るので、その魔物とLv1の冒険者がいる場面で見る
  const low = [{ hp: 1, status: 'ok', level: 1 }];
  const ids = (m) => monsterSpells(m, { groups: [makeGroup(m, 1)], monAC: 0, weakened: false }, low).map(sp => sp.id).sort();
  assert.deepEqual(ids(MONSTERS.gorgon), ['hirumi', 'homura', 'ishikure', 'nemuri', 'yamikumo']);
  assert.deepEqual(ids(MONSTERS.magician), ['hibana', 'hirumi', 'homura', 'kagemi', 'katame', 'nemuri', 'nirami', 'tsurara', 'yamikumo']);
  // 「+」に書けるのは foe が named の呪文、「-」に書けるのは、その魔物が唱えるはずだった common の呪文だけ
  for (const m of Object.values(MONSTERS)) {
    const common = ids({ ...m, addSpells: [], banSpells: [] });
    for (const id of m.addSpells) assert.ok(SPELL_BY_ID[id]?.foe === 'named' && m.flags[SPELL_BY_ID[id].school], `${m.name} +${id}：魔物が使わない呪文か、共通の呪文か、使えない系統`);
    for (const id of m.banSpells) assert.ok(common.includes(id) || (SPELL_BY_ID[id]?.foe === 'common' && MON_ACT[id].cures), `${m.name} -${id}：もともと唱えない呪文`);
  }
  assert.ok(Object.values(MONSTERS).some(m => m.addSpells.length));
});

test('どの呪文にも魔物の使い方の印があり、使う呪文にだけ、魔物が唱えたときの働きがある', () => {
  for (const s of SPELLS) {
    assert.ok(['common', 'named', 'none'].includes(s.foe), `${s.name} ${s.foe}`);
    assert.equal(!!MON_ACT[s.id], s.foe !== 'none', s.name);
  }
  // 「指定した魔物だけ」の呪文は、誰かに書いてある
  for (const s of SPELLS.filter(s => s.foe === 'named')) assert.ok(Object.values(MONSTERS).some(m => m.addSpells.includes(s.id)), s.name);
});

test('〈魔力の衣〉は自分、〈魔力の盾〉は仲間1体の守りを、前の2グループの1体に1度だけ固める', () => {
  const ids = (id, B, u) => monsterSpells(MONSTERS[id], B, [], u).map(sp => sp.id);
  const B = { groups: [makeGroup(MONSTERS.orc, 1), makeGroup(MONSTERS.sorcerer, 1), makeGroup(MONSTERS.sorcerer, 1)] };
  const [front, mid, back] = B.groups.map(g => g.units[0]);
  assert.ok(ids('sorcerer', B, mid).includes('kagemi') && ids('sorcerer', B, mid).includes('katame'));
  assert.ok(!ids('sorcerer', B, back).includes('kagemi') && ids('sorcerer', B, back).includes('katame'));   // 後ろの魔物は、自分には打撃が届かない
  mid.acBuff = 3;
  assert.ok(!ids('sorcerer', B, mid).includes('kagemi') && ids('sorcerer', B, mid).includes('katame'));
  front.acBuff = 3;
  assert.ok(!ids('sorcerer', B, back).includes('katame'));
  // 実際の戦闘でも、1体のACは3までしか下がらない
  let cast = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = partyAt(seed, 5, 3);
    for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; c.equip = { weapon: null }; }
    const grp = makeGroup(MONSTERS.sorcerer, 2);
    for (const u of grp.units) u.hp = u.max = 300;
    const it = battle(g, [grp], { noRun: true });
    for (let i = 0; i < 200 && !it.next().done; i++);
    for (const u of grp.units) { assert.ok([undefined, 3].includes(u.acBuff)); if (u.acBuff) cast++; }
  }
  assert.ok(cast > 0);
});

test('〈死の囁き〉はLv8以下の冒険者だけの命を奪い、いなければ唱えない', () => {
  const ids = (party) => monsterSpells(MONSTERS.archmage, { groups: [] }, party).map(sp => sp.id);
  const g = partyAt(1, 9, 8);
  assert.ok(!ids(g.party).includes('shinigami'));
  g.party[4].level = 8;
  assert.ok(ids(g.party).includes('shinigami'));
  g.party[4].status = 'dead'; g.party[4].hp = 0;
  assert.ok(!ids(g.party).includes('shinigami'));
  let low = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const g = partyAt(seed, 12, 8), weak = g.party[4];
    weak.level = 6;
    for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; }
    const log = g.log.bind(g);
    let on = false;
    g.log = (t, ...a) => {
      if (/を唱えた。$/.test(t)) on = t.includes('〈死の囁き〉');
      else if (on && t.endsWith('は死んだ…')) { assert.equal(t, `${weak.name}は死んだ…`); low++; on = false; }
      log(t, ...a);
    };
    const grp = makeGroup(MONSTERS.archmage, 1); grp.units[0].hp = grp.units[0].max = 9999;
    const it = battle(g, [grp], { noRun: true });
    for (let i = 0; i < 100 && !it.next().done; i++);
  }
  assert.ok(low > 0);
});

test('魔物の〈災厄の嵐〉は、眠り・麻痺・沈黙・恐怖・石化のどれかを冒険者にかける', () => {
  const seen = new Set();
  const DID = ['眠りに落ちた', '麻痺した', '声が出なくなった', '恐怖した', '石になった'];
  for (let seed = 1; seed <= 40; seed++) {
    const g = partyAt(seed, 12, 9);
    for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; }
    const log = g.log.bind(g);
    let on = false;
    g.log = (t, ...a) => { if (t.startsWith('リッチ')) on = t.includes('〈災厄の嵐〉'); else if (on) for (const d of DID) if (t.includes(d)) seen.add(d); log(t, ...a); };
    const grp = makeGroup(MONSTERS.lich, 1); grp.units[0].hp = grp.units[0].max = 9999;
    const it = battle(g, [grp], { noRun: true });
    for (let i = 0; i < 100 && !it.next().done; i++);
  }
  assert.equal(seen.size, 5, [...seen].join());
});

test('自動戦闘は、同じターンに〈魔力の盾〉を同じ仲間へ重ねず、〈魔力の衣〉を選んだ仲間にもかけない', () => {
  // 守りの呪文だけを覚えた仲間が、打撃の強い群れと戦う1ターン目
  const plan = (front, back, seed) => {
    const g = partyAt(seed, 12, 6);
    g.party.forEach((c, i) => { c.spells = i < front ? ['kagemi'] : i >= 6 - back ? ['katame'] : []; c.mp.mage = c.mp.mage.map(() => 9); c.hp = c.maxhp; });
    const B = { groups: [makeGroup(MONSTERS.minotaur, 3)], round: 1, partyAC: 0, baseAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
    const acts = [...chooseActions(g, B)];
    return { robes: acts.filter(([, a]) => a.spell === 'kagemi').map(([c]) => c), shields: acts.filter(([, a]) => a.spell === 'katame').map(([, a]) => a.target) };
  };
  let shields = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const two = plan(0, 2, seed), mixed = plan(1, 2, seed);
    shields += two.shields.length;
    assert.equal(new Set(two.shields).size, two.shields.length, '同じ仲間に重ねている');
    assert.ok(!mixed.shields.some(t => mixed.robes.includes(t)), '〈魔力の衣〉と重ねている');
  }
  assert.ok(shields >= 10, `盾を${shields}回しか使わず、確かめるのに足りない`);
});

test('前列の仲間は、打撃の見込みが高いほど、〈石化の睨み〉より打撃を選びやすい', () => {
  const g = partyAt(1, 15, 9);
  const c = g.party[0];
  const B = { monAC: 0, resistCut: 0 };
  const p = (hp, half = false) => {
    const grp = makeGroup(MONSTERS.titan, 1);
    grp.mon = { ...grp.mon, flags: { ...grp.mon.flags, physHalf: half } };
    grp.units[0].hp = hp;
    return strikeChance(B, c, grp, grp.units, SPELL_BY_ID.nirami);
  };
  assert.ok(p(10) > p(100) && p(100) > p(400), '残りHPが多いほど、打撃を選びにくい');
  assert.ok(p(100) > p(100, true), '打撃が半減する相手には、打撃を選びにくい');
  assert.ok(p(400, true) > 0 && p(10) < 1, 'どちらの行動も残る');
});

test('もとの決まり：〈石化の睨み〉を選ぶ場面で、前列は打撃と睨みの両方を使い、後列は睨みだけを使う', () => {
  UTILITY.on = false;
  try {
  // 前列が打撃を選ぶ見込みは1回4%ほどなので、まず外れない回数だけ試す
  const seen = { front: new Set(), back: new Set() };
  for (let seed = 1; seed <= 200; seed++) {
    const g = partyAt(seed, 15, 9);
    for (const c of g.party) { c.mp.mage = c.mp.mage.map(() => 9); c.hp = c.maxhp; }
    const at = i => {
      g.party.forEach((c, j) => { c.spells = j === i ? ['nirami'] : []; });
      const titans = makeGroup(MONSTERS.titan, 2);
      for (const u of titans.units) u.hp = u.max = 117;
      const B = { groups: [titans], round: 4, partyAC: 0, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
      const a = chooseActions(g, B).get(g.party[i]);
      return a.type === 'spell' ? a.spell : a.type;
    };
    seen.front.add(at(0)); seen.back.add(at(5));
  }
  assert.deepEqual([...seen.front].sort(), ['fight', 'nirami']);
  assert.deepEqual([...seen.back], ['nirami']);
  } finally { UTILITY.on = true; }
});

test('有用度が、いちばん良い行動の半分に届かない行動は選ばない（揺らぎは、残った行動の中だけで働く）', () => {
  let n = 0, second = 0;
  UTILITY.probe = (c, cands, pick) => {
    const best = Math.max(...cands.map(a => a.v));
    if (best > 0) { n++; second += pick.v < best; assert.ok(pick.v >= best * 0.5, `最良${best}に対して${pick.v}`); }
  };
  try {
    for (let seed = 1; seed <= 15; seed++) fight(partyAt(seed, 16, 9), [makeGroup(MONSTERS.deathknight, 3), makeGroup(MONSTERS.lich, 1)]);
  } finally { delete UTILITY.probe; }
  assert.ok(n > 100 && second > 10, `行動${n}回のうち、最良でない手は${second}回`);
});

test('魔物を硬くしても、経験値と、無傷の魔物の息の威力は、もとの表のまま。迷宮の主は硬くしない', () => {
  const mean = (d) => d[0] * (d[1] + 1) / 2 + d[2];
  const { deathknight: k, ironhound: h, abysslord: b } = MONSTERS;
  assert.deepEqual([k.hp, k.ac, k.exp], [[20, 8, 0], -11, 8290]);   // もとは 12d8・AC-3
  assert.ok(Math.abs(mean(h.hp) * h.breathShare - 3 * 3.5 / 2) < 1e-9);   // もとは 3d6
  assert.deepEqual([b.hp, b.ac, b.breathShare], [[45, 10, 80], -6, 1 / 4]);
});

// 有用度で選ぶ（src/utility.js）：仲間 who だけが spells を使えるときの、1ターンの行動。30シード分
function picks(mon, n, spells, who, { hp = null, level = 15, tweak = () => {} } = {}) {
  const out = [];
  for (let seed = 1; seed <= 30; seed++) {
    const g = partyAt(seed, level, 9);
    g.party.forEach((c, j) => { c.spells = who.includes(j) ? spells : []; c.mp.mage.fill(9); c.mp.priest.fill(9); c.hp = c.maxhp; });
    const grp = makeGroup(MONSTERS[mon], n);
    if (hp) for (const u of grp.units) u.hp = u.max = hp;
    tweak(grp);
    const B = { groups: [grp], round: 4, partyAC: 0, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
    const acts = chooseActions(g, B);
    out.push(who.map(j => { const a = acts.get(g.party[j]); return a.spell || a.type; }));
  }
  return out;
}
const count = (rows, id) => rows.flat().filter(x => x === id).length;

test('有用度：弱い敵には呪文を節約し、手ごわい群れには攻撃呪文を使う', () => {
  assert.ok(count(picks('rat', 2, ['metsubou'], [5]), 'metsubou') <= 3);
  assert.ok(count(picks('greaterdemon', 4, ['metsubou'], [5], { tweak: g => { g.mon = { ...g.mon, flags: { ...g.mon.flags, resist: 0 } }; } }), 'metsubou') >= 27);
});

test('有用度：効かない相手には、その呪文を選ばない', () => {
  assert.equal(count(picks('basilisk', 2, ['nirami', 'ishikure'], [5]), 'nirami') + count(picks('basilisk', 2, ['nirami', 'ishikure'], [5]), 'ishikure'), 0);
  assert.equal(count(picks('titan', 2, ['harai', 'akumabarai', 'joubutsu'], [5]).map(r => r.filter(x => x !== 'parry')), 'harai'), 0);
});

test('有用度：先に決めた仲間の行動を差し引くので、同じ1体への即死の呪文が重なりにくい', () => {
  let apart = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const g = partyAt(seed, 30, 9);   // Lvの差で、即死の成功率を上限近くにそろえる
    g.party.forEach((c, j) => { c.spells = j >= 4 ? ['inochitori'] : []; c.mp.priest.fill(9); c.hp = c.maxhp; });
    const mon = { ...MONSTERS.elderdragon, flags: { ...MONSTERS.elderdragon.flags, resist: 0 } };
    const B = { groups: [makeGroup(mon, 1), makeGroup(mon, 1)], round: 4, partyAC: 0, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
    const acts = chooseActions(g, B);
    if (acts.get(g.party[4]).target !== acts.get(g.party[5]).target) apart++;
  }
  assert.ok(apart >= 27, `${apart}`);
});

test('有用度：深手の仲間は癒やし、無傷の仲間には回復を使わない。結界は、軽減が5ポイント以上増えるときだけ重ねる', () => {
  const run = (seed, spell, tweak) => {
    const g = partyAt(seed, 15, 9);
    g.party.forEach((c, j) => { c.spells = j === 5 ? [spell] : []; c.mp.mage.fill(9); c.mp.priest.fill(9); c.hp = c.maxhp; });
    const B = { groups: [makeGroup(MONSTERS.poisondragon, 2)], round: 1, partyAC: 0, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
    tweak(g, B);
    return chooseActions(g, B).get(g.party[5]);
  };
  let healed = 0, waste = 0, wall = 0;
  for (let s = 1; s <= 30; s++) {
    const a = run(s, 'ooiyashi', g => { g.party[1].hp = Math.ceil(g.party[1].maxhp * 0.2); });
    if (a.spell === 'ooiyashi') { healed++; assert.equal(a.target.hp < a.target.maxhp * 0.5, true); }
    if (run(s, 'ooiyashi', () => {}).spell) waste++;
    if (run(s, 'kekkai', () => {}).spell) wall++;
    assert.notEqual(run(s, 'kekkai', (g, B) => { B.ward = 0.38; }).spell, 'kekkai');
  }
  assert.ok(healed >= 25, `${healed}`);
  assert.equal(waste, 0);
  assert.ok(wall >= 10, `${wall}`);
});

test('有用度：揺らぎが大きいほど、同じ場面での行動が散らばる', () => {
  const kinds = (swing) => {
    const keep = UTILITY.swing; UTILITY.swing = swing;
    try { return new Set(picks('troll', 4, ['homura', 'hyouga', 'raimei', 'ishikure', 'shinigami'], [5]).flat()).size; } finally { UTILITY.swing = keep; }
  };
  assert.ok(kinds(0.5) > kinds(0.01));
});

// 呪文を持たないLv25のパーティと、HPが hp の魔物2体（prep で手を加える）
const duel = (seed, id, hp, prep = () => {}) => {
  const g = partyAt(seed, 25, 9);
  g.party.forEach((c, j) => { c.spells = []; c.hp = c.maxhp = 99999; if (j < 3) c.equip.weapon = null; });
  const grp = makeGroup(MONSTERS[id], 2);
  for (const u of grp.units) u.hp = u.max = hp;
  prep(g, grp);
  return { g, grp };
};

test('石化した敵への打撃は、半減しない', () => {
  const dealt = (stoned) => {
    let sum = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const { g, grp } = duel(seed, 'ogre', 99999, (g, grp) => { for (const u of grp.units) if (stoned) u.stoned = 99; });
      const it = battle(g, [grp], { noRun: true });
      while (!it.next().done && g.battle.round <= 1);
      sum += grp.units.reduce((s, u) => s + 99999 - u.hp, 0);
    }
    return sum;
  };
  assert.ok(dealt(true) >= dealt(false) * 0.95);
});

test('怯えた者が与えるダメージは、敵も味方も半分になる', () => {
  const run = (who) => {
    let ours = 0, theirs = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const { g, grp } = duel(seed, 'ogre', 99999);
      const it = battle(g, [grp], { noRun: true });
      it.next();
      for (let i = 0; i < 400; i++) {
        if (who === 'foe') for (const u of grp.units) u.afraid = 9;
        if (who === 'party') for (const c of g.party) c._afraid = 9;
        if (it.next().done || g.battle.round > 3) break;
      }
      ours += grp.units.reduce((s, u) => s + 99999 - u.hp, 0);
      theirs += g.party.reduce((s, c) => s + 99999 - c.hp, 0);
    }
    return { ours, theirs };
  };
  // 半分の確率で動けず、動けてもダメージは半分：合わせて約4分の1
  const base = run(), foe = run('foe'), party = run('party');
  assert.ok(foe.theirs < base.theirs * 0.35 && foe.theirs > base.theirs * 0.15, `敵 ${foe.theirs / base.theirs}`);
  assert.ok(party.ours < base.ours * 0.35 && party.ours > base.ours * 0.15, `味方 ${party.ours / base.ours}`);
});

test('〈災厄の嵐〉は、大ダメージ・即死・状態異常から2つまでを、1体ごとに起こす。敵が唱えたときも同じ', () => {
  const dice = SPELL_BY_ID.midare.dice;
  let cast = 0, slain = 0, burnt = 0, ail = 0, both = 0;
  forcing('midare', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { g, grp } = duel(seed, 'ogre', 5000, g => g.party.forEach((c, j) => { c.spells = j === 5 ? ['midare'] : []; c.mp.mage.fill(9); }));
      const it = battle(g, [grp], { noRun: true });
      const said = () => g.logs.at(-1)?.text.includes('〈災厄の嵐〉を唱えた');
      for (let i = 0; i < 200 && !said() && !it.next().done; i++);
      if (!said()) continue;
      const bad = (u) => [u.asleep, u.paralyzed, u.silenced, u.afraid, u.stoned].map(x => +x || 0);
      const was = grp.units.map(u => [u.hp, bad(u)]);
      it.next();
      cast++;
      grp.units.forEach((u, i) => {
        if (was[i][0] <= 0) return;
        const d = was[i][0] - u.hp, now = bad(u), changed = now.filter((x, k) => x > was[i][1][k]).length;
        assert.ok(changed <= 2, `${changed}`);
        if (u.hp <= 0) { slain++; assert.equal(changed, 0); return; }
        if (d) { burnt++; assert.ok(d >= dice[0] * 0.5 && d <= dice[0] * dice[1] * 2, `${d}`); assert.ok(changed <= 1); }
        if (changed) ail++;
        if (changed && d) both++;
      });
    }
  });
  assert.ok(cast >= 40 && slain >= 5 && burnt >= 8 && ail > burnt && both > 0, `唱えた${cast} 即死${slain} ダメージ${burnt} 異常${ail} 両方${both}`);
  let hurt = 0, dead = 0, calm = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { g } = duel(seed, 'ogre', 5000);
    for (const c of g.party) c.hp = c.maxhp = 99999;
    const lich = makeGroup(MONSTERS.lich, 1); lich.units[0].hp = lich.units[0].max = 9999;
    const it = battle(g, [lich], { noRun: true });
    for (let i = 0; i < 100; i++) {
      const cast = g.logs.at(-1)?.text.startsWith('リッチは魔Lv7〈災厄の嵐〉'), was = g.party.map(c => [c.hp, c.status]);
      if (it.next().done) break;
      if (!cast) continue;
      const lost = g.party.filter((c, j) => c.status === 'dead' && was[j][1] !== 'dead').length, n = g.party.filter((c, j) => c.hp > 0 && c.hp < was[j][0]).length;
      dead += lost; if (n) hurt++; else if (!lost) calm++;
    }
  }
  assert.ok(hurt > 0 && dead > 0 && calm > 0, `ダメージあり${hurt} 即死${dead} なし${calm}`);
});

test('〈疾風の剣〉は、前列の仲間の攻撃回数を1だけ増やし、重ならず、戦闘が終わると消える', () => {
  const cast = SPELL_BY_ID.hayate;
  let hasted = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = partyAt(seed, 12, 8);
    g.party.forEach((c, i) => { c.spells = i < 3 ? [] : ['hayate']; c.mp.mage = c.mp.mage.map(() => 9); c.hp = c.maxhp = 9999; });
    const grp = makeGroup(MONSTERS.titan, 1);
    grp.units[0].hp = grp.units[0].max = 5000;
    forcing('hayate', () => {
      const it = battle(g, [grp], { noRun: true });
      for (let i = 0; i < 200 && !it.next().done; i++) {
        for (const c of g.party) { assert.ok([0, cast.amount].includes(c._haste), `攻撃回数の増え方がおかしい ${c._haste}`); if (c._haste) hasted++; }
      }
    });
  }
  assert.ok(hasted > 0);
  // 見込みの計算：平均ダメージは、攻撃回数が増えた分だけ増える
  const g = partyAt(1, 12, 8), c = g.party[0], grp = makeGroup(MONSTERS.titan, 1), B = { monAC: 0 };
  const n = numAttacks(c), before = meleeOdds(B, c, grp).mean;
  c._haste = 1;
  assert.ok(Math.abs(meleeOdds(B, c, grp).mean / before - (n + 1) / n) < 1e-9);
  const weak = makeGroup(MONSTERS.orc, 1);
  fight(g, [weak]);
  assert.ok(g.party.every(x => !x._haste), '戦闘のあとも残っている');
});

test('自動戦闘は、同じターンに〈疾風の剣〉を同じ仲間へ重ねず、前列にだけかける', () => {
  let casts = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const g = partyAt(seed, 12, 6);
    g.party.forEach((c, i) => { c.spells = i < 3 ? [] : ['hayate']; c.mp.mage = c.mp.mage.map(() => 9); c.hp = c.maxhp; });
    const B = { groups: [makeGroup(MONSTERS.minotaur, 3)], round: 1, partyAC: 0, baseAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
    const targets = [...chooseActions(g, B).values()].filter(a => a.spell === 'hayate').map(a => a.target);
    casts += targets.length;
    assert.equal(new Set(targets).size, targets.length, '同じ仲間に重ねている');
    assert.ok(targets.every(t => g.party.indexOf(t) < 3), '後列にかけている');
  }
  assert.ok(casts >= 10, `〈疾風の剣〉を${casts}回しか使わず、確かめるのに足りない`);
});

test('〈破魔の祈り〉は、敵の呪文への抵抗を4割減らし、2回唱えても重ならない', () => {
  const g = partyAt(1, 15, 10), m = MONSTERS.golem, cuts = [];
  for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; }
  const priest = g.party[5];
  priest.spells = ['yaburi']; priest.mp.priest.fill(9);
  const grp = makeGroup(m, 1); grp.units[0].hp = grp.units[0].max = 1e6;
  const log = g.log.bind(g);
  g.log = (t, ...r) => { if (/呪文抵抗力が弱まった（40%減）/.test(t)) cuts.push(resistRate(m, g.battle.resistCut)); return log(t, ...r); };
  const it = battle(g, [grp], { noRun: true });
  UTILITY.probe = (c, cands, pick) => c === priest ? { ...pick, act: { type: 'spell', spell: 'yaburi' } } : pick;
  try { while (!it.next().done && g.battle && g.battle.round <= 12 && cuts.length < 2); } finally { UTILITY.probe = null; }
  assert.equal(resistRate(m), 0.5);
  assert.equal(cuts.length, 2);
  for (const r of cuts) assert.ok(Math.abs(r - 0.3) < 1e-9, `${r}`);
});

test('全体に効く呪文で倒れた魔物は、それを伝えるログの行が出るまで画面に残り、その行と同時に消える', () => {
  for (const spell of ['metsubou', 'shinokaze', 'midare']) forcing(spell, () => {
    let split = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = partyAt(seed, 30, 8), queue = [];
      g.onLog = (x, cls, fx) => queue.push([x, fx]);
      const groups = ['kobold', 'orc', 'zombie'].map(id => makeGroup(MONSTERS[id], 4));
      const shown = () => { const untold = untoldUnits(queue.map(([, fx]) => fx)); return groups.map(x => shownUnits(x, untold).length); };
      let now = shown();
      // 画面と同じように、1手ごとに、たまったログを1行ずつ出す
      for (const it = battle(g, groups); !it.next().done;) {
        let falls = 0;
        const many = queue.filter(([x]) => /倒した！|の命を奪った/.test(x)).length > 1;
        while (queue.length) {
          const [x] = queue.shift(), next = shown();
          if (many) {
            const n = Number(/(\d+)体(?:を倒した！|の命を奪った)/.exec(x)?.[1] ?? (/倒した！|の命を奪った/.test(x) ? 1 : 0));
            assert.equal(now.reduce((a, b) => a + b, 0) - next.reduce((a, b) => a + b, 0), n, `「${x}」と、消えた魔物の数が合わない（${now}→${next}）`);
            if (n) falls++;
          }
          now = next;
        }
        if (falls > 1) split++;
        assert.deepEqual(now, groups.map(x => x.units.filter(u => u.hp > 0).length), 'ログを出し終えたのに、倒れた魔物が残っている');
      }
    }
    assert.ok(split > 0, `${SPELL_BY_ID[spell].name}で、何行かに分けて倒す場面がない`);
  });
});

test('全体に効く呪文で変わる「動ける数」は、それを伝えるログの行と同時に、そのグループだけが変わる', () => {
  for (const spell of ['metsubou', 'midare']) forcing(spell, () => {
    let later = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const g = partyAt(seed, 15, 8), queue = [];
      g.onLog = (x, cls, fx) => queue.push([x, fx]);
      const groups = ['kobold', 'orc', 'zombie'].map(id => makeGroup(MONSTERS[id], 6));
      // 倒れず、何体かは眠っている（ダメージで覚める）
      for (const x of groups) x.units.forEach((u, i) => { u.hp = u.max = 9999; if (i < 3) u.asleep = 50; });
      const able = () => { const untold = untoldUnits(queue.map(([, fx]) => fx)); return groups.map(x => shownAble(x, untold).length); };
      let now = able(), cast = false;
      for (const it = battle(g, groups, { noRun: true }); !it.next().done && g.battle.round <= 3;) {
        const result = cast;   // 味方が唱えた、すぐ次の1手だけを見る（ほかの手では、ログを出さずに眠りなどが解けることがある）
        cast = false;
        for (let i = 0; queue.length; i++) {
          const [x] = queue.shift(), next = able();
          if (result) groups.forEach((grp, k) => {
            if (now[k] === next[k]) return;
            assert.ok(x.startsWith(grp.mon.name), `「${x}」で、${grp.mon.name}の動ける数が変わった（${now[k]}→${next[k]}）`);
            const n = Number(/(\d+)体(?:は眠りに落ちた|は麻痺した|は石になった|を倒した|の命を奪った)/.exec(x)?.[1] ?? (/倒した！|の命を奪った|は眠りに落ちた|は麻痺した|は石になった/.test(x) ? 1 : 0));
            if (next[k] < now[k]) assert.ok(now[k] - next[k] <= n, `「${x}」で、動ける数が減りすぎた（${now[k]}→${next[k]}）`);
            else assert.match(x, /のダメージ/);
            if (i > 0) later++;
          });
          now = next;
          if (g.party.some(c => x === `${c.name}は${spellLabel(SPELL_BY_ID[spell])}を唱えた。`)) cast = true;
        }
        assert.deepEqual(now, groups.map(x => x.units.filter(u => u.hp > 0 && !(u.asleep > 0 || u.paralyzed > 0 || u.stoned > 0 || u.freed)).length), 'ログを出し終えたのに、動ける数が合わない');
      }
    }
    assert.ok(later > 0, `${SPELL_BY_ID[spell].name}で、2行目より後に動ける数が変わる場面がない`);
  });
});

test('パーティ欄の値は、何行かのログが続くとき、それを伝える行と同時に、その仲間だけが変わる', () => {
  const pick = (g) => new Map(g.party.map(c => { const r = rowOf(c); return [c.id, `Lv${r.level} HP${r.hp}/${r.maxhp} ${r.status} ${r.poison ? '毒' : ''}`]; }));
  const names = ['basilisk', 'vampire', 'chimera', 'gorgon', 'chaosbeast', 'lich', 'greaterdemon', 'poisondragon'];
  const seen = { 毒: 0, 石: 0, 麻痺: 0, 死: 0, 吸: 0, 眠: 0 };
  let lines = 0;
  for (const id of names) for (let seed = 1; seed <= 12; seed++) {
    const g = partyAt(seed, 14, 8), logs = [];
    const name = new Map(g.party.map(c => [c.id, c.name]));
    g.onLog = (x) => logs.push([x, pick(g)]);
    let target = '';
    for (const it = battle(g, [makeGroup(MONSTERS[id], 4)], { noRun: true }); !it.next().done;) {
      logs.forEach(([x], i) => {
        const m = /は(.+)を攻撃。$/.exec(x);
        if (m) target = m[1];
        if (i === 0) return;
        const now = i === logs.length - 1 ? pick(g) : logs[i][1], prev = logs[i - 1][1];   // 最後の行では、いまの仲間をそのまま見せる
        for (const [cid, v] of now) if (prev.get(cid) !== v) {
          assert.ok(x.includes(name.get(cid)) || x.startsWith('パーティは'), `「${x}」で、${name.get(cid)}が変わった（${prev.get(cid)}→${v}）`);
          lines++;
          for (const k in seen) if (x.includes(k)) seen[k]++;
        }
      });
      // 打撃のダメージの行は、狙われた仲間だけが変わる
      if (logs.length > 1 && /回ヒット/.test(logs[0][0])) assert.match(logs[1][0], new RegExp(target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      logs.length = 0;
    }
  }
  assert.ok(lines > 100 && seen.毒 + seen.石 > 0 && seen.死 > 0 && seen.麻痺 > 0, JSON.stringify({ lines, seen, names }));
});

// 呪文で下がっているACだけ（防御の分は除く）
const spellAC = (g, c) => g.acBuff(c) - (g.battle ? parryOf(g.battle, c) : 0);

test('パーティ欄のACには、全体の分と1人分の守りの両方が入り、行と同時に変わって、戦闘が終わると戻る', () => {
  for (const spell of ['katame', 'kagemi']) forcing(spell, () => {
    const g = partyAt(3, 14, 8), base = new Map(g.party.map(c => [c.name, rowOf(c).ac]));
    g.dungeonAC = 2;
    const ac = () => new Map(g.party.map(c => [c.name, rowOf(c, spellAC(g, c)).ac]));
    for (const c of g.party) { c.spells = [spell]; c.mp.mage.fill(2); }
    let prev = ac(), hits = 0;
    for (const [n, v] of prev) assert.equal(v, base.get(n) - 2);
    g.onLog = (x) => {
      const m = /^(.+)の守りが固くなった（AC-(\d+)）。$/.exec(x), now = ac();
      if (!x.startsWith('戦闘に勝利した')) for (const [n, v] of now) {   // 1人分の守りは、勝利の行で元に戻る
        const mine = m && m[1] === n;
        assert.equal(v, prev.get(n) - (mine ? Number(m[2]) : 0), `「${x}」で、${n}のACがずれた`);
        if (mine) hits++;
      }
      prev = now;
    };
    const it = battle(g, [makeGroup(MONSTERS.orc, 4)], { noRun: true });
    while (!it.next().done);
    assert.ok(hits > 0, `${spell}を唱えない`);
    for (const [n, v] of ac()) assert.equal(v, base.get(n) - 2, '戦闘のあと、ACが戻っていない');
  });
});

test('守りの呪文で下がるACは合計5までで、ログの下がり幅は実際と合い、敵の守りを崩す呪文は書いてある量だけ効く', () => {
  assert.equal(AC_BUFF_MAX, 5);
  const seen = { full: 0, part: 0, none: 0, weak: 0 };
  for (const [front, back] of [['katame', 'kasumi'], ['kagemi', 'kasumi'], ['kagemi', 'mamori']]) for (let seed = 1; seed <= 6; seed++) {
    const g = partyAt(seed, 14, 8);
    g.dungeonAC = seed % 2 ? 2 : 0;
    g.party.forEach((c, i) => { c.hp = c.maxhp = 5000; c.spells = [i < 3 ? front : back]; c.mp.mage.fill(9); c.mp.priest.fill(9); });
    const buffs = () => g.party.map(c => spellAC(g, c));
    let prev = buffs();
    g.onLog = (x) => {
      const now = buffs(), diff = now.map((v, i) => v - prev[i]);
      assert.ok(now.every(v => v <= AC_BUFF_MAX), `上限を超えた ${now}`);
      const m = /^(.+)の守りが固くなった（AC-(\d+)(?:〜(\d+))?）。$/.exec(x), w = /（AC\+(\d+)）。$/.exec(x);
      if (m && (m[1] === 'パーティ' || g.party.some(c => c.name === m[1]))) {
        const got = diff.filter(d => d);
        assert.equal(Math.min(...got), +m[2]); assert.equal(Math.max(...got), +(m[3] || m[2]));
        seen[m[1] === 'パーティ' && (m[3] || +m[2] < SPELL_BY_ID[back].amount) || m[1] !== 'パーティ' && +m[2] < 3 ? 'part' : 'full']++;
      } else if (w && x.startsWith('パーティ')) { assert.ok(diff.every(d => d === -w[1])); seen.weak++; }
      else if (/これ以上固くならない/.test(x)) { assert.ok(diff.every(d => !d)); seen.none++; }
      prev = now;
    };
    // 唱えられる限り守りの呪文を選ばせる
    UTILITY.probe = (c, cands, pick) => cands.find(a => a.sp && a.sp.effect === 'ac') || pick;
    try { const it = battle(g, [makeGroup(MONSTERS.warlock, 3)], { noRun: true }); while (!it.next().done); } finally { UTILITY.probe = null; }
  }
  assert.ok(seen.full && seen.part && seen.weak, JSON.stringify(seen));
});

test('自動戦闘は、守りの呪文が上限に届いていれば、もう唱えない', () => {
  const cast = (ac) => {
    let n = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = partyAt(seed, 12, 6);
      for (const c of g.party) { c.spells = ['katame', 'kagemi', 'kasumi', 'mamori']; c.mp.mage.fill(5); c.mp.priest.fill(5); c._acBuff = 0; }
      const B = { groups: [makeGroup(MONSTERS.minotaur, 3)], round: 1, partyAC: ac, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
      n += [...chooseActions(g, B).values()].filter(a => a.type === 'spell').length;
    }
    return n;
  };
  assert.ok(cast(0) > 0);
  assert.equal(cast(AC_BUFF_MAX), 0);
  byRules(() => { assert.ok(cast(0) > 0); assert.equal(cast(AC_BUFF_MAX), 0); });
});

test('魔物の守りを崩す呪文で上がるACは1グループ合計5までで、ログの上がり幅は実際と合い、上限のあとは恐怖だけが効く', () => {
  assert.equal(FOE_AC_MAX, 5);
  const seen = { full: 0, part: 0, none: 0, fearOnly: 0, miss: 0 };
  for (const id of ['yamikumo', 'hirumi', 'osore']) for (let seed = 1; seed <= 8; seed++) {
    const g = partyAt(seed, 14, 8);
    g.party.forEach((c, i) => { c.hp = c.maxhp = 5000; c.spells = i < 3 ? [] : [id]; c.mp.mage.fill(9); c.mp.priest.fill(0); });
    const gs = [makeGroup(MONSTERS.minotaur, 3), makeGroup(MONSTERS.ogre, 3)];
    for (const x of gs) for (const u of x.units) u.hp = u.max = 5000;
    let prev = [0, 0], cast = false, rose = false;
    g.onLog = (x) => {
      const now = gs.map(x => x.acMod || 0), diff = now.map((v, i) => v - prev[i]).filter(d => d);
      assert.ok(now.every(v => v <= FOE_AC_MAX), `上限を超えた ${now}`);
      const m = /(?:に隙ができた|は闇に包まれた)（AC\+(\d+)(?:〜(\d+))?）。$/.exec(x);
      if (m && !x.startsWith('パーティ')) {
        assert.equal(Math.min(...diff), +m[1]); assert.equal(Math.max(...diff), +(m[2] || m[1]));
        seen[+m[1] < 3 ? 'part' : 'full']++; rose = true;
      } else {
        assert.equal(diff.length, 0, `ACの変化を伝えていない：${x}`);
        if (/これ以上崩れない/.test(x)) seen.none++;
        else if (cast && !rose && /は恐怖した。$/.test(x)) seen.fearOnly++;
        else if (cast && !rose && /には効かなかった。$/.test(x)) seen.miss++;
      }
      if (/は魔Lv\d〈(惑わしの闇|恐れの幻影|恐怖の帳)〉を唱えた。$/.test(x)) { cast = true; rose = false; } else if (/を攻撃。|は身構えて/.test(x)) cast = false;
      prev = now;
    };
    // 上限に届いても、守りを崩す呪文を唱えさせる
    UTILITY.probe = (c, cands, pick) => (c.spells.includes(id) ? { sp: SPELL_BY_ID[id], act: { type: 'spell', spell: id, target: id === 'osore' ? undefined : gs[0] }, on: [], f: () => {} } : pick);
    try { const it = battle(g, gs, { noRun: true }); for (let i = 0; i < 400 && !it.next().done; i++); } finally { UTILITY.probe = null; }
  }
  assert.ok(seen.full && seen.part && seen.none && seen.fearOnly, JSON.stringify(seen));
});

test('自動戦闘は、ACが上限まで上がった魔物に〈惑わしの闇〉を唱えず、同じターンの仲間の分も数える', () => {
  const cast = (acMod) => {
    let n = 0, most = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const g = partyAt(seed, 12, 6);
      for (const c of g.party) { c.spells = ['yamikumo']; c.mp.mage.fill(5); c.mp.priest.fill(0); }
      const x = makeGroup(MONSTERS.minotaur, 3); x.acMod = acMod;
      const B = { groups: [x], round: 1, partyAC: 0, baseAC: 0, monAC: 0, ward: 0, boss: false, noRun: true, aliveAtStart: g.party.map(c => c.id) };
      const k = [...chooseActions(g, B).values()].filter(a => a.type === 'spell').length;
      n += k; most = Math.max(most, k);
    }
    return [n, most];
  };
  const [n, most] = cast(0);
  assert.ok(n > 0); assert.ok(most <= 2, `1ターンに${most}回`);
  assert.equal(cast(FOE_AC_MAX)[0], 0);
});

test('パーティ欄の状態は、いちばん重いものを1つだけ出し、沈黙と怯えは、それを伝える行と同時に出て、戦闘が終わると消える', () => {
  const c = partyAt(1, 14, 8).party[0], st = () => rowOf(c).st, got = [];
  c.poison = true; got.push(st());
  c._silenced = true; got.push(st());
  c._afraid = 2; got.push(st());
  for (const s of ['asleep', 'paralyzed', 'stoned', 'dead']) { c.status = s; got.push(st()); }
  assert.deepEqual(got, ['毒', '沈黙', '恐怖', '睡眠', '麻痺', '石化', '死亡']);

  const seen = { 沈黙: 0, 恐怖: 0, 睡眠: 0 };
  const word = { 沈黙: 'は声が出なくなった。', 恐怖: 'は恐怖した。', 睡眠: 'は眠りに落ちた。' };
  for (const id of ['lich', 'greaterdemon', 'gorgon', 'chaosbeast', 'vampire', 'witchdoctor']) for (let seed = 1; seed <= 12; seed++) {
    const g = partyAt(seed, 14, 8), look = () => new Map(g.party.map(c => [c.name, rowOf(c).st]));
    let prev = look();
    g.onLog = (x) => {
      const now = look();
      for (const k in word) for (const [n, v] of now) {
        if (v !== k || prev.get(n) === k) continue;
        // 重いものが治って、下に隠れていたものが出ることはある
        if (prev.get(n) === '' || prev.get(n) === '毒') { assert.equal(x, n + word[k]); seen[k]++; }
      }
      prev = now;
    };
    for (const it = battle(g, [makeGroup(MONSTERS[id], 4)]); !it.next().done;);
    assert.ok([...look().values()].every(v => !(v in seen)), '戦闘のあとも残っている');
  }
  assert.ok(seen.沈黙 > 0 && seen.恐怖 > 0 && seen.睡眠 > 0, JSON.stringify(seen));
});

test('自然に治ったことをログで伝え、状態欄と「動ける数」は、その行と同時に変わる', () => {
  const seen = { 目: 0, 恐: 0, 動: 0, 敵目: 0, 敵麻: 0, 敵石: 0, 敵恐: 0, 沈: 0 };
  for (let seed = 1; seed <= 40; seed++) {
    const g = partyAt(seed, 9, 6), groups = ['witchdoctor', 'lich', 'orc'].map(id => makeGroup(MONSTERS[id], 4)), queue = [];
    for (const x of groups) for (const u of x.units) { u.hp = u.max = 300; }
    groups[2].units.forEach((u, i) => { u[['asleep', 'paralyzed', 'stoned', 'asleep'][i]] = 1 + i % 2; });
    for (const u of groups[0].units) u.afraid = 1;
    for (const c of g.party) { c.hp = c.maxhp = 400; }
    const rows = () => new Map(g.party.map(c => [c.name, rowOf(c).st]));
    g.onLog = (x, cls, fx) => queue.push([x, fx, rows()]);
    const able = () => { const untold = untoldUnits(queue.map(([, fx]) => fx)); return groups.map(x => shownAble(x, untold).length); };
    let prev = rows(), now = able();
    for (const it = battle(g, groups, { noRun: true }); !it.next().done && g.battle.round <= 8;) while (queue.length) {
      const [x, , snap] = queue.shift(), next = able(), row = queue.length ? snap : rows();
      for (const [n, v] of row) if (prev.get(n) !== v && ['睡眠', '恐怖'].includes(prev.get(n)) && ['', '沈黙', '毒', '恐怖'].includes(v)) {
        assert.ok(x === `${n}は目を覚ました。` || x === `${n}は恐怖から立ち直った。` || /が治った|完全に回復/.test(x)
          || prev.get(n) === '睡眠' && (x === `${n}は${/は(\d+)の/.exec(x)?.[1]}のダメージを受けた。` || /^パーティは.*ダメージを受けた|^\d+回ヒット/.test(x)), `「${x}」で、${n}が${prev.get(n)}→${v}`);
      }
      // 沈黙は、解けたことを伝える行と同時に消える
      for (const [n, v] of row) if (prev.get(n) === '沈黙' && ['', '毒'].includes(v)) {
        assert.equal(x, `${n}は声が出るようになった。`); seen.沈++;
      }
      if (/目を覚ました/.test(x)) seen.目++;
      if (/立ち直った。$/.test(x) && x.includes('恐怖')) seen.恐++;
      if (/\d体は恐怖から立ち直った。$/.test(x)) seen.敵恐++;
      if (/\d体は目を覚ました。$/.test(x)) seen.敵目++;
      if (/\d体の麻痺が治った。$/.test(x)) seen.敵麻++;
      if (/\d体の石化が治った。$/.test(x)) seen.敵石++;
      const m = /^(.+?)(\d+)体(?:は目を覚ました|の(?:麻痺|石化)が治った)。$/.exec(x);
      groups.forEach((grp, k) => {
        const mine = m && m[1] === grp.mon.name;
        if (mine) { assert.equal(next[k] - now[k], Number(m[2]), x); seen.動++; }
        else if (next[k] > now[k]) assert.match(x, /ダメージ|回復|が治った|吸い取った|仲間を呼んだ/, `「${x}」で、${grp.mon.name}の動ける数が増えた`);
      });
      prev = row; now = next;
    }
  }
  assert.ok(Object.values(seen).every(n => n > 0), JSON.stringify(seen));
});

test('呪文が効かなかった魔物は、群れごとに、効いた行のすぐ次の行で数を伝え、2行の数を足すと狙った数になる', () => {
  const HIT = /^(.+?)(?:(\d+)体)?(?:に[\d〜]+のダメージ。(?:(?:(\d+)体を)?倒した！)?(?:\*軽減\*)?|(?:は眠りに落ちた|は麻痺した|は石になった|は声が出なくなった|の命を奪った|が塵と消えた)。)$/;
  const MISS = /^(.+?)(?:(\d+)体)?には効かなかった。$/;
  for (const spell of ['homura', 'metsubou', 'nemuri', 'shibire', 'ishikure', 'shizumari', 'shinokaze', 'shinigami', 'shinotsukai', 'harai', 'nirami', 'inochitori', 'akumabarai']) forcing(spell, () => {
    let both = 0, none = 0, casts = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const g = partyAt(seed, 13, 8), logs = [];
      for (const c of g.party) c.hp = c.maxhp = 9999;
      g.onLog = (x) => logs.push(x);
      const groups = (spell === 'akumabarai' ? ['greaterdemon'] : spell === 'harai' ? ['lich', 'phantom'] : spell === 'shizumari' ? ['witchdoctor', 'hedgewitch'] : ['orc', 'kobold']).map(id => makeGroup({ ...MONSTERS[id], lv: 8, flags: { ...MONSTERS[id].flags, resist: 0.4 } }, 3));
      let cast = false, live = null;
      for (const it = battle(g, groups, { noRun: true }); !it.next().done && g.battle.round <= 3;) {
        if (cast) {
          casts++;
          const seen = new Map();
          for (let i = 0; i < logs.length; i++) {
            const h = HIT.exec(logs[i]), m = MISS.exec(logs[i]);
            assert.ok(h || m, `読めない行「${logs[i]}」`);
            const name = (h || m)[1], r = seen.get(name) || { hit: 0, miss: 0 };
            if (m && r.hit) { assert.ok(logs[i - 1].startsWith(name), '効いた行のすぐ次に出ていない'); both++; }
            if (m && !r.hit) none++;
            if (h) assert.ok(+(h[3] || 0) <= +(h[2] || 1), logs[i]);
            r[h ? 'hit' : 'miss'] += +((h || m)[2] || 1);
            seen.set(name, r);
          }
          const one = SPELL_BY_ID[spell].target === 'enemy';
          for (const [name, r] of seen) assert.equal(r.hit + r.miss, one ? 1 : live.get(name), logs.join('／'));
          if (SPELL_BY_ID[spell].target === 'all') assert.equal(seen.size, [...live.values()].filter(n => n > 0).length);
        }
        cast = logs.some(x => g.party.some(c => x === `${c.name}は${spellLabel(SPELL_BY_ID[spell])}を唱えた。`));
        live = new Map(groups.map(x => [x.mon.name, x.units.filter(u => u.hp > 0).length]));
        logs.length = 0;
      }
    }
    assert.ok(casts > 0 && none > 0, `${spell} ${casts}・${none}`);
    if (SPELL_BY_ID[spell].target !== 'enemy') assert.ok(both > 0, `${spell}で、一部にだけ効く場面がない`);
  });
});

test('冒険者の眠りは、ターンの終わりに50%で覚め、ダメージを受けても覚める', () => {
  // 眠らせる魔物と戦わせ、眠っている間に動かないこと、傷ついたら覚めることを確かめる
  let slept = 0, rested = 0, hurtAwake = 0, nights = 0;   // nights：ターンの終わりに覚めなかった回数
  for (let seed = 1; seed <= 40; seed++) {
    const g = partyAt(seed, 8, 5), log = g.log.bind(g), since = new Map();
    for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 99999; }
    const hp = new Map();
    g.log = (t, ...a) => {
      for (const c of g.party) {
        const was = since.get(c.id);
        if (t.startsWith(`${c.name}は眠りに落ちた`)) { slept++; since.set(c.id, 0); }
        else if (was != null) {
          if (t.startsWith('──')) { since.set(c.id, was + 1); nights++; }
          if (t === `${c.name}は目を覚ました。`) { rested++; assert.equal(c.status, 'ok'); since.delete(c.id); }
          else if (c.hp < hp.get(c.id)) { assert.equal(c.status, 'ok', 'ダメージを受けても眠っている'); hurtAwake++; since.delete(c.id); }
          else assert.ok(!t.startsWith(`${c.name}は`) || /声が出|目を|麻痺|石に|死んだ|恐怖/.test(t), `眠ったまま動いた：${t}`);
        }
        hp.set(c.id, c.hp);
      }
      log(t, ...a);
    };
    const grp = makeGroup(MONSTERS.hedgewitch, 3);
    for (const u of grp.units) u.hp = u.max = 400;
    const it = battle(g, [grp], { noRun: true });
    for (let i = 0; i < 400 && !it.next().done; i++);
  }
  assert.ok(slept >= 10 && hurtAwake >= 3 && rested + nights >= 30, JSON.stringify({ slept, rested, hurtAwake, nights }));
  assert.ok(Math.abs(rested / (rested + nights) - 0.5) < 0.2, JSON.stringify({ rested, nights }));
});

test('沈黙は、敵も味方も、ターンの終わりに25%で解け、呪文を使わない魔物の分だけはログに出さない', () => {
  const freed = { p: 0, m: 0 }, seen = { p: 0, m: 0 }, lines = [];
  for (let seed = 1; seed <= 60; seed++) {
    const g = partyAt(seed, 8, 5), log = g.log.bind(g);
    for (const c of g.party) { c.hp = c.maxhp = 99999; c.spells = c.cls === 'fighter' ? [] : c.spells; }
    const grp = makeGroup(MONSTERS.archmage, 2), beast = makeGroup(MONSTERS.titan, 1);
    for (const u of [...grp.units, ...beast.units]) u.hp = u.max = 99999;
    g.log = (t, ...a) => { lines.push(t); log(t, ...a); };
    const it = battle(g, [grp, beast], { noRun: true });
    let first = true;
    // 1ターン目の初めに全員を沈黙させ、2ターン目の初めにどれだけ解けたかを見る
    for (let i = 0; i < 400; i++) {
      if (it.next().done) break;
      if (first && g.battle && g.battle.round === 1) { first = false; for (const c of g.party) c._silenced = true; for (const u of [...grp.units, ...beast.units]) u.silenced = true; }
      if (g.battle && g.battle.round === 2) {
        for (const c of g.party) { seen.p++; freed.p += !c._silenced; }
        for (const u of [...grp.units, ...beast.units]) { seen.m++; freed.m += !u.silenced; }
        break;
      }
    }
  }
  for (const k of ['p', 'm']) assert.ok(Math.abs(freed[k] / seen[k] - 0.25) < 0.12, `${k} ${freed[k]}/${seen[k]}`);
  assert.ok(lines.some(t => /^アーチメイジ\d体は声が出るようになった。$/.test(t)));
  assert.ok(lines.some(t => /[^体]は声が出るようになった。$/.test(t)));
  assert.ok(!lines.some(t => t.startsWith(`${MONSTERS.titan.name}1体は声`)), '呪文を使えない魔物までログに出た');
});

test('恐怖は、敵も味方も、ターンの終わりに1人・1体ずつ40%で治り、治るターンはそろわない', () => {
  const freed = { p: 0, m: 0 }, seen = { p: 0, m: 0 };
  let split = 0;   // 一部の仲間だけが治った回数
  for (let seed = 1; seed <= 60; seed++) {
    const g = partyAt(seed, 8, 5), grp = makeGroup(MONSTERS.titan, 4);
    for (const c of g.party) { c.hp = c.maxhp = 99999; c.spells = []; }
    for (const u of grp.units) u.hp = u.max = 99999;
    const it = battle(g, [grp], { noRun: true });
    let first = true;
    for (let i = 0; i < 400 && !it.next().done; i++) {
      if (first && g.battle.round === 1) { first = false; for (const c of g.party) c._afraid = 1; for (const u of grp.units) u.afraid = 1; }
      if (g.battle.round === 2) {
        const well = g.party.filter(c => !c._afraid).length;
        seen.p += g.party.length; freed.p += well; split += well > 0 && well < g.party.length;
        seen.m += grp.units.length; freed.m += grp.units.filter(u => !u.afraid).length;
        break;
      }
    }
  }
  for (const k of ['p', 'm']) assert.ok(Math.abs(freed[k] / seen[k] - 0.4) < 0.12, `${k} ${freed[k]}/${seen[k]}`);
  assert.ok(split > 30, `${split}`);
});

test('戦闘では、手の空いた後列が、瀕死・麻痺・石化の仲間に薬を使う', () => {
  const potionAct = (setup, bag) => {
    const g = partyAt(3, 6, 5);
    for (const c of g.party) { c.mp.mage.fill(0); c.mp.priest.fill(0); }
    const t = g.party[0];
    setup(t);
    g.bag = bag.map(id => ({ id, identified: true }));
    const B = { groups: [makeGroup(MONSTERS.ghoul, 5), makeGroup(MONSTERS.ghoul, 5)], round: 2, noRun: true, aliveAtStart: g.party.map(c => c.id), partyAC: 0, monAC: 0, earlyChecked: true };
    g.battle = B;
    const a = [...chooseActions(g, B)].filter(([, x]) => x.type === 'item');
    assert.ok(a.every(([c, x]) => g.party.indexOf(c) >= 3 && x.target === t));
    return a.map(([, x]) => x.item);
  };
  const all = ['elixir', 'unparalyze', 'antidote', 'potion'];
  assert.deepEqual(potionAct(t => { t.status = 'paralyzed'; }, all), ['unparalyze']);
  assert.deepEqual(potionAct(t => { t.status = 'stoned'; }, all), ['elixir']);
  assert.deepEqual(potionAct(t => { t.maxhp = 100; t.hp = 10; }, all), ['elixir']);
  assert.deepEqual(potionAct(t => { t.maxhp = 100; t.hp = 10; }, ['antidote', 'potion']), ['potion']);
  assert.deepEqual(potionAct(() => {}, all), []);
});

test('防御した仲間は、誰よりも先に構え、そのターンだけACが5下がる。守りの呪文の上限とは別に数える', () => {
  const g = partyAt(5, 15, 8), lines = [];
  for (const c of g.party) c.hp = c.maxhp = 5000;
  UTILITY.probe = () => ({ act: { type: 'parry' }, on: [], f: () => {} });   // 全員に防御させる
  let parried = 0, turns = 0;
  const gs = [makeGroup(MONSTERS.troll, 3)], name = MONSTERS.troll.name;
  let early = true;   // このターンに、魔物がまだ動いていない
  g.onLog = (t) => {
    lines.push(t);
    const B = g.battle;
    if (/ターン目/.test(t)) { turns++; early = true; B.partyAC = AC_BUFF_MAX; for (const c of g.party) assert.equal(g.acBuff(c), AC_BUFF_MAX); }   // 前のターンの防御は残らない
    else if (t.startsWith(name)) early = false;
    const who = g.party.find(c => t === `${c.name}は防御の態勢をとった。`);
    if (!who) return;
    parried++;
    assert.ok(early, '魔物のあとに構えた');
    assert.equal(acBuffOf(B, who), AC_BUFF_MAX); assert.equal(g.acBuff(who), AC_BUFF_MAX + PARRY_AC);
    who.status = 'asleep'; assert.equal(parryOf(B, who), 0); who.status = 'ok';   // 動けなくなると、効き目もなくなる
  };
  try { const it = battle(g, gs, { noRun: true }); for (let i = 0; i < 300 && !it.next().done; i++); } finally { UTILITY.probe = null; }
  assert.ok(turns > 3 && parried > 12, `${turns}・${parried}`);
});

test('前列は、倒されそうなときだけ防御を選ぶことがあり、臆病なら多く、勇猛なら少ない', () => {
  const rate = (temper, hp) => {
    let n = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const g = partyAt(seed, 12, 6), c = g.party[0];
      for (const x of g.party) { x.spells = []; x.hp = x.maxhp = 100; }
      c.hp = hp; c.temper = temper;
      const B = { groups: [makeGroup(MONSTERS.troll, 3)], round: 2, monAC: 0, partyAC: 0, baseAC: 0, ward: 0, noRun: true, order: g.party.map(x => x.id) };
      g.battle = B;
      const acts = chooseActions(g, B);
      if (acts !== RUN && acts.get(c)?.type === 'parry') n++;
    }
    return n / 200;
  };
  const [timid, brave, calm] = ['timid', 'brave', 'calm'].map(t => rate(t, 10));
  assert.ok(timid > calm && calm > brave && timid > 0.2 && brave < timid / 2, `${timid}・${calm}・${brave}`);
  assert.equal(rate('calm', 100), 0);
});

test('仲間だけで敵を倒しきれそうなときでも、無傷の前列は防御せずに殴る', () => {
  for (const temper of ['timid', 'calm', 'brave']) for (let seed = 1; seed <= 60; seed++) {
    const g = partyAt(seed, 25, 10);
    for (const c of g.party) { c.spells = []; c.hp = c.maxhp = 200; c.temper = temper; }
    for (const c of g.party.slice(0, 3)) { c.cls = 'samurai'; c.stats.str = 18; c._acBuff = 5; c.equip.weapon = { id: 'greatkatana', identified: true }; }
    const gr = makeGroup(MONSTERS.nightmare, 1);
    gr.acMod = 3;
    const B = { groups: [gr], round: 4, monAC: 0, partyAC: 0, baseAC: 0, ward: 0, noRun: true, order: g.party.map(c => c.id) };
    g.battle = B;
    const acts = chooseActions(g, B);
    for (const c of g.party.slice(0, 3)) assert.equal(acts.get(c).type, 'fight', `${temper}・シード${seed}`);
  }
});

test('〈鎮魂〉は、ふつうの不死ならほぼ1回で倒し、無傷の不死王ネフェスは1回では倒せない', () => {
  R.s = 1;
  const rate = (id, n = 2000) => {
    let k = 0;
    for (let i = 0; i < n; i++) k += Math.round(R.roll(SPELL_BY_ID.joubutsu.dice) * 1.16) >= R.roll(MONSTERS[id].hp);   // 知恵18
    return k / n;
  };
  for (const id of ['lich', 'deathknight']) assert.ok(rate(id) > 0.98, `${id} ${rate(id)}`);
  assert.ok(rate('undeadking') < 0.01);
});
