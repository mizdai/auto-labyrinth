// セーブデータの書き出しと読み込み（コピーと貼り付けで受け渡す文字列）。画面は main.js、ここは中身の検査と変換だけ
//
// 書き出す形：'AL1:' ＋ 次の JSON を圧縮（deflate）して base64 にしたもの。圧縮できない古いブラウザでは JSON のまま
//   { app, format, exportedAt, check, save }。save は Game.serialize() の中身から過去のログを除いたもの、check はその検査値（途中で欠けた・書き換わったのを見つける）
// 包みのない、ブラウザに保存されている形（Game.serialize() の文字列）も読み込める
// 読み込みは、検査に全部通ったときだけ中身を返す。それまで今の冒険には何もしない
import { Game, ALIGN_POLICIES, FRIENDLY_POLICIES } from './game.js';
import { POLICIES } from './ai.js';
import { R } from './rng.js';
import { getNextId, setNextId } from './character.js';
import { CLASSES, RACES, ALIGN_NAMES, STATS, STATUS_NAMES, SPELL_BY_ID, OLD_SPELLS } from './data.js';
import { ITEMS, SLOTS } from './items.js';
import { TEMPERS } from './temper.js';
import { W, H, MAX_FLOOR, MAP_VERSION, THEME_VERSION } from './dungeon.js';

export const APP_ID = 'auto-labyrinth';
export const FORMAT = 1;        // 包みの形を変えたら上げる
const SAVE_VERSION = 1;         // Game.serialize() の v
const MAX_SIZE = 5_000_000;   // 圧縮を解いたあとも、この大きさまで。ふつうは2万字まで

// 読み込めない理由（message はそのまま画面に出す）
export class SaveFileError extends Error {}
const NEWER = 'このセーブは、今開いているものより新しい版のゲームで作られています。ページを読み込み直してから、もう一度試してください。';
const BROKEN = 'セーブデータが壊れています';
const CUT = `${BROKEN}（途中で欠けているか、書き換わっています）。`;

// 検査値（FNV-1a、32ビット）
function checksum(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// ---- 圧縮 ----
const PREFIX = `AL${FORMAT}:`;
async function pipe(bytes, stream) {
  const out = [], reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_SIZE) { reader.cancel().catch(() => {}); throw new Error('too large'); }   // 小さな文字列から巨大なデータを作らせない
    out.push(value);
  }
  return new Uint8Array(await new Blob(out).arrayBuffer());
}
async function pack(json) {
  if (typeof CompressionStream === 'undefined') return json;
  const b = await pipe(new TextEncoder().encode(json), new CompressionStream('deflate'));
  return PREFIX + btoa(Array.from(b, c => String.fromCharCode(c)).join(''));
}
async function unpack(body) {
  if (typeof DecompressionStream === 'undefined') throw new SaveFileError('このブラウザは古いため読み込めません。ブラウザを新しくしてから、もう一度試してください。');
  try {
    const b = Uint8Array.from(atob(body), c => c.charCodeAt(0));
    return new TextDecoder().decode(await pipe(b, new DecompressionStream('deflate')));
  } catch (e) { throw new SaveFileError(CUT); }
}

export async function exportSave(raw, now = new Date()) {
  const save = { ...JSON.parse(raw), logs: [] };   // 過去のログは半分近くを占めるので渡さない
  return pack(JSON.stringify({ app: APP_ID, format: FORMAT, exportedAt: now.toISOString(), check: checksum(JSON.stringify(save)), save }));
}

// 書き出した文字列を検査する。戻り値：{ raw（そのまま保存できる文字列）, data, exportedAt, mapChanged }。だめなら SaveFileError
export async function importSave(text) {
  let src = String(text).replace(/^\uFEFF/, '').trim();
  if (!src) throw new SaveFileError('中身が空です。');
  if (src.length > MAX_SIZE) throw new SaveFileError('大きすぎます。セーブデータではないようです。');
  const m = /^AL(\d+):/.exec(src);
  if (m) {
    if (+m[1] > FORMAT) throw new SaveFileError(NEWER);
    src = await unpack(src.slice(m[0].length).replace(/\s/g, ''));   // 途中で入った改行や空白は無視する
  }
  let d;
  try { d = JSON.parse(src); }
  catch (e) { throw new SaveFileError(src.startsWith('{') ? CUT : 'このゲームのセーブデータではありません。'); }
  let exportedAt = null;
  if (isObj(d) && d.app === APP_ID) {
    if (!isInt(d.format, 1)) throw new SaveFileError(`${BROKEN}。`);
    if (d.format > FORMAT) throw new SaveFileError(NEWER);
    if (!isObj(d.save) || checksum(JSON.stringify(d.save)) !== d.check) throw new SaveFileError(CUT);
    const t = new Date(d.exportedAt);
    exportedAt = isNaN(t) ? null : t;
    d = d.save;
  } else if (!isObj(d) || !('v' in d && 'party' in d && 'seed' in d)) throw new SaveFileError('このゲームのセーブデータではありません。');
  if (isInt(d.v) && d.v > SAVE_VERSION || isNum(d.mapVersion) && d.mapVersion > MAP_VERSION
    || isObj(d.themeVersion) && Object.entries(d.themeVersion).some(([k, v]) => !own(THEME_VERSION, k) || v > THEME_VERSION[k])) throw new SaveFileError(NEWER);
  const bad = findBad(d);
  if (bad) throw new SaveFileError(`${BROKEN}（${bad}）。`);
  // ログが空のままだと、再開したことが画面に何も出ない
  if (exportedAt && !(d.logs || []).length) d.logs = [{ text: '（書き出したセーブを読み込んだ。これより前のログはない）', cls: 'sys' }];
  const raw = JSON.stringify(d);
  const g = tryLoad(d);
  // 迷宮の作りが変わった階があると、読み込んだときに地図の記録などが消える
  const before = Object.keys(d.known || {}).length;
  return { raw, data: d, exportedAt, mapChanged: Object.keys(g.known).length < before };
}

// 実際に読み込めるか試す。進行中の冒険と共有している乱数と通し番号は元に戻し、
// 階のキャッシュ（同じシードなら共有）を書き換えないよう、近道は開けない
function tryLoad(d) {
  const s = R.s, id = getNextId();
  try {
    const g = Game.deserialize(JSON.stringify({ ...d, shortcuts: [] }));
    g.serialize();
    return g;
  } catch (e) {
    console.error(e);
    throw new SaveFileError(`${BROKEN}（読み込みに失敗）。`);
  } finally { R.s = s; setNextId(id); }
}

// ---- 中身の検査 ----
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v, min = -Infinity, max = Infinity) => Number.isSafeInteger(v) && v >= min && v <= max;
const opt = (v, f) => v === undefined || v === null || f(v);   // 古いセーブにはない項目
const listOf = (v, f) => Array.isArray(v) && v.every(f);
const isEntry = (e) => isObj(e) && own(ITEMS, e.id) && opt(e.from, isNum);
const isFloor = (f) => isInt(f, 1, MAX_FLOOR);

// 壊れている所の名前（なければ null）
function findBad(d) {
  if (d.v !== SAVE_VERSION) return '版';
  if (!isInt(d.seed, 0, 0xffffffff) || !opt(d.rng, v => isInt(v, 0, 0xffffffff)) || !opt(d.nextId, v => isInt(v, 1))) return '乱数';
  if (!listOf(d.party, isChar) || d.party.length > 6 || !['reserve', 'lost'].every(k => opt(d[k], v => listOf(v, isChar)))) return '仲間';
  if (!isNum(d.gold)) return '所持金';
  if (!listOf(d.bag, isEntry)) return '持ち物';
  if (!opt(d.stock, v => isObj(v) && Object.entries(v).every(([k, n]) => own(ITEMS, k) && isNum(n)))) return '商店の在庫';
  if (d.location === 'dungeon' ? !isFloor(d.floor) : d.location !== 'town') return '場所';
  if (!isInt(d.x, 0, W - 1) || !isInt(d.y, 0, H - 1) || !isInt(d.dir, 0, 3)) return '場所';
  if (!opt(d.known, v => isObj(v) && Object.entries(v).every(([f, s]) => isFloor(+f) && typeof s === 'string' && s.length === W * H && /^\d+$/.test(s)))) return '地図';
  for (const k of ['lairsCleared', 'lairsFled']) if (!opt(d[k], v => listOf(v, isNum))) return '部屋';
  for (const k of ['shortcuts', 'elevators']) if (!opt(d[k], v => listOf(v, isFloor))) return '近道と転移装置';
  if (!opt(d.teleTried, v => isObj(v) && Object.values(v).every(a => listOf(a, isNum)))) return '罠';
  if (!opt(d.deepest, isFloor) || !opt(d.tripTarget, isFloor) || !opt(d.cycleFloor, isNum) || !opt(d.dungeonWard, isNum) || !opt(d.dungeonAC, isNum)) return '進み具合';
  if (!opt(d.mode, v => typeof v === 'string') || !opt(d.lastBossName, v => typeof v === 'string')) return '進み具合';
  if (!isSettings(d.settings)) return '設定';
  if (!opt(d.stats, v => isObj(v) && Object.values(v).every(isNum))) return '記録';
  if (!opt(d.logs, v => listOf(v, l => isObj(l) && typeof l.text === 'string' && opt(l.cls, c => typeof c === 'string')))) return 'ログ';
  // 名前や経歴は HTML に埋め込んで表示するので、タグになりうる文字があれば受け付けない（ログは文字として表示するので対象外）。
  // ゲームが作る文字列には出てこない。他人から受け取ったデータで、この画面にスクリプトを動かされないようにする
  const { logs, ...rest } = d;
  if (hasMarkup(rest)) return '使えない文字';
  return null;
}
function isSettings(s) {
  return opt(s, v => isObj(v)
    && opt(v.policy, k => own(POLICIES, k)) && opt(v.friendly, k => own(FRIENDLY_POLICIES, k)) && opt(v.alignPolicy, k => own(ALIGN_POLICIES, k))
    && opt(v.composition, k => typeof k === 'string') && opt(v.speed, isNum)
    && opt(v.dest, k => ['auto', 'random', 'cycle'].includes(k) || (typeof k === 'string' && /^\d+$/.test(k) && isFloor(+k))));
}
function isChar(c) {
  return isObj(c) && isInt(c.id) && typeof c.name === 'string' && c.name !== ''
    && own(RACES, c.race) && own(CLASSES, c.cls) && own(ALIGN_NAMES, c.align) && own(STATUS_NAMES, c.status)
    && opt(c.buried, k => own(STATUS_NAMES, k)) && opt(c.temper, k => own(TEMPERS, k))
    && isInt(c.level, 1, 9999) && ['exp', 'age', 'hp', 'maxhp'].every(k => isNum(c[k]))
    && ['weeks', 'kills', 'died', 'bonus', 'bossKills', 'kept', 'fell'].every(k => opt(c[k], isNum))
    && isObj(c.stats) && STATS.every(k => isNum(c.stats[k]))
    && isObj(c.equip) && SLOTS.every(s => opt(c.equip[s], isEntry)) && opt(c.heldWeapon, isEntry)
    && isObj(c.mp) && ['mage', 'priest'].every(s => listOf(c.mp[s], isNum) && c.mp[s].length === 7)
    && opt(c.spells, v => listOf(v, id => own(SPELL_BY_ID, id) || own(OLD_SPELLS, id))) && opt(c.learned, v => listOf(v, id => typeof id === 'string'))
    && opt(c.history, v => listOf(v, k => own(CLASSES, k))) && opt(c.goal, v => typeof v === 'string') && opt(c.join, v => ['first', 'rest'].includes(v))
    && opt(c.bio, v => listOf(v, b => isObj(b) && isNum(b.age) && typeof b.text === 'string'));
}
function hasMarkup(v) {
  if (typeof v === 'string') return /[<>&"'`]/.test(v);
  if (v && typeof v === 'object') return Object.entries(v).some(([k, x]) => hasMarkup(k) || hasMarkup(x));
  return false;
}
