// 画面・入力・メインループ
import { TEMPERS } from './temper.js';
import { floorName } from './floorname.js';
import { Game, SAVE_KEY, FORMATIONS, formationKey, formationText, ALIGN_POLICIES, FRIENDLY_POLICIES, RESERVE_MAX, REST_MAX, JOIN_NAMES, joinOf, HURT_HP } from './game.js';
import { DYING_HP, POLICIES, SPELL_USE, partyLevel, goalOf, goalReachable } from './ai.js';
import { drawView, drawMap, drawBattle, drawChest, poseOf, preloadSprites, preloadChest, preloadTown } from './render.js';
import { MONSTERS } from './monsters.js';
import { untoldUnits } from './combat.js';
import { loadNameOverrides } from './names.js';
import { CLASSES, RACES, ALIGN_NAMES, STAT_NAMES, STATS, STATUS_NAMES } from './data.js';
import { ITEMS, SLOTS, SLOT_NAMES, itemName, BAG_MAX, rareNames } from './items.js';
import { charAC, conditionsOf, rowOf, needsCure, expNext, maxSlots, knownSpells, isAlive, weaponDice } from './character.js';
import { diceStr } from './rng.js';
import { exportSave, importSave, SaveFileError } from './savefile.js';

const $ = (s) => document.querySelector(s);
// 文字が変わったときだけ書き換える。要素がなくても止まらない（公開直後に古い index.html が残っていても描画を続ける）
const setText = (s, t) => { const el = $(s); if (el && el.textContent !== t) el.textContent = t; };
const view = $('#view'), mapC = $('#map'), logEl = $('#log');
const vctx = view.getContext('2d'), mctx = mapC.getContext('2d');

// 速度：「速度×2」「速度×4」の2つのボタンのオン・オフの組み合わせで、×1・×2・×4・×8
const SPEEDS = [
  { label: '×1', ms: 350 }, { label: '×2', ms: 175 }, { label: '×4', ms: 88 }, { label: '×8', ms: 44 },
];

let game = null, runner = null, paused = false;
let held = false;   // 記録・設定・ステータスなどの窓を開いているあいだは時間を止める。paused（一時停止ボタン）は変えないので、閉じれば開く前の状態に戻る
let pendingLogs = [];
let mapZoom = false; // 地図の拡大表示（現在地のまわり）
let mapFloor = null;  // 地図で見ている階（null：現在地。別の階は全体表示だけ）

const BACKUP_KEY = SAVE_KEY + '.backup';   // 別のセーブを読み込む前の冒険
const BROKEN_KEY = SAVE_KEY + '.broken';   // 起動時に読めなかった保存
let leaving = false;   // セーブを入れ替えて読み込み直すところ（今の冒険で上書きしないよう、もう保存しない）

function boot() {
  const saved = localStorage.getItem(SAVE_KEY);
  if (saved) {
    try { game = Game.deserialize(saved); }
    catch (e) {
      console.error(e); game = null;
      // 読めなかった保存は、新しい冒険で上書きされる前に別の名前で残しておく
      try { localStorage.setItem(BROKEN_KEY, saved); } catch (e2) { console.warn('keep failed', e2); }
    }
  }
  if (!game) game = Game.newGame({});
  attach();
  for (const l of game.logs.slice(-150)) appendLog(l.text, l.cls);
  // 再開の印はログにも残す（ログをコピーしたとき、どこで読み込み直したかわかるように）
  if (saved && game.logs.length) { game.logs.push({ text: '（前回の続きから再開）', cls: 'sys' }); appendLog('（前回の続きから再開）', 'sys'); }
}

const VICTORY_WAIT = 1500;
function attach() {
  runner = game.run();
  logQueue.length = 0; shownParty = null;   // 前の冒険の、まだ出していない行
  game.onLog = (text, cls, fx) => pendingLogs.push([text, cls, fx, fx?.rows || partyRows()]);
  game.partyRows = partyRows;
  game.onSave = () => save();
  // 迷宮制覇：どの速度でも、最後のログ（報奨金）を少し見せてから窓を開く（その間も進行は止める。「一時停止中」は出さない）
  game.onVictory = () => {
    const g = game;
    paused = true; autoPaused = false; save();
    setTimeout(() => { if (game !== g) return; paused = true; updateSpeedLabel(); openVictory(); }, VICTORY_WAIT);
  };
  updateSpeedLabel();
}

// 戦闘中と宝箱の途中は保存しない（途中の状態は保存できないので、再開すると戦闘や宝箱が消えてしまう。直前の保存から再開させる）
// 迷宮の主を倒した印（✦）。回数を持つ前の保存では、経歴に撃破があれば1回とみなす
function bossMarks(c) { return c.bossKills ?? ((c.bio || []).some(b => b.boss) ? 1 : 0); }
// キャラ詳細では、1回は印だけ、2回からは「✦2」のように数字を添える。パーティ欄は幅が狭いので、回数によらず印1つ
function markHtml(c, compact) {
  const n = bossMarks(c);
  if (!n) return '';
  const t = !compact && n >= 2 ? `✦${n}` : '✦';
  return `<span class="bossMark">${t}</span>`;
}
// パーティ欄・控えの表・制覇の記録・コピーするログの「職」：種族-職業(何職目か)-性格-気質。人柄を表す性格と気質を並べる。どれも頭の1文字で表す（気質の6つは頭文字がすべて違う）
function clsLabel(c) {
  return `${RACES[c.race].name[0]}-${CLASSES[c.cls].ab}(${(c.history ? c.history.length : 0) + 1})-${ALIGN_NAMES[c.align][0]}-${TEMPERS[c.temper].name[0]}`;
}
function save() {
  if (leaving || !game || game.battle || game.chestView) return;
  try { localStorage.setItem(SAVE_KEY, game.serialize()); } catch (e) { console.warn('save failed', e); }
}

// ---- メインループ ----
let acc = 0, last = performance.now(), wait = 0, lastSave = Date.now();
function frame(now) {
  const dt = Math.min(1000, now - last); last = now;
  if (!paused && !held) {
    const sp = SPEEDS[game.settings.speed] || SPEEDS[1];
    if (sp.ms === 0) {
      // 最速：1フレームあたり最大40手（約2400手/秒）
      const t0 = performance.now();
      for (let i = 0; i < 40 && performance.now() - t0 < 12 && !paused; i++) step();
    } else {
      acc += dt;
      let guard = 0;
      // 1手で何行もログが出たときは、1行ずつ順に表示する（その間はゲームを進めない）
      while (!paused && acc >= sp.ms * Math.max(1, wait) && guard++ < 50) {
        acc -= sp.ms * Math.max(1, wait);
        if (!logQueue.length) wait = step();
        if (logQueue.length) { const [t, c, w, fx, rows] = logQueue.shift(); appendLog(t, c); applyFx(fx, sp.ms * w); shownParty = logQueue.length ? rows : null; wait = w; }
      }
    }
  }
  if (Date.now() - lastSave > 20000) { lastSave = Date.now(); save(); }
  render();
  requestAnimationFrame(frame);
}
// 1手進める。戻り値は次の手までの間（手の数）。
// 歩くだけの手（ログなし）は1手。ログが出た手は、1行につき2手、重要なメッセージは3手（複数行なら合計）
// 重要なメッセージ：敵の出現、仲間が倒れた・灰・失われた、全滅、迷宮制覇、戦闘の勝利、
// レベルアップと転職（数値の変化・覚えた呪文・外した装備の行も含めて全部）。物語の行（game.tell）は、文面ではなく fx の印（important）で決める
const IMPORTANT = /と遭遇した|と対峙した|は死んだ|灰になった|は失われた|全滅した|老衰|戦闘に勝利した|レベル\d+に上がった|^HP \d|の呪文を覚えた|に転職した|は忍者になった！$|^年齢 \d|^レベル \d|は装備できなくなった/;
// ログは表示待ちの列（logQueue）に入れ、メインループが1行ずつ、その行の間をあけて表示する
const logQueue = [];
// 1手で何行もログが出るときは、パーティ欄に、いま出ている行のときの姿を見せる（最後の行が出たら null に戻し、いまの仲間をそのまま見せる）
let shownParty = null;
const partyRows = () => game.party.map(c => ({ c, ...rowOf(c, game.acBuff(c)) }));
function step() {
  const before = pendingLogs.length;
  const r = runner.next();
  const weight = typeof r.value === 'number' ? r.value : 1;
  for (const [t, c, fx, rows] of pendingLogs.splice(before)) logQueue.push([t, c, fx?.important || IMPORTANT.test(t) ? 3 : 2, fx, rows]);
  return weight;
}

// ---- 強調表示 ----
// ログの行を出すときに、その行で行動した者（a）を印し、影響を受けた者（t）を短いあいだ光らせる。
// 戦闘中は、行動した者の印を次の行動まで残す。戦闘の外（宿屋・寺院・野営など）では、光と同じく少しで消す。
// 状態は game.fx に置き、パーティ欄（main.js）と戦闘画面（render.js）が読む。戦闘が始まる・終わると消す
function applyFx(fx, lineMs) {
  if (!fx) return;
  const now = performance.now();
  const ctx = game.battle || null;
  const st = game.fx || (game.fx = { actor: null, actorUntil: 0, actorAt: 0, hits: [], looks: new Map() });
  if (fx.look) st.looks.set(...fx.look);
  if (st.battle !== ctx) { st.battle = ctx; st.actor = null; st.hits = []; }
  const dur = Math.max(200, Math.min(700, lineMs * 0.9));   // 次の行が出る少し前に消える
  if (fx.end) st.actor = null;
  if (fx.a) { st.actor = fx.a; st.actorAt = now; st.actorDur = dur; st.actorUntil = ctx ? Infinity : now + dur; }
  st.hits = st.hits.filter(h => h.until > now);
  for (const [who, kind] of fx.t || []) st.hits.push({ who, kind, at: now, until: now + dur });
}
// 仲間 c について、いま行動中か・光らせる種類（なければ null）
function partyFx(c) {
  const st = game.fx;
  if (!st || st.battle !== (game.battle || null)) return { act: false, hit: null };
  const now = performance.now();
  const h = st.hits.find(x => x.who.p === c.id && x.until > now);
  return { act: !!(st.actor && st.actor.p === c.id && st.actorUntil > now), hit: h ? h.kind : null };
}

// ---- 視点アニメーション ----
// ゲーム内の位置・向きが1歩分変わったら、カメラを補間して滑らかに動かす
const anim = { from: null, to: null, t0: 0, dur: 0 };
const ease = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
function angDiff(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }
function camAt(now) {
  if (!anim.to) return null;
  const t = anim.dur > 0 ? Math.min(1, (now - anim.t0) / anim.dur) : 1;
  if (t >= 1) return anim.to;
  const e = ease(t), A = anim.from, B = anim.to;
  return { ...B, x: A.x + (B.x - A.x) * e, y: A.y + (B.y - A.y) * e, a: A.a + angDiff(A.a, B.a) * e };
}
function updateCam(now) {
  const target = poseOf(game);
  const prev = anim.to;
  if (!prev || prev.x !== target.x || prev.y !== target.y || prev.a !== target.a || prev.floor !== target.floor || prev.loc !== target.loc) {
    const cur = camAt(now) || target;
    const sp = SPEEDS[game.settings.speed] || SPEEDS[1];
    const step = prev && prev.floor === target.floor && prev.loc === target.loc && target.loc === 'dungeon'
      && Math.abs(prev.x - target.x) + Math.abs(prev.y - target.y) <= 1;
    anim.from = step ? cur : target;
    anim.to = target;
    anim.t0 = now;
    anim.dur = step && sp.ms >= 40 ? Math.min(320, sp.ms * 0.8) : 0;
  }
  return camAt(now);
}

// ---- 描画 ----
let lastPartyHtml = '';
function render() {
  // 戦闘中（戦闘後の宝箱を開けてアイテムを得るまで）は、上段の横幅いっぱいの戦闘画面（地図と情報は隠す）。
  // 画面の切り替えを先に行ってから大きさを測る（後だと、切り替えた最初の1コマが前の大きさで描かれ、
  // 引き伸ばされて表示されたあと、次のコマで縮んで見える）
  const battleScreen = !!(game.battle || game.chestView);
  $('#stage').classList.toggle('battle', battleScreen);
  const rect = view.getBoundingClientRect();
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
  if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
  if (game.battle) drawBattle(vctx, game, w, h, dpr, untoldUnits(logQueue.map(([, , , fx]) => fx)));
  else if (game.chestView) drawChest(vctx, game, w, h, dpr);
  else drawView(vctx, game, w, updateCam(performance.now()), h);

  if (!battleScreen) {
    const mr = mapC.getBoundingClientRect();
    const ms = Math.round(mr.width * dpr);
    if (ms > 0) {
      if (mapC.width !== ms) { mapC.width = ms; mapC.height = ms; }
      drawMap(mctx, game, ms, mapFloor === null && mapZoom ? 9 : 0, mapFloor);
    }
  }

  // 迷宮画面の上のロケーション欄（城下町／階と階の名前）
  const town = game.location === 'town';
  setText('#locFloor', town ? game.towns.town : `地下${game.floor}階`);
  // 城下町では今いる施設（商店・宿屋など）を、迷宮では階の名前を横に出す
  setText('#locName', town ? (game.townState || '') : floorName(game.seed, game.floor));
  updateMapNav();
  // 地図の下の情報欄
  setText('#infoGold', `所持金 ${game.gold.toLocaleString()}G`);
  setText('#infoBag', `持ち物 ${game.bag.length}/${BAG_MAX}個`);
  setText('#infoGoal', game.goalText ? game.goalText() : '');
  setText('#infoBuff', game.buffText());

  // ログ
  if (pendingLogs.length) {
    const tail = pendingLogs.slice(-80);
    pendingLogs = [];
    for (const [t, c] of tail) appendLog(t, c);
  }

  // パーティ
  let html = '';
  const rows = (shownParty || partyRows()).map(r => ({ ...r, ...game.fx?.looks.get(r.c.id) }));   // レベルアップと転職は、行ごとに決めた値で見せる
  for (const r of rows) {
    const fxc = partyFx(r.c);
    const cls = [isAlive(r) ? '' : 'dead', fxc.act ? 'act' : '', fxc.hit ? 'hit-' + fxc.hit : ''].filter(Boolean).join(' ');
    const pct = r.maxhp ? Math.max(0, r.hp / r.maxhp) : 0;
    const tone = (x) => (x < DYING_HP ? 'low' : x < HURT_HP ? 'mid' : 'ok');
    html += `<tr class="${cls}" data-i="${r.c.id}"><td>${r.c.name}${markHtml(r.c, true)}</td><td>${clsLabel(r)}</td><td>${r.level}</td><td>${r.ac}</td>`
      + `<td class="hp ${tone(pct)}">${r.hp}/${r.maxhp}</td><td class="mp ${tone(r.mp ?? 0)}">${r.mp === null ? '' : Math.round(r.mp * 100) + '%'}</td><td class="${needsCure(r.st) ? 'ill' : ''}">${r.st}</td></tr>`;
  }
  // 6人に満たないときも空の行で埋めて、パーティ欄（とメッセージ欄）の高さを変えない
  for (let i = rows.length; i < 6; i++) html += '<tr class="empty"><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>';
  if (html !== lastPartyHtml) { $('#party tbody').innerHTML = html; lastPartyHtml = html; }
  // 仲間の人数が変わる・戦闘画面になるなどで画面の配置が変わると、メッセージ欄の高さが変わって
  // いちばん下からずれ、「上へスクロールした」と見なされて一時停止してしまう。進行中は最新の行に合わせ直す
  if (!paused && logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight >= 4) logEl.scrollTop = logEl.scrollHeight;
}

// 能力値の変化（「力 12→13」）は、変化後の値を上がれば緑、下がれば赤で示す（レベルアップと転職の行）
function statLine(div, text) {
  let last = 0;
  for (const m of text.matchAll(/(\d+)→(\d+)/g)) {
    const at = m.index + m[1].length + 1;
    div.append(text.slice(last, at));
    const sp = document.createElement('span');
    sp.textContent = m[2];
    // 年齢は増えるほど不利なので、増えたら赤・減ったら緑（ほかは上がれば緑）
    const d = (Number(m[2]) - Number(m[1])) * (/年齢 $/.test(text.slice(last, m.index)) ? -1 : 1);
    if (d) sp.className = d > 0 ? 'up' : 'down';
    div.append(sp);
    last = at + m[2].length;
  }
  div.append(text.slice(last));
}
// 最上位品の名前を金色にする（ログの文中・持ち物・装備欄）
// ダメージの印（*軽減* *倍打*）もここで色を付ける。【】は以前の印（保存したログに残っている分）
const TAG_CLASS = { '*軽減*': 'tagHalf', '*倍打*': 'tagDouble', '【軽減】': 'tagHalf', '【倍打】': 'tagDouble' };
// 戦闘の数字：行は白のまま、ここだけ、味方が与えたダメージ・回復した量・得た経験値とお金と品物は緑、受けたダメージは赤にする
const DMG_RE = '\\d+(?:〜\\d+)?(?=のダメージ|吸い取った|回復)|経験値\\d+(?=を得た)|\\d+G(?=を手に入れた)|^.+(?=を見つけた。$)';
let rareKey = '', rareRe = null;
const rareRegExp = () => {
  const names = rareNames().sort((a, b) => b.length - a.length), key = names.join('\n');
  if (key !== rareKey) { rareKey = key; rareRe = new RegExp([...names, ...Object.keys(TAG_CLASS)].map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + '|' + DMG_RE, 'g'); }
  return rareRe;
};
function rareLine(div, text, cls) {
  const dmg = cls === 'hurt' || cls === 'bad' ? 'dmgIn' : 'dmgOut';
  let last = 0;
  for (const m of text.matchAll(rareRegExp())) {
    div.append(text.slice(last, m.index));
    const sp = document.createElement('span');
    sp.className = TAG_CLASS[m[0]] || rareClass(m[0]) || dmg; sp.textContent = m[0];
    div.append(sp);
    last = m.index + m[0].length;
  }
  div.append(text.slice(last));
}
// 最上位は金色（rare）、普通レアは水色（rare1）
const rareClass = (name) => rareNames(2).includes(name) ? 'rare' : rareNames(1).includes(name) ? 'rare1' : '';
const rareHTML = (name) => { const c = rareClass(name); return c ? `<span class="${c}">${name}</span>` : name; };
function appendLog(text, cls) {
  const div = document.createElement('div');
  if (cls === 'stats') statLine(div, text);
  else if (cls === 'turn') div.textContent = text.replace(/^── | ──$/g, '');   // 両側の線は style.css で引く
  else rareLine(div, text, cls);
  if (cls) div.className = cls;
  logEl.appendChild(div);
  while (logEl.children.length > 150) logEl.removeChild(logEl.firstChild);
  // 新しいメッセージが来たら常に最新まで移動する（過去ログを読むために上へスクロールすると自動で一時停止する）
  logEl.scrollTop = logEl.scrollHeight;
}

// ---- 操作 ----
function updateSpeedLabel() {
  // 古いセーブの速度（×16・最速）は×8に
  if (!(game.settings.speed >= 0 && game.settings.speed < SPEEDS.length)) game.settings.speed = SPEEDS.length - 1;
  const sp = game.settings.speed;
  $('#btnX2').classList.toggle('on', (sp & 1) !== 0);
  $('#btnX4').classList.toggle('on', (sp & 2) !== 0);
  $('#btnPause').textContent = paused ? '▶️' : '⏸️';
  $('#btnPause').classList.toggle('on', paused);
  $('#pauseMark').classList.toggle('hidden', !paused);
}
$('#btnPause').onclick = () => { paused = !paused; autoPaused = false; updateSpeedLabel(); };
// メッセージ欄を上へスクロールして過去のログを読んでいるあいだは自動で一時停止し、いちばん下まで戻したら再開する。
// （新しいメッセージで最下部へ移動したときのスクロールは、いちばん下なので止まらない）
// ボタンで止めた・再開したときは、スクロールで勝手に再開しない
let autoPaused = false;
logEl.addEventListener('scroll', () => {
  if (!game) return;
  const atBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 4;
  if (!atBottom && !paused) { paused = true; autoPaused = true; updateSpeedLabel(); }
  else if (atBottom && autoPaused) { paused = false; autoPaused = false; updateSpeedLabel(); }
}, { passive: true });
// 速度×2（1の位）と速度×4（2の位）をそれぞれオン・オフ。両方オンで×8、両方オフで×1
$('#btnX2').onclick = () => { game.settings.speed ^= 1; updateSpeedLabel(); };
$('#btnX4').onclick = () => { game.settings.speed ^= 2; updateSpeedLabel(); };
// 地図のタップで、現在地のまわりの拡大表示と、全体の表示を切り替える（地図の枠は右上のまま）
mapC.onclick = () => { if (mapFloor === null) mapZoom = !mapZoom; };   // 別の階を見ているときは拡大しない
// 地図の階の切り替え：▲ は上の（浅い）階、▼ は下の（深い）階、まん中は現在地に戻る。
// 歩いたことのある階だけを順にたどる（城下町は地下1階より上の扱い）
const mapFloors = () => Object.keys(game.known).map(Number).filter(f => game.known[f].some(v => v)).sort((a, b) => a - b);
const mapViewing = () => mapFloor ?? (game.location === 'dungeon' ? game.floor : 0);
function mapStep(dir) {
  const cur = mapViewing(), fs = mapFloors();
  const f = dir < 0 ? fs.filter(v => v < cur).pop() : fs.find(v => v > cur);
  if (f === undefined) return;
  mapZoom = false;
  mapFloor = game.location === 'dungeon' && f === game.floor ? null : f;
}
$('#mapPrev').onclick = () => mapStep(-1);
$('#mapNext').onclick = () => mapStep(1);
$('#mapHere').onclick = () => { mapFloor = null; mapZoom = false; };
function updateMapNav() {
  const fs = mapFloors();
  if (mapFloor !== null && ((game.location === 'dungeon' && mapFloor === game.floor) || !fs.includes(mapFloor))) mapFloor = null;
  const cur = mapViewing();
  $('#mapPrev').disabled = !fs.some(v => v < cur);
  $('#mapNext').disabled = !fs.some(v => v > cur);
  setText('#mapHere', mapFloor === null ? '現在地' : `B${mapFloor}F`);
}
$('#btnSettings').onclick = openSettings;
$('#btnInfo').onclick = openInfo;
$('#party tbody').onclick = (e) => {
  const tr = e.target.closest('tr');
  const c = tr && game.party.find(x => String(x.id) === tr.dataset.i);
  if (c) openChar(c);
};
$('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };

function openModal(html, cls = '') { held = true; const b = $('#modalBody'); b.className = cls; b.innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { held = false; $('#modal').classList.add('hidden'); }

function options(obj, cur) { return Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v.name || v}</option>`).join(''); }

// 行き先の選択肢：おまかせ・ランダム・巡回・到達済みの各階
function destOptions(cur) {
  const opts = [['auto', 'おまかせ（安全に行ける最深部）'], ['random', 'ランダム（到達済みの階から）']];
  for (let f = 1; f <= (game.deepest || 1); f++) opts.push([String(f), `地下${f}階から下りていく`]);
  return opts.map(([v, t]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${t}</option>`).join('');
}

function openSettings() {
  const s = game.settings;
  openModal(`<div class="sheetScroll"><h2>方針の設定</h2>
  <label>探索方針（撤退の早さ・挑む階の深さ）</label>
  <select id="sPolicy">${options(POLICIES, s.policy)}</select>
  <label>行き先</label>
  <select id="sDest">${destOptions(s.dest || 'auto')}</select>
  <label>友好的な相手への対応</label>
  <select id="sFriendly">${options(FRIENDLY_POLICIES, s.friendly || 'auto')}</select>
  <label>キャラ加入時の性格方針</label>
  <select id="sAlign">${options(Object.fromEntries(Object.entries(ALIGN_POLICIES).filter(([k]) => k !== 'auto' || (s.alignPolicy || 'auto') === 'auto')), s.alignPolicy || 'auto')}</select>
  <label>編成方針（新しい冒険と、町での編成に使用）</label>
  <select id="sComp">${options(FORMATIONS, formationKey(s))}</select>
  <div class="note" id="sCompGoal"></div>
  <h2>セーブデータ</h2>
  <label>別の端末で続きを遊ぶとき、控えを残すとき。</label>
  <button id="sSave">書き出し・読み込み</button>
  <h2>やり直し</h2>
  <label>上の構成で初期化して、最初から始めます。</label>
  <button id="sNew" class="danger">新しい冒険を始める</button></div>
  <div class="navRow"><button id="sClose">閉じる</button></div>`, 'sheet settings');
  const bind = (id, key) => { $(id).onchange = (e) => { game.settings[key] = e.target.value; save(); }; };
  bind('#sDest', 'dest'); bind('#sPolicy', 'policy'); bind('#sFriendly', 'friendly'); bind('#sAlign', 'alignPolicy'); bind('#sComp', 'composition');
  const showGoal = () => { $('#sCompGoal').textContent = `目標編成：${formationText(game.settings, game.seed)}`; };
  showGoal();
  $('#sComp').addEventListener('change', showGoal);
  $('#sClose').onclick = closeModal;
  $('#sSave').onclick = () => openSave();
  $('#sNew').onclick = () => {
    if (!confirm('本当に最初からやり直しますか？（今の冒険は消えます）')) return;
    const settings = { ...game.settings };
    game = Game.newGame(settings);
    mapFloor = null; mapZoom = false;
    logEl.innerHTML = '';
    for (const l of game.logs) appendLog(l.text, l.cls);
    attach(); save(); closeModal();
  };
}

// ---- セーブの書き出しと読み込み ----
// 今の冒険の保存データ（文字列）。戦闘中と宝箱の途中は、ブラウザに残っている直前の保存。なければ null
function currentSave() {
  if (!game.battle && !game.chestView) return game.serialize();
  try { return localStorage.getItem(SAVE_KEY); } catch (e) { return null; }
}
async function readBackup() {
  try { const t = localStorage.getItem(BACKUP_KEY); return t ? await importSave(t) : null; } catch (e) { return null; }
}
async function openSave(message = '') {
  const backup = await readBackup();
  openModal(`<div class="sheetScroll"><h2>セーブデータ</h2>
  <div id="vMsg" class="saveMsg" role="status"></div>
  <h3>書き出す</h3>
  <div class="note">今の冒険を文字にしてコピーします（過去のログは含みません）。戦闘中や宝箱を開けている途中なら、その直前の状態になります。</div>
  <button id="vCopy">コピーする</button>
  <h3>読み込む</h3>
  <textarea id="vText" rows="3" placeholder="コピーした文字をここに貼り付け" aria-label="書き出した文字" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
  <button id="vPaste">読み込む</button>
  <div class="note">内容を確かめてから切り替えます。</div>
  ${backup ? `<h3>元に戻す</h3><div class="note">最後に読み込んだときの、切り替える前の冒険が残っています。</div>
  <button id="vUndo">切り替える前の冒険に戻す</button>` : ''}</div>
  <div class="navRow"><button id="vBack">設定に戻る</button><button id="vClose">閉じる</button></div>`, 'sheet settings');
  const msg = $('#vMsg');
  const say = (text, bad = false) => { const el = msg; el.textContent = text; el.classList.toggle('bad', bad); el.scrollIntoView({ block: 'nearest' }); };
  if (message) say(message, true);
  $('#vCopy').onclick = async () => {
    const raw = currentSave();
    if (!raw) say('戦闘中のため書き出せません。戦闘が終わってから、もう一度試してください。', true);
    else if (await copyText(exportSave(raw))) say('コピーしました。別の端末のこの画面で貼り付けてください。');
    else say('コピーできませんでした。', true);
  };
  // 検査に通れば確認の画面へ。だめなら理由を出すだけ
  const load = async (text) => {
    try {
      const s = await importSave(text);
      if ($('#vMsg') === msg && !$('#modal').classList.contains('hidden')) openSaveConfirm(s);   // 調べているあいだに画面を離れていなければ
    }
    catch (e) {
      if (!(e instanceof SaveFileError)) console.error(e);
      say(`${e instanceof SaveFileError ? e.message : '読み込めませんでした。'}今の冒険はそのままです。`, true);
    }
  };
  $('#vPaste').onclick = () => load($('#vText').value);
  if (backup) $('#vUndo').onclick = () => openSaveConfirm(backup);
  $('#vBack').onclick = openSettings;
  $('#vClose').onclick = closeModal;
}

// 読み込む冒険と今の冒険を並べて見せ、切り替えてよいか確かめる
function openSaveConfirm(s) {
  const d = s.data;
  const place = (o) => o.location === 'town' ? '城下町' : `地下${o.floor}階`;
  const members = (o) => o.party.map(c => `${c.name}（${CLASSES[c.cls].name}Lv${c.level}）`).join('、') || 'なし';
  const col = (o) => [['場所', place(o)], ['到達した最深部', `地下${o.deepest || 1}階`], ['迷宮制覇', o.cleared ? '達成' : 'まだ'], ['迷宮への出発', `${(o.stats && o.stats.trips) || 0}回`],
    ['所持金', `${o.gold.toLocaleString()}G`], ['仲間', members(o)]];
  const table = (o) => `<table class="saveInfo">${col(o).map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
  openModal(`<div class="sheetScroll"><h2>この冒険に切り替えますか？</h2>
  <h3>読み込む冒険</h3>
  ${s.exportedAt ? `<div class="note">${s.exportedAt.toLocaleString('ja-JP')} に書き出し</div>` : ''}${table(d)}
  ${s.mapChanged ? '<div class="saveMsg bad">古い版のセーブです。迷宮の作りが変わったため、変わった階の地図の記録・近道・転移装置の作動は消えます。</div>' : ''}
  <h3>今の冒険</h3>${table(game)}
  <div class="note">今の冒険は控えに残り、設定の「セーブデータ」から戻せます。控えは1つだけで、前の控えは置き換わります。</div></div>
  <div class="navRow"><button id="vNo">やめる</button><button id="vYes" class="danger">切り替える</button></div>`, 'sheet settings');
  $('#vNo').onclick = () => openSave();
  $('#vYes').onclick = () => {
    if (!swapSave(s.raw)) { openSave('ブラウザに保存できず、切り替えられませんでした。今の冒険はそのままです。'); return; }
    location.reload();   // 進行中の状態（乱数・開いた近道など）を残さないよう、起動し直す
  };
}

// 今の冒険を控えに移し、raw を保存する。どこかで失敗したら元どおりにして false
function swapSave(raw) {
  let old = null, touched = false;
  try {
    const cur = currentSave();
    if (!cur) return false;
    old = localStorage.getItem(BACKUP_KEY);
    touched = true;
    localStorage.setItem(BACKUP_KEY, cur);
    localStorage.setItem(SAVE_KEY, raw);   // 書けなければ例外になり、前の値が残る
    leaving = true;
    return true;
  } catch (e) {
    console.warn('swap failed', e);
    if (touched) try { if (old === null) localStorage.removeItem(BACKUP_KEY); else localStorage.setItem(BACKUP_KEY, old); } catch (e2) { console.warn(e2); }
    return false;
  }
}

function fmtTime(ms) { const m = Math.floor(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60}分` : `${m}分`; }

// 記録画面の冒険者の表（控え・失われた冒険者）。先の3列（名前・職・Lv）はパーティ欄と同じ形で、4列目に last の内容を出す。
// last が4つ目の値を返せば、5列目（見出しは head2）に出す。
// key は、行を押したときに、どの一覧の何番目かを見分ける印（bindRoster）
function rosterHtml(key, list, head, last, head2 = '') {
  const span = head2 ? '' : ' colspan="2"';
  if (!list.length) return '<div>なし</div>';
  return `<table class="roster ${key}"><colgroup><col class="c-name"><col class="c-cls"><col class="c-lv"><col class="c-st"><col></colgroup><tr><th>名前</th><th>職</th><th>Lv</th><th${span}>${head}</th>${head2 ? `<th>${head2}</th>` : ''}</tr>${list.map((c, i) => {
    const [text, row, cell, more] = last(c);
    return `<tr data-r="${i}" class="${row}"><td>${c.name}${markHtml(c, true)}</td><td>${clsLabel(c)}</td><td>${c.level}</td><td${span} class="${cell}">${text}</td>${head2 ? `<td>${more}</td>` : ''}</tr>`;
  }).join('')}</table>`;
}
const bindRoster = (key, list, open) => { for (const tr of document.querySelectorAll(`#modalBody table.${key} tr[data-r]`)) tr.onclick = () => open(list[+tr.dataset.r]); };
const reserveHtml = () => `<h3>控えの冒険者 ${game.reserve.length}/${RESERVE_MAX}人</h3>${rosterHtml('reserve', game.reserve, '状態', c =>
  [STATUS_NAMES[c.status] || '健康', ['dead', 'ash', 'lost'].includes(c.status) ? 'dead' : '', needsCure(STATUS_NAMES[c.status]) ? 'ill' : '', JOIN_NAMES[joinOf(c)]], '参加')}`;
// 失われた冒険者（蘇生の失敗・老衰・墓地に葬った仲間）：新しい順。記録を始める前と、上限を超えて消えた分は、人数だけがわかる
const lostCount = () => game.stats.deaths + game.stats.buried;
const lostList = () => [...game.lost].reverse();
const lastPlace = (c) => c.oldAge ? '老衰' : c.fell ? `地下${c.fell}階` : ['stoned', 'paralyzed'].includes(c.buried) ? STATUS_NAMES[c.buried] : '不明';
function lostHtml() {
  const more = lostCount() - game.lost.length;
  const table = game.lost.length || !more ? rosterHtml('lost', lostList(), '最期', c => [lastPlace(c), '', '']) : '';
  return `<h3>失われた冒険者 ${lostCount()}人</h3>${table}${more ? `<div class="note">${game.lost.length ? 'ほかに' : ''}記録のない仲間 ${more}人</div>` : ''}`;
}

function openInfo(scroll = 0) {
  const st = game.stats;
  const bag = game.bag.map(e => rareHTML(itemName(e))).join('、') || 'なし';
  openModal(`<div class="sheetScroll"><h2>冒険の記録</h2>
  <table class="sec top">
  <tr><td>迷宮への出発</td><td>${st.trips}回</td></tr>
  <tr><td>戦闘勝利</td><td>${st.battles}回</td></tr>
  <tr><td>開けた宝箱</td><td>${st.chests}個</td></tr>
  <tr><td>全滅</td><td>${st.wipes}回</td></tr>
  <tr><td>経過週</td><td>${st.weeks}週</td></tr>
  <tr><td>プレイ開始から</td><td>${fmtTime(Date.now() - st.startedAt)}</td></tr>
  ${game.cleared ? `<tr><td>迷宮の主を倒した数</td><td>${st.bossKills || 1}回</td></tr>` : ''}
  </table>
  <h3>持ち物 ${game.bag.length}/${BAG_MAX}個</h3><div>${bag}</div>
  ${reserveHtml()}
  ${lostHtml()}</div>
  <div class="navRow"><button id="iCopy">ログをコピー</button><button id="iClose">閉じる</button></div>`, 'sheet');
  $('#iClose').onclick = closeModal;
  $('#iCopy').onclick = async (e) => {
    const btn = e.currentTarget;
    const ok = await copyText(logReport());
    btn.textContent = ok ? 'コピーしました' : 'コピーできませんでした';
    setTimeout(() => { btn.textContent = 'ログをコピー'; }, 1500);
  };
  if (scroll) $('#modalBody .sheetScroll').scrollTop = scroll;   // 控えのステータスから戻ったときは、元の位置に
  const open = (c) => { const top = $('#modalBody .sheetScroll').scrollTop; openChar(c, () => openInfo(top)); };
  bindRoster('reserve', game.reserve, open); bindRoster('lost', lostList(), open);
  // 列の幅は、パーティ欄の実際の列の幅（px）をそのまま使う（割合だと、窓が狭いぶん細くなる）
  const ths = document.querySelectorAll('#party thead th');
  if (ths.length >= 7) for (const table of document.querySelectorAll('#modalBody table.roster')) [0, 1, 2, 6].forEach((k, j) => { table.querySelectorAll('col')[j].style.width = `${ths[k].getBoundingClientRect().width}px`; });
}

// ログのコピー：今の状況（場所・目標・所持金・パーティ）と、残っているログ（最大300行）をテキストにする
function logReport() {
  const head = [
    `${$('#locFloor').textContent.trim()}　${$('#locName').textContent.trim()}　目標：${$('#infoGoal').textContent.trim()}`,
    `所持金 ${game.gold}G　持ち物 ${game.bag.length}/${BAG_MAX}個　平均Lv ${partyLevel(game).toFixed(1)}　作戦：${(POLICIES[game.settings.policy] || {}).name || game.settings.policy}`,
    ...game.party.map(c => `${c.name}　${clsLabel(c)}　Lv${c.level}　AC${charAC(c)}　HP${c.hp}/${c.maxhp}　${STATUS_NAMES[c.status] || ''}`.trimEnd()),
  ];
  return [...head, '', ...game.logs.map(l => l.text)].join('\n');
}
// text は文字列か、文字列を作る Promise。Safari は、ボタンを押してから待ったあとではコピーを許さないので、Promise のまま渡す
async function copyText(text) {
  if (typeof text !== 'string') {
    try {
      const blob = text.then(t => new Blob([t], { type: 'text/plain' }));
      blob.catch(() => {});
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]); return true;
    } catch (e) { text = await text; }
  }
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* 古いブラウザなど：下の方法で */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-1000px';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}

// 迷宮制覇：進行を止めて、記録を表示する
function openVictory() {
  const st = game.stats;
  const members = game.party.map(c => `<tr><td>${c.name}${markHtml(c, true)}</td><td>${clsLabel(c)}</td><td>Lv${c.level}</td></tr>`).join('');
  openModal(`<div class="sheetScroll"><h2 class="congrats">＊ おめでとう！ ＊</h2>
  <p>${game.lastBossName || '迷宮の主'}の首は寺院に封印され、国を覆っていた瘴気は晴れた。</p>
  <p>勇気ある者たちには、勲章が授けられた。</p>
  <table class="heroes">${members}</table>
  <h3>冒険の記録</h3>
  <table class="sec top">
  <tr><td>プレイ時間</td><td>${fmtTime((st.clearedAt || Date.now()) - st.startedAt)}</td></tr>
  <tr><td>迷宮での経過週</td><td>${st.weeks}週</td></tr>
  <tr><td>迷宮への出発</td><td>${st.trips}回</td></tr>
  <tr><td>戦闘勝利</td><td>${st.battles}回</td></tr>
  <tr><td>全滅</td><td>${st.wipes}回</td></tr>
  <tr><td>失われた仲間</td><td>${lostCount()}人</td></tr>
  </table></div>
  <div class="navRow"><button id="vClose">冒険を続ける</button></div>`, 'sheet');
  $('#vClose').onclick = () => { closeModal(); paused = false; updateSpeedLabel(); };
}

// 目標の職業に就くのに足りない能力値（足りていれば0）。能力値の横に出す
const goalLack = (c, k) => Math.max(0, (CLASSES[goalOf(c)]?.req[k] || 0) - c.stats[k]);
// 目標の職業の欄：選択と、性格が合わないときの断り。いつも1行に収め、下の装備の位置が動かないようにする
function goalRow(c) {
  const g = goalOf(c);
  const opts = [['auto', 'おまかせ'], ['none', '転職しない'],
    ...Object.keys(CLASSES).filter(k => goalReachable(c, k)).map(k => [k, CLASSES[k].name])];
  const sel = `<select id="cGoal" class="goal">${opts.map(([v, t]) => `<option value="${v}" ${v === g ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  let note = '';
  if (CLASSES[g]) {
    if (!CLASSES[g].align.includes(c.align)) note = `${ALIGN_NAMES[CLASSES[g].align.includes('E') ? 'E' : 'G']}の性格が必要`;
    else if (!STATS.some(k => goalLack(c, k))) note = '次に町へ戻ったときに転職';
  }
  return `<div class="goalRow"><span>転職</span>${sel}<span class="goalNote">${note}</span></div>`;
}

// 参加の欄：おまかせ・優先して参加・酒場で待機。待機が上限に達していたら、待機は選べなくして理由を添える
function joinRow(c) {
  const j = joinOf(c);
  const opts = Object.entries(JOIN_NAMES).map(([v, t]) => {
    const ok = game.canJoin(c, v);
    return `<option value="${v}" ${v === j ? 'selected' : ''} ${ok ? '' : 'disabled'}>${t}${ok ? '' : `（${REST_MAX}人まで）`}</option>`;
  }).join('');
  const note = j === 'rest' && game.party.includes(c) ? '次に町へ戻ったときに外れる' : '';
  return `<div class="goalRow"><span>参加</span><select id="cJoin" class="goal">${opts}</select><span class="goalNote">${note}</span></div>`;
}

// 経歴（加入・転職・全滅・迷宮の主の討伐）。記録を始める前からいた仲間は、加入の行がない
function bioHtml(c) {
  const bio = c.bio || [];
  const lines = bio.map(b => `<div>${b.age}歳：${b.text}</div>`);
  if (!bio.some(b => b.text.includes('として加入'))) lines.unshift('<div class="note">（経歴の記録を始める前に加入）</div>');
  return `<div class="bio">${lines.join('')}</div>`;
}
const SPELL_HEAD = { mage: '魔術師呪文', priest: '僧侶呪文' };
// back：閉じたときに戻る画面（記録画面の控えから開いたとき）。なければ閉じる
function openChar(c, back = null) {
  if (!c) return;
  const cl = CLASSES[c.cls], gone = c.status === 'lost';
  // 左に能力値、右にいまの強さと状態。6行ずつでそろえ、仲間を切り替えても数字の位置が動かないようにする
  const st = conditionsOf(c).map(n => `<span class="${needsCure(n) ? 'ill' : gone || ['死亡', '灰'].includes(n) ? 'dead' : ''}">${n}</span>`).join('・') || '健康';
  const now = [['Lv', c.level], ['経験値', c.exp.toLocaleString()], ['次まで', Math.max(0, expNext(c) - c.exp).toLocaleString()],
    ['HP', `${c.hp}/${c.maxhp}`], ['AC', charAC(c)], ['状態', st]];
  const vitals = STATS.map((k, i) => `<tr><td>${STAT_NAMES[k]}</td><td>${c.stats[k]}</td><td class="lack">${!gone && goalLack(c, k) ? `(あと${goalLack(c, k)})` : ''}</td><td>${now[i][0]}</td><td>${now[i][1]}</td></tr>`).join('');
  // 装備名の横に性能：武器はダメージ（例 1d8+1）、防具・装身具はACの下がる量
  const perf = (it) => {
    const parts = [];
    if (it.type === 'weapon') {
      parts.push(diceStr(it.dmg));
      if (it.hit) parts.push(`命中${it.hit > 0 ? '+' : ''}${it.hit}`);
      if (it.slay) parts.push({ undead: '不死特攻', dragon: '竜特攻', caster: '術者特攻' }[it.slay] || '特攻');
      if (it.extraAtk) parts.push(`攻撃回数+${it.extraAtk}`);
      if (it.crit) parts.push('急所');
    } else {
      if (it.ac) parts.push(String(it.ac));
      if (it.regen) parts.push('再生');
      if (it.save) parts.push('抵抗');
    }
    if (it.cursed) parts.push('呪い');
    return parts.join('・');
  };
  const eqName = (s) => {
    const e = c.equip[s];
    if (!e) return s === 'weapon' && c.cls === 'ninja' ? `素手 (${diceStr(weaponDice(c))})` : '―';
    const it = ITEMS[e.id], p = perf(it);
    return p ? `${rareHTML(it.name)} (${p})` : rareHTML(it.name);
  };
  const eq = SLOTS.map(s => `<tr><td>${SLOT_NAMES[s]}</td><td>${eqName(s)}</td></tr>`).join('');
  const ms = maxSlots(c);
  // 職業が使える系統は、まだ覚えていないレベルも 0/0 で表示
  const schools = ['mage', 'priest'].filter(sc => cl.spells[sc] || ms[sc].some(v => v > 0));
  // 呪文：系統ごとに見出し（魔術師呪文・僧侶呪文）と、レベルごとに「Lv1　残り/最大　呪文名」の行。
  // 使えるレベル（最大回数が1以上）だけを出し、残りが0のレベルは暗くする
  const known = knownSpells(c);
  const slots = schools.map(sc => {
    const rows = ms[sc].map((m, i) => {
      if (!m) return '';
      const names = known.filter(s => s.school === sc && s.lv === i + 1).map(s => `<span class="spn">${s.name}</span>`).join(' ') || '―';
      const v = Math.min(c.mp[sc][i], m);
      return `<tr class="${v ? '' : 'spent'}"><td>Lv${i + 1}</td><td class="cnt">${v}/${m}</td><td class="spells">${names}</td></tr>`;
    }).join('');
    return `<tr><td colspan="3" class="school">${SPELL_HEAD[sc]}</td></tr>${rows || '<tr><td colspan="3" class="spells">まだ使えない</td></tr>'}`;
  }).join('');
  openModal(`<div class="sheetScroll"><h2>${c.name}${markHtml(c)}</h2>
  <div>${RACES[c.race].name}・${cl.name}・${ALIGN_NAMES[c.align]}・${TEMPERS[c.temper].name}　${c.age}歳</div>
  ${gone ? '' : joinRow(c) + goalRow(c)}
  <table class="sec vitals">${vitals}</table>
  <table class="sec">${eq}</table>
  ${slots ? `<table class="spellTbl">${slots}</table>` : ''}
  <h3>経歴</h3><div>倒した数 ${(c.kills || 0).toLocaleString()}${c.died == null ? '' : `　死亡した回数 ${c.died}`}</div>${bioHtml(c)}</div>
  <div class="navRow"><button id="cPrev">◀</button><button id="cClose">閉じる</button><button id="cNext">▶</button></div>`, 'sheet charSheet');
  $('#cClose').onclick = back || closeModal;
  if (!gone) $('#cGoal').onchange = (e) => { c.goal = e.target.value; save(); openChar(c, back); };
  if (!gone) $('#cJoin').onchange = (e) => { game.setJoin(c, e.target.value); save(); openChar(c, back); };
  // 前後の仲間に切り替え（パーティの並び順、端から端へは折り返す）
  const list = game.party.includes(c) ? game.party : game.reserve.includes(c) ? game.reserve : game.lost.includes(c) ? lostList() : [c];
  const i = list.indexOf(c);
  $('#cPrev').onclick = () => openChar(list[(i - 1 + list.length) % list.length], back);
  $('#cNext').onclick = () => openChar(list[(i + 1) % list.length], back);
}

document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
window.addEventListener('pagehide', save);

preloadSprites(Object.keys(MONSTERS));
preloadChest();
preloadTown();
// 名前の上書き（メンテ画面で編集）を読み込んでから始める
loadNameOverrides().catch(() => {}).finally(() => { boot(); requestAnimationFrame(frame); });
