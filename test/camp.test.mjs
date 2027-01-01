// 野営の手当て：呪文が残っている限り、途中で打ち切らずに続ける
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import { R } from '../src/rng.js';
import { campPlan, shouldReturn, partyCondition, healPotion } from '../src/ai.js';
import { SPELLS, SPELL_BY_ID } from '../src/data.js';
import { knowsSpell } from '../src/character.js';
import { ITEMS } from '../src/items.js';

test('野営では、呪文が残っていれば11回以上でも手当てを続ける', () => {
  R.s = 1;
  const g = Game.newGame({}, 38);
  const healer = g.party.find(c => c.cls === 'priest');
  assert.ok(healer, '僧侶がいる編成で確かめる');
  healer.level = 13;
  healer.mp.priest[0] = 30;
  for (const c of g.party) { c.maxhp = 100; c.hp = 40; }
  const before = healer.mp.priest[0];
  for (const _ of g.camp(1.0));
  assert.ok(before - healer.mp.priest[0] > 10, `唱えた回数 ${before - healer.mp.priest[0]}`);
  assert.equal(campPlan(g, 1.0), null, '野営のあとに、まだ唱えられる手当てが残っている');
});

// 僧侶の呪文を全部覚えた2人（前列と後列）がいるパーティ
function campParty() {
  R.s = 1;
  const g = Game.newGame({}, 38);
  for (const c of g.party) { c.maxhp = 100; c.hp = 100; c.poison = false; c.mp.priest = [0, 0, 0, 0, 0, 0, 0]; }
  const all = SPELLS.filter(s => s.school === 'priest').map(s => s.id);
  const front = g.party[0], back = g.party[5];
  for (const c of [front, back]) c.spells = [...new Set([...(c.spells || []), ...all])];
  assert.ok(knowsSpell(front, SPELL_BY_ID.kaifuku) && knowsSpell(back, SPELL_BY_ID.kaifuku));
  return { g, front, back, hurt: g.party[2] };
}
const planned = (g) => { const p = campPlan(g, 1.0); return p && [p[0], p[1].id, p[2]]; };

test('野営の回復は、傷が深くても低いレベルの呪文から使う', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 10;
  back.mp.priest = [1, 0, 1, 2, 0, 3, 0];
  const used = [];
  for (let p; (p = planned(g)) && used.length < 9;) { used.push(p[1]); back.mp.priest[SPELL_BY_ID[p[1]].lv - 1]--; }
  // レベル4の最後の1回は、毒に備えて後回しにする
  assert.deepEqual(used.slice(0, 4), ['iyashi', 'naoshi', 'ooiyashi', 'kaifuku']);
  assert.equal(used.at(-1), 'ooiyashi');
});

test('麻痺と毒は、残り回数の多い仲間が治す', () => {
  const { g, front, back, hurt } = campParty();
  for (const i of [2, 3]) { front.mp.priest[i] = 1; back.mp.priest[i] = 4; }
  hurt.poison = true;
  assert.deepEqual(planned(g), [back, 'gedoku', hurt]);
  hurt.poison = false; hurt.status = 'paralyzed';
  assert.deepEqual(planned(g), [back, 'hogushi', hurt]);
});

test('毒の仲間を〈生命の恩寵〉で癒やすときは、〈解毒の祈り〉を使わない', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 10; hurt.poison = true;
  back.mp.priest = [0, 0, 0, 1, 0, 3, 0];
  for (const _ of g.camp(1.0));
  assert.equal(hurt.hp, 100);
  assert.equal(hurt.poison, false);
  assert.equal(back.mp.priest[3], 1, '〈解毒の祈り〉の回数が減っている');
});

test('傷の手当てより、毒を治す回数を優先して残す', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 10; hurt.poison = true;
  back.mp.priest = [0, 0, 0, 1, 0, 0, 0];
  assert.deepEqual(planned(g), [back, 'gedoku', hurt]);
});

test('HPが足りて手当てを終えるときも、毒は治す', () => {
  const { g, back, hurt } = campParty();
  hurt.hp = 50; hurt.poison = true;
  back.mp.priest = [3, 0, 0, 2, 0, 0, 0];
  for (const _ of g.camp(1.0, () => true));
  assert.equal(hurt.poison, false);
  assert.equal(back.mp.priest[0], 3);
});

test('術者が1回ごとに入れ替わっても、ログは術者ごとに「◯回唱えた」にまとまる', () => {
  const { g, front, back, hurt } = campParty();
  hurt.hp = 10;
  front.mp.priest[0] = 5; back.mp.priest[0] = 4;
  const lines = [];
  g.onLog = (t) => lines.push(t);
  for (const _ of g.camp(1.0));
  assert.deepEqual(lines.filter(t => t.includes('唱えた')), [`${front.name}は僧Lv1〈癒しの手〉を5回唱えた。`, `${back.name}は僧Lv1〈癒しの手〉を4回唱えた。`]);
  assert.equal(front.mp.priest[0] + back.mp.priest[0], 0);
  assert.ok(hurt.hp > 10);
});

test('野営の回復は唱えた行だけを出し、癒やした全員のHPと術者の回数を、その行と同時に変えて光らせる', () => {
  const { g, front, back, hurt } = campParty();
  const other = g.party[3];
  hurt.hp = 60; other.hp = 70;
  back.mp.priest[0] = 9;
  const seen = [];
  g.onLog = (t, cls, fx) => seen.push([t, fx, hurt.hp, other.hp, back.mp.priest[0]]);
  for (const _ of g.camp(0.8));
  assert.equal(seen.length, 2, seen.map(x => x[0]).join('／'));
  assert.deepEqual(seen[0].slice(2), [60, 70, 9]);
  const [text, fx, ...now] = seen[1];
  assert.equal(text, `${back.name}は僧Lv1〈癒しの手〉を${9 - back.mp.priest[0]}回唱えた。`);
  assert.deepEqual(now, [hurt.hp, other.hp, back.mp.priest[0]]);
  assert.ok(hurt.hp >= 80 && other.hp >= 80);
  assert.deepEqual(fx.a, { p: back.id });
  assert.deepEqual(new Set(fx.t.map(([w, kind]) => `${w.p}${kind}`)), new Set([`${hurt.id}heal`, `${other.id}heal`]));
  assert.equal(fx.t.length, 2);
  assert.equal(front.hp, 100);
});

test('〈生命の恩寵〉で毒や麻痺も治ったときは、治ったことを1行ずつ伝え、状態もその行と同時に変わる', () => {
  const { g, back, hurt } = campParty();
  const other = g.party[3];
  hurt.hp = 10; hurt.poison = true; hurt.status = 'paralyzed'; other.hp = 10;
  back.mp.priest[5] = 3;
  const seen = [];
  g.onLog = (t) => seen.push([t, hurt.hp, hurt.status, hurt.poison]);
  let steps = 0;
  for (const _ of g.camp(1.0)) { steps++; assert.ok(hurt.hp === 100 && hurt.status === 'ok' && !hurt.poison, '治る途中で手が区切られている'); }
  assert.deepEqual(seen.slice(1, 3), [[`${back.name}は僧Lv6〈生命の恩寵〉を2回唱えた。`, 100, 'paralyzed', true], [`${hurt.name}の麻痺と毒が治った。`, 100, 'ok', false]]);
  assert.ok(!seen.some(([t]) => t.includes('完全に回復')));
  assert.ok(steps > 0);
});

// 迷宮に入った直後（前の野営から間がない）に、仲間が1人倒れている・動けない場面から数手進める
function fallenRun(status, priestMp) {
  const { g, back, hurt } = campParty();
  back.level = 13; back.mp.priest = priestMp;
  Object.assign(g, { location: 'dungeon', floor: 1, mode: 'explore', lairsCleared: [], lairsFled: [], lairBreak: null, dir: 0 });
  g.x = g.F.up.x; g.y = g.F.up.y;
  hurt.status = status;
  if (status === 'dead') hurt.hp = 0;
  const lines = [];
  g.onLog = (t) => lines.push(t);
  const it = g.dungeon();
  for (let i = 0; i < 40 && g.location === 'dungeon' && !g.battle && g.stats.steps < 1; i++) it.next();
  return { g, hurt, lines };
}

for (const [status, name] of [['dead', '倒れた'], ['stoned', '石化した'], ['paralyzed', '麻痺した']]) {
  test(`${name}仲間を野営で治せるなら、帰還を決める前に治し、寺院へは帰らない`, () => {
    const { g, hurt, lines } = fallenRun(status, [9, 9, 9, 9, 9, 9, 9]);
    assert.equal(hurt.status, 'ok', lines.join('\n'));
    assert.ok(!lines.some(t => t.includes('仲間の治療が必要だ')), lines.join('\n'));
    assert.notEqual(g.mode, 'return');
  });
}

test('野営で手当てした直後にまた傷を負っても、歩き出す前に手当てする', () => {
  const { g, back } = campParty();
  back.level = 13; back.mp.priest = [9, 9, 9, 9, 9, 9, 9];
  Object.assign(g, { location: 'dungeon', floor: 1, mode: 'explore', lairsCleared: [], lairsFled: [], lairBreak: null, dir: 0 });
  g.x = g.F.up.x; g.y = g.F.up.y;
  const camps = [];   // 野営したときの歩数
  g.onLog = (t) => { if (t === 'パーティは野営して傷を手当てした。') camps.push(g.stats.steps); };
  const it = g.dungeon();
  // 半分未満の仲間はいないが、全体では75%を下回る傷
  const wound = () => { for (const c of g.party) c.hp = 60; };
  wound();
  for (let i = 0; i < 200 && !camps.length; i++) it.next();
  for (let i = 0; i < 200 && g.stats.steps < 1; i++) it.next();
  assert.deepEqual(camps, [0]);
  wound();
  for (let i = 0; i < 200 && g.stats.steps < 2; i++) it.next();
  assert.deepEqual(camps, [0, 1]);
});

for (const [hp, heals] of [[49, true], [50, false]]) {
  test(`全体の傷が浅いとき、HPが${hp}%の仲間が1人いれば、歩き出す前に手当て${heals ? 'する' : 'しない'}`, () => {
    const { g, back, hurt } = campParty();
    back.level = 13; back.mp.priest = [9, 9, 9, 9, 9, 9, 9];
    Object.assign(g, { location: 'dungeon', floor: 1, mode: 'explore', lairsCleared: [], lairsFled: [], lairBreak: null, dir: 0 });
    g.x = g.F.up.x; g.y = g.F.up.y;
    hurt.hp = hp;
    const it = g.dungeon();
    for (let i = 0; i < 200 && g.stats.steps < 1; i++) it.next();
    if (heals) assert.ok(hurt.hp >= 80, `HP ${hurt.hp}`); else assert.equal(hurt.hp, hp);
  });
}

test('倒れた仲間を治す呪文がなければ、寺院へ運ぶために引き返す', () => {
  const { g, lines } = fallenRun('dead', [9, 9, 9, 9, 0, 0, 0]);
  assert.ok(lines.includes('仲間の治療が必要だ。地上へ引き返す。'), lines.join('\n'));
  assert.equal(g.mode, 'return');
});

test('〈解毒の祈り〉が足りなければ、〈生命の恩寵〉を、傷の深い仲間より毒の仲間へ先に使う', () => {
  const { g, back, hurt } = campParty();
  const sick = g.party[1];
  hurt.hp = 50; sick.hp = 90; sick.poison = true;
  back.mp.priest = [0, 0, 0, 0, 0, 3, 0];
  assert.deepEqual(planned(g), [back, 'kaifuku', sick]);
  back.mp.priest[3] = 1;   // 〈解毒の祈り〉で足りるなら、傷の深い仲間へ
  assert.deepEqual(planned(g), [back, 'kaifuku', hurt]);
  back.mp.priest[3] = 0; hurt.hp = 20;   // 瀕死の仲間がいれば、そちらが先
  assert.deepEqual(planned(g), [back, 'kaifuku', hurt]);
});

test('傷がなくても、〈解毒の祈り〉が尽きていれば〈生命の恩寵〉で毒を治す。ただし帰還の1回分は残す', () => {
  const { g, back, hurt } = campParty();
  hurt.poison = true;
  back.mp.priest = [0, 0, 0, 0, 0, 2, 0];
  g.location = 'dungeon';
  assert.deepEqual(planned(g), [back, 'kaifuku', hurt]);
  back.mp.priest[5] = 1;
  assert.equal(planned(g), null);
});

test('毒を治しに帰るときは名前を並べず、宿屋に泊まると治った仲間を1人ずつ知らせる', () => {
  const { g, front, back, hurt } = campParty();
  for (const c of [front, back]) { c.level = 13; c.mp.priest = [9, 9, 9, 0, 9, 0, 9]; }   // 解毒に使える回数だけがない
  Object.assign(g, { location: 'dungeon', floor: 1, mode: 'explore', lairsCleared: [], lairsFled: [], lairBreak: null, dir: 0, bag: [] });
  g.x = g.F.up.x; g.y = g.F.up.y;
  front.poison = hurt.poison = true;
  const lines = [];
  g.onLog = (t) => lines.push(t);
  const cured = g.party.filter(c => c.poison).map(c => `${c.name}の毒が治った。`);
  const it = g.dungeon();
  for (let i = 0; i < 40 && g.mode !== 'return'; i++) it.next();
  assert.ok(lines.includes('仲間の治療が必要だ。地上へ引き返す。'), lines.join('\n'));
  assert.equal(g.goalText(), '仲間の治療をするため帰還する');
  g.location = 'town';
  for (const _ of g.town());
  assert.deepEqual(lines.filter(t => t.endsWith('の毒が治った。')).sort(), cured.sort(), lines.join('\n'));
  assert.ok(lines.indexOf('大部屋で1週間休んだ。') < lines.findIndex(t => t.endsWith('の毒が治った。')));
  assert.ok(![...g.party, ...g.reserve].some(c => c.poison));
});

test('続いている〈聖域の加護〉と〈浮遊〉を「保護、浮遊」と表示し、城下町に戻ると消える', () => {
  const { g, front } = campParty();
  const cast = (id) => { for (const _ of g.applyCampSpell(front, SPELL_BY_ID[id], null)); };
  g.dungeonAC = 0; g.dungeonFloat = false;
  assert.equal(g.buffText(), '');
  cast('ukimi');
  assert.equal(g.buffText(), '浮遊');
  cast('matoi');
  assert.equal(g.buffText(), '保護、浮遊');
  g.town().next();
  assert.equal(g.buffText(), '');
});

test('癒やしの呪文が尽きて傷が残れば、攻撃の呪文が残っていても引き返す。帰還の1回分は数えない', () => {
  const { g, back } = campParty();
  g.location = 'dungeon'; g.floor = 10; g.bag = [];
  // 実際にあった場面のHP（合計62%。いちばん傷ついた仲間は35%をわずかに上回る）
  const hp = [[130, 147], [59, 167], [85, 146], [121, 161], [79, 137], [75, 123]];
  g.party.forEach((c, i) => { [c.hp, c.maxhp] = hp[i]; c.level = 17; c.exp = 0; c.mp.mage = [9, 9, 9, 9, 9, 0, 0]; });
  back.mp.priest = [0, 9, 0, 0, 9, 1, 0];
  assert.equal(campPlan(g), null, '野営で唱えられる癒やしの呪文が残っている');
  assert.ok(partyCondition(g).healMP >= 0.15, 'MPの割合だけで帰る場面になっている');
  assert.equal(shouldReturn(g), '回復の呪文が尽きた');
  // 癒やしの呪文が残っているか、傷が浅ければ、探索を続ける
  back.mp.priest[0] = 1;
  assert.equal(shouldReturn(g), null);
  back.mp.priest[0] = 0;
  for (const c of g.party) c.hp = Math.ceil(c.maxhp * 0.7);
  assert.equal(shouldReturn(g), null);
});

test('毒消し薬は、〈解毒の祈り〉を唱えられる仲間がいないときだけ買い足す', () => {
  const buys = (spells) => {
    const { g, front, back } = campParty();
    for (const c of [front, back]) { c.level = 13; c.spells = spells; }
    for (const c of g.party) if (c !== front && c !== back) c.spells = [];
    g.location = 'town'; g.gold = 20000; g.bag = [];
    for (const _ of g.shop());
    return g.bag.filter(e => e.id === 'antidote').length;
  };
  assert.equal(buys(['hogushi', 'ooiyashi']), 2, '僧侶Lv3・Lv4の回数があっても、〈解毒の祈り〉を覚えていなければ買う');
  assert.equal(buys(['gedoku']), 0);
});

test('麻痺や毒は、呪文でも寺院でも「〇〇の麻痺が治った」の形で伝える', () => {
  const g = Game.newGame({}, 38), t = g.party[0];
  const cure = (id) => SPELLS.find(s => s.id === id);
  t.status = 'paralyzed'; t.poison = false;
  assert.equal(g.healOne(cure('hogushi'), t), `${t.name}の麻痺が治った。`);
  t.poison = true;
  assert.equal(g.healOne(cure('gedoku'), t), `${t.name}の毒が治った。`);
  for (const [status, name] of [['paralyzed', '麻痺'], ['stoned', '石化']]) {
    const lines = []; g.log = (x) => lines.push(x);
    t.status = status; g.gold = 1e6;
    for (const it = g.temple(); !it.next().done;);
    assert.ok(lines.some(x => new RegExp(`^寺院で${t.name}の${name}が治った。（\\d+G）$`).test(x)), lines.join('\n'));
  }
});

test('野営でも、〈解縛の祈り〉は麻痺だけ、〈解毒の祈り〉は毒だけを治す。両方あれば続けて唱える', () => {
  const { g, back, hurt } = campParty(), lines = [];
  g.onLog = (t) => lines.push(t);
  const sick = (slots) => { hurt.poison = true; hurt.status = 'paralyzed'; back.mp.priest = slots; lines.length = 0; for (const _ of g.camp()); };
  sick([0, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual([hurt.status, hurt.poison], ['ok', true]);
  assert.ok(lines.includes(`${hurt.name}の麻痺が治った。`));
  sick([0, 0, 0, 1, 0, 0, 0]);
  assert.deepEqual([hurt.status, hurt.poison], ['paralyzed', false]);
  assert.ok(lines.includes(`${hurt.name}の毒が治った。`));
  sick([0, 0, 1, 1, 0, 0, 0]);
  assert.deepEqual([hurt.status, hurt.poison], ['ok', false]);
});

// ---- 薬 ----
const bagOf = (...ids) => ids.map(id => ({ id, identified: true }));
const idsIn = (g) => g.bag.map(e => e.id).sort();
const campLog = (g) => { const lines = []; g.log = (t) => lines.push(t); for (const _ of g.camp()); return lines; };

test('薬の効き目は、対応する呪文と同じ', () => {
  const pairs = { potion: 'iyashi', highpotion: 'naoshi', antidote: 'gedoku', unparalyze: 'hogushi', elixir: 'kaifuku' };
  for (const [id, sp] of Object.entries(pairs)) assert.equal(ITEMS[id].use, SPELL_BY_ID[sp], id);
});

test('傷の深さに合う回復薬を選び、野営では黄金の霊薬を取っておく', () => {
  const { g, hurt } = campParty();
  const pick = (hp, maxhp, bag, save) => { hurt.hp = hp; hurt.maxhp = maxhp; g.bag = bagOf(...bag); const i = healPotion(g, hurt, save); return i < 0 ? null : g.bag[i].id; };
  const all = ['elixir', 'highpotion', 'potion'];
  assert.equal(pick(6, 20, all), 'potion');        // 半分まで4
  assert.equal(pick(5, 30, all), 'highpotion');    // 半分まで10
  assert.equal(pick(10, 100, all), 'elixir');
  assert.equal(pick(10, 100, all, true), 'highpotion');
  assert.equal(pick(10, 100, ['elixir'], true), 'elixir');
  assert.equal(pick(10, 100, ['antidote', 'unparalyze']), null);
  g.bag = [{ id: 'potion', identified: false }];
  assert.equal(healPotion(g, hurt), -1, '未鑑定の薬は使わない');
});

test('呪文で治せない麻痺は麻痺消し薬で、石化は黄金の霊薬で治し、引き返さない', () => {
  for (const [status, id, text] of [['paralyzed', 'unparalyze', '麻痺'], ['stoned', 'elixir', '石化']]) {
    const { g, hurt } = campParty();
    g.location = 'dungeon'; g.floor = 4; hurt.status = status;
    g.bag = [];
    assert.equal(shouldReturn(g), '仲間の治療が必要だ');
    g.bag = bagOf('potion', id);
    const lines = campLog(g);
    assert.ok(lines.some(t => t.includes(`を使った。`) && t.includes(ITEMS[id].name)), lines.join('/'));
    assert.ok(lines.some(t => t.endsWith(`${hurt.name}の${text}が治った。`)), lines.join('/'));
    assert.deepEqual([hurt.status, idsIn(g)], ['ok', ['potion']]);
  }
});

test('〈解縛の祈り〉の残る仲間がいれば麻痺消し薬は使わず、その人が麻痺したら先に薬で治して、残りは呪文で治す', () => {
  const { g, back, hurt } = campParty();
  hurt.status = 'paralyzed'; back.mp.priest[2] = 2; g.bag = bagOf('unparalyze');
  campLog(g);
  assert.deepEqual([hurt.status, idsIn(g)], ['ok', ['unparalyze']]);
  hurt.status = back.status = 'paralyzed';
  campLog(g);
  assert.deepEqual([hurt.status, back.status, idsIn(g), back.mp.priest[2]], ['ok', 'ok', [], 0]);
});

test('黄金の霊薬は、傷も毒も石化もまとめて治す', () => {
  const { g, front, hurt } = campParty();
  const lines = []; g.log = (t) => lines.push(t);
  hurt.hp = 10; hurt.poison = true; hurt.status = 'stoned'; g.bag = bagOf('elixir');
  g.usePotion(0, front, hurt);
  assert.deepEqual([hurt.hp, hurt.poison, hurt.status, g.bag.length], [100, false, 'ok', 0]);
  assert.deepEqual(lines, [`${front.name}は黄金の霊薬を使った。${hurt.name}の傷が完全に回復した。`, `${hurt.name}の石化と毒が治った。`]);
});

test('薬を買い足す数と、買うのに要る余裕', () => {
  const buys = (gold, spells) => {
    const { g, front, back } = campParty();
    for (const c of [front, back]) { c.level = 13; c.spells = []; }
    for (const c of g.party) if (c !== front && c !== back) c.spells = [];
    spells.forEach((s, i) => { [front, back][i].spells = s; });
    if (!front.spells.length) front.mp.priest = [0, 0, 0, 0, 0, 0, 0];
    g.location = 'town'; g.bag = []; g.gold = 1e6; for (const _ of g.shop());   // 装備を先にそろえる
    g.bag = []; g.gold = g.goldReserve() + gold; for (const _ of g.shop());
    return ['potion', 'antidote', 'unparalyze', 'highpotion'].map(id => g.bag.filter(e => e.id === id).length);
  };
  assert.deepEqual(buys(20000, [[], []]), [4, 2, 2, 2]);
  assert.deepEqual(buys(20000, [[], ['hogushi', 'gedoku']]), [4, 0, 1, 2]);   // 使い手が1人なら、その人の麻痺に備えて1個
  assert.deepEqual(buys(300, [[], []]), [0, 0, 0, 0]);
  assert.deepEqual(buys(500, [[], []]), [2, 0, 0, 0]);
});
