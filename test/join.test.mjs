// 参加の設定（おまかせ・優先して参加・酒場で待機）：町に戻ったときの入れ替え・補充・控えの整理
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RESERVE_MAX, REST_MAX } from '../src/game.js';
import { exportSave, importSave } from '../src/savefile.js';
import { R } from '../src/rng.js';
import { SPELLS } from '../src/data.js';

// 全員Lv15の健康なパーティと、控えを作る関数
function setup() {
  R.s = 1;
  const g = Game.newGame({ composition: 'melee' }, 1);
  ['fighter', 'fighter', 'fighter', 'thief', 'priest', 'mage'].forEach((cls, i) => Object.assign(g.party[i], { cls, level: 15, maxhp: 60, hp: 60, align: 'N', goal: 'none', history: [], learned: [] }));
  let id = 900;
  const spare = (i, o = {}) => { const c = { ...structuredClone(g.party[i]), id: ++id, name: `控え${id}`, ...o }; g.reserve.push(c); return c; };
  return { g, P: [...g.party], spare };
}
const LOW = { level: 3, maxhp: 15, hp: 15 };
const town = (g) => { for (const _ of g.temple()); for (const _ of g.fillParty()); };
const trappers = (g) => g.party.filter(c => ['thief', 'ninja'].includes(c.cls));

test('待機にした仲間は外れ、役目の合う控えが入り、選び直すまで戻らない', () => {
  const { g, P, spare } = setup();
  const r = spare(3, LOW);
  assert.ok(g.setJoin(P[3], 'rest'));
  town(g);
  assert.ok(g.reserve.includes(P[3]) && g.party.includes(r) && g.party.length === 6);
  town(g);
  assert.ok(g.reserve.includes(P[3]), '控えよりレベルが高くても戻らない');
  g.setJoin(P[3], 'auto');
  town(g);
  assert.ok(g.party.includes(P[3]) && g.reserve.includes(r), 'おまかせに戻せば復帰する');
});

test('罠を外せる仲間が全員待機なら、新人を雇う', () => {
  const { g, P, spare } = setup();
  const r = spare(3);
  g.setJoin(P[3], 'rest'); g.setJoin(r, 'rest');
  town(g);
  assert.equal(g.party.length, 6);
  assert.equal(trappers(g).length, 1);
  assert.equal(trappers(g)[0].level, 1);
});

test('盗賊が抜けた最後の1枠は、僧侶系と魔術師系が0.5ずつ足りなくても、盗賊系で埋める', () => {
  for (const composition of ['melee', 'attack', 'heal', 'standard']) {
    const { g, P, spare } = setup();
    g.settings.composition = composition;
    // 戦士系3・僧侶系1.5・魔術師系0.5：元僧侶の侍2人、侍2人、司教
    const heal = SPELLS.find(s => s.school === 'priest' && s.effect === 'heal').id;
    for (const i of [0, 1, 2, 4]) P[i].cls = 'samurai';
    for (const i of [0, 1]) P[i].learned = [heal];
    P[5].cls = 'bishop';
    const bishop = spare(5, { level: 20 }), thief = spare(3, LOW);
    g.reserve = [];
    g.party = P.filter((_, i) => i !== 3);
    const five = [...g.party];
    for (const _ of g.fillParty());
    assert.equal(trappers(g).length, 1, `${composition}：新人`);
    // 控えに強い司教と弱い盗賊がいれば、盗賊を呼び戻す
    g.party = five; g.reserve = [bishop, thief];
    for (const _ of g.fillParty());
    assert.ok(g.party.includes(thief), `${composition}：控え`);
  }
});

test('全員を待機にしても、新人6人で続けられる', () => {
  const { g, P } = setup();
  for (const c of P) g.setJoin(c, 'rest');
  town(g);
  assert.equal(g.party.length, 6);
  assert.deepEqual(new Set(g.reserve), new Set(P));
});

test('優先の仲間は、レベルが低くても同じ役目の仲間と入れ替わり、そのあと外されない', () => {
  const { g, P, spare } = setup();
  const r = spare(5, LOW);
  town(g);
  assert.ok(g.reserve.includes(r), 'おまかせなら入らない');
  g.setJoin(r, 'first');
  town(g); town(g);
  assert.ok(g.party.includes(r) && g.reserve.includes(P[5]));
  assert.ok(g.party.includes(P[4]) && g.party.includes(P[3]), '僧侶と盗賊は残る');
});

test('優先の仲間が多すぎれば、有用な者から入る', () => {
  const { g, spare } = setup();
  const [a, b] = [spare(5, LOW), spare(5, { level: 8, maxhp: 30, hp: 30 })];
  g.setJoin(a, 'first'); g.setJoin(b, 'first');
  town(g);
  assert.ok(g.party.includes(b) && g.reserve.includes(a));
});

test('倒れたまま治せない待機の仲間は、寺院に安置される', () => {
  const { g, P } = setup();
  Object.assign(P[0], { status: 'dead', hp: 0 }); g.gold = 0;
  g.setJoin(P[0], 'rest');
  town(g);
  assert.ok(g.reserve.includes(P[0]) && g.party.length === 6);
});

test('待機は10人まで。待機の仲間は、控えがあふれても引退・埋葬されない', () => {
  const { g, P, spare } = setup();
  g.gold = 0;
  const rest = Array.from({ length: REST_MAX }, (_, i) => spare(0, { ...LOW, ...(i ? {} : { status: 'dead', hp: 0 }) }));
  for (const c of rest) assert.ok(g.setJoin(c, 'rest'));
  assert.equal(g.canJoin(P[0], 'rest'), false);
  assert.equal(g.setJoin(P[0], 'rest'), false);
  assert.equal(P[0].join, undefined);
  assert.ok(g.canJoin(rest[0], 'rest'), 'すでに待機の仲間は、そのまま選べる');
  for (let i = 0; i < 15; i++) spare(0, { level: 10 });
  town(g);
  assert.equal(g.reserve.length, RESERVE_MAX);
  assert.ok(rest.every(c => g.reserve.includes(c)));
  g.setJoin(rest[0], 'auto');
  assert.ok(g.setJoin(P[0], 'rest'), '1人外せば、また選べる');
});

test('参加の設定は、セーブの書き出しと読み込みで残る', async () => {
  const { g, P } = setup();
  g.setJoin(P[0], 'rest'); g.setJoin(P[1], 'first');
  const { raw } = await importSave(await exportSave(g.serialize()));
  const c = Game.deserialize(raw).party;
  assert.deepEqual(c.slice(0, 3).map(x => x.join), ['rest', 'first', undefined]);
});

// レアの剣と店売りの剣、金色の盾を持たせる
const arm = (c) => Object.assign(c.equip, { weapon: { id: 'starsword', identified: true }, shield: { id: 'wardshield', identified: true }, armor: { id: 'leather', identified: true } });
const logsOf = (g) => { const t = []; g.onLog = (x) => t.push(x); return t; };

test('待機・入れ替わり・安置で外れる仲間は、レアだけを袋に置いていく', () => {
  const cases = {
    待機: (g, c) => g.setJoin(c, 'rest'),
    入れ替わり: (g, c, spare) => { const level = 40; spare(0, { level, maxhp: 60, hp: 60 }); Object.assign(c, { level: 5 }); },
    安置: (g, c) => { Object.assign(c, { status: 'dead', hp: 0 }); g.gold = 0; },
  };
  for (const [name, leave] of Object.entries(cases)) {
    const { g, P, spare } = setup();
    const c = P[0];
    leave(g, c, (i, o) => { const r = spare(i, o); for (const k in r.equip) r.equip[k] = null; return r; });
    arm(c);
    const logs = logsOf(g);
    town(g);
    assert.ok(g.reserve.includes(c), name);
    assert.deepEqual([c.equip.weapon, c.equip.shield, c.equip.armor.id], [null, null, 'leather'], name);
    for (const id of ['starsword', 'wardshield']) assert.equal(g.bag.filter(e => e.id === id).length, 1, name);
    const i = logs.findIndex(t => t.startsWith(c.name) && /待機することになった|安置され/.test(t));
    assert.deepEqual(logs.slice(i + 1, i + 3), [`${c.name}の星銀の剣を外した。`, `${c.name}の聖堂騎士の盾を外した。`], name);
    g.equipFromBag();
    assert.ok(g.party.some(x => x.equip.weapon?.id === 'starsword'), `${name}：残った仲間が使う`);
  }
});

test('町で治ってパーティに残る仲間からは、何も外さない', () => {
  const { g, P } = setup();
  arm(P[0]);
  Object.assign(P[0], { status: 'paralyzed' }); g.gold = 1e6;
  town(g);
  assert.ok(g.party.includes(P[0]) && P[0].equip.weapon.id === 'starsword');
});

test('前から控えにいる仲間が持つレアも、次に町へ戻ったときに袋へ移る', () => {
  const { g, spare } = setup();
  const r = spare(0, LOW);
  arm(r);
  town(g);
  assert.equal(r.equip.weapon, null);
  assert.equal(r.equip.armor.id, 'leather');
});

// 編成の見直し（setup は直接戦闘重視：戦士系3・僧侶系1・魔術師系1・盗賊系1）
test('6人そろっていても盗賊系がいなければ、余っている系統のいちばん弱い仲間と入れ替える', () => {
  for (const withSpare of [true, false]) {
    const { g, P, spare } = setup();
    Object.assign(P[3], { cls: 'fighter', level: 5, maxhp: 20, hp: 20, spells: [] });
    const thief = withSpare ? spare(3, { ...LOW, cls: 'thief' }) : null;
    const logs = logsOf(g);
    town(g);
    assert.equal(g.party.length, 6);
    assert.equal(trappers(g).length, 1);
    if (thief) assert.ok(g.party.includes(thief), '新人より控えが先');
    assert.ok(g.reserve.includes(P[3]) && P[3].join === undefined, '外れても「参加」は変わらない');
    const i = logs.indexOf('盗賊系が足りないので、編成を見直した。');
    assert.ok(i >= 0);
    assert.equal(logs[i + 1], `${P[3].name}は酒場で待機することになった。`);
    const now = new Set(g.party);
    town(g);
    assert.deepEqual(new Set(g.party), now, '次の帰還で元に戻らない');
  }
});

test('侍4人・司教2人なら、弱いほうの司教が外れて盗賊系が入り、僧侶系と魔術師系が0.5ずつ足りなくても続けては入れ替えない', () => {
  const { g, P } = setup();
  g.settings.composition = 'heal';
  const heal = SPELLS.find(s => s.school === 'priest' && s.effect === 'heal').id;
  for (const i of [0, 1, 2, 3]) P[i].cls = 'samurai';
  for (const i of [0, 1]) P[i].learned = P[i].spells = [heal];
  for (const i of [4, 5]) P[i].cls = 'bishop';
  Object.assign(P[5], { level: 5, maxhp: 22, hp: 22 });
  town(g); town(g);
  assert.deepEqual(P.filter(c => !g.party.includes(c)), [P[5]]);
  assert.equal(trappers(g).length, 1);
});

test('編成が方針どおりか、不足が1人分に届かなければ、見直さない', () => {
  for (const cls of ['thief', 'ninja']) {   // 忍者は盗賊系0.5人分
    const { g, P } = setup();
    P[3].cls = cls;
    town(g);
    assert.deepEqual(new Set(g.party), new Set(P), cls);
  }
});

test('編成の見直しでは、優先の仲間・育て直し中の仲間・ただ一人の回復役を外さず、1回の帰還で1人だけ入れ替える', () => {
  const { g, P } = setup();
  for (const i of [3, 5]) P[i].cls = 'fighter';   // 戦士系5・僧侶系1：盗賊系と魔術師系がいない
  Object.assign(P[0], LOW); g.setJoin(P[0], 'first');
  Object.assign(P[1], LOW, { history: ['mage'] });
  Object.assign(P[4], LOW);
  P[2].level = 12;
  town(g);
  assert.deepEqual(P.filter(c => !g.party.includes(c)), [P[2]]);
  town(g);
  assert.equal(P.filter(c => !g.party.includes(c)).length, 2);
  assert.equal(g.lackOf(g.party), 0);
  for (const i of [0, 1, 4]) assert.ok(g.party.includes(P[i]));
});

test('全員が優先なら、編成がずれていても外さない', () => {
  const { g, P } = setup();
  P[3].cls = 'fighter';
  for (const c of P) g.setJoin(c, 'first');
  town(g);
  assert.deepEqual(new Set(g.party), new Set(P));
});

test('見直しの途中のどこで保存しても、仲間は失われない', () => {
  const { g, P } = setup();
  P[3].cls = 'fighter';
  for (const _ of g.fillParty()) {
    const d = Game.deserialize(g.serialize()), ids = [...d.party, ...d.reserve].map(c => c.id);
    assert.ok(P.every(c => ids.filter(id => id === c.id).length === 1));
  }
});

test('空きの補充では、強い控えがいても、1人分足りない系統を埋めるほうを先にし、入れた仲間をすぐ外さない', () => {
  const { g, P, spare } = setup();
  g.settings.composition = 'standard';   // 戦士系2・僧侶系1.5・魔術師系1.5・盗賊系1
  const [strong, weak] = [spare(4, { level: 30 }), spare(0, LOW)];
  strong.cls = 'bishop'; weak.cls = 'fighter';
  g.party = P.filter((_, i) => i !== 0 && i !== 1);   // 戦士・盗賊・僧侶・魔術師
  P[2].cls = 'mage';                                   // 戦士系が2人足りず、空きも2人
  const logs = logsOf(g);
  for (const _ of g.fillParty());
  assert.ok(g.party.includes(weak) && !g.party.includes(strong));
  assert.ok(g.lacks(g.party).W < 1);
  assert.ok(!logs.some(t => t.includes('見直した')));
});
