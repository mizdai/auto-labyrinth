// 迷宮生成（各階 20x20、壁は区画の境界にある型）
// まっすぐな通路（曲がり角は1回まで）で部屋（玄室）をつなぐ。上り階段の部屋と下り階段の部屋の間には、
// 下り階段側から開く近道（封印された扉）を用意する。
import { Rng } from './rng.js';

export const W = 20, H = 20;
export const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
export const DIR_NAMES = ['北', '東', '南', '西'];
export const OPEN = 0, WALL = 1, DOOR = 2, SEAL = 3;  // SEAL: 近道の扉（開通するまで通れない）
// 一方通行の扉：ONEWAY_POS は南・東へ（d=2,1）、ONEWAY_NEG は北・西へ（d=0,3）向かうときだけ通れる。反対側からは壁
export const ONEWAY_POS = 4, ONEWAY_NEG = 5;
export const isOneWay = (w) => w === ONEWAY_POS || w === ONEWAY_NEG;
// 壁の値 w を、向き d に進むとき通れるか
export const wallPassable = (w, d) => w === OPEN || w === DOOR || (w === ONEWAY_POS && (d === 1 || d === 2)) || (w === ONEWAY_NEG && (d === 0 || d === 3));
export const MAP_VERSION = 24;   // 迷宮全体に関わる作りを変えたときだけ上げる（読み込むと全階の地図の記録などを消す）
// テーマごとの作り方の版：あるテーマの作り方だけを変えたときは、MAP_VERSION ではなくこちらを上げる。
// 読み込むときは、版の変わったテーマの最初の階から下だけ地図の記録などを消す
// （上り階段は1つ上の階の下り階段とつながっているので、変わった階より下の階もすべて変わる）
export const THEME_VERSION = { A: 1, B: 1, C: 1, D: 1, E: 1, F: 2, G: 1, H: 1, I: 2, J: 1 };
export const MAX_FLOOR = 10;

export class Floor {
  constructor(floor) {
    this.floor = floor;
    this.h = new Uint8Array(W * (H + 1)).fill(WALL); // 区画(x,y)の北側
    this.v = new Uint8Array((W + 1) * H).fill(WALL); // 区画(x,y)の西側
    this.cells = new Array(W * H).fill(null).map(() => ({ type: null, dark: false, room: -1 }));
    this.up = null; this.down = null;
    this.shortcut = null;   // { x, y, d }：下り階段の部屋側から見た封印扉
  }
  inside(x, y) { return x >= 0 && y >= 0 && x < W && y < H; }
  cell(x, y) { return this.cells[y * W + x]; }
  wall(x, y, d) {
    switch (d) {
      case 0: return this.h[y * W + x];
      case 2: return this.h[(y + 1) * W + x];
      case 3: return this.v[y * (W + 1) + x];
      case 1: return this.v[y * (W + 1) + x + 1];
    }
  }
  setWall(x, y, d, val) {
    switch (d) {
      case 0: this.h[y * W + x] = val; break;
      case 2: this.h[(y + 1) * W + x] = val; break;
      case 3: this.v[y * (W + 1) + x] = val; break;
      case 1: this.v[y * (W + 1) + x + 1] = val; break;
    }
  }
  passable(x, y, d) {
    const nx = x + DX[d], ny = y + DY[d];
    const w = this.wall(x, y, d);
    return this.inside(nx, ny) && wallPassable(w, d);
  }
  // (x,y) から向き d へだけ通れる一方通行の扉にする
  setOneWay(x, y, d) { this.setWall(x, y, d, d === 1 || d === 2 ? ONEWAY_POS : ONEWAY_NEG); }
  // 近道を開通させる（封印扉を普通の扉に）
  openShortcut() {
    if (!this.shortcut) return false;
    const { x, y, d } = this.shortcut;
    if (this.wall(x, y, d) !== SEAL) return false;
    this.setWall(x, y, d, DOOR);
    return true;
  }
  // テレポートの門（テレポートでしか進めない階の、奥へ通じる罠）。踏むと決まった飛び先へ
  isGate(x, y) { return !!this.gate && this.gate.x === x && this.gate.y === y; }
  // 上り階段から全部の区画へ行けるか（reverse: 全部の区画から上り階段へ戻れるか）。
  // テレポートの門は「踏むと飛び先へ」として扱う。stop(x,y) が真のマス（罠）には入れるが、そこを通り抜けない（行きも帰りも）
  reachesAll(reverse = false, stop = null) {
    const idx = (x, y) => y * W + x;
    const total = this.openCells().length;
    const seen = new Uint8Array(W * H);
    const g = this.gate;
    const q = [[this.up.x, this.up.y]]; seen[idx(this.up.x, this.up.y)] = 1; let n = 1;
    const mark = (x, y) => { if (!seen[idx(x, y)]) { seen[idx(x, y)] = 1; n++; q.push([x, y]); } };
    while (q.length) {
      const [x, y] = q.pop();
      if (!reverse) {
        if (g && x === g.x && y === g.y) { mark(g.dest.x, g.dest.y); continue; }
        if (stop && stop(x, y)) continue;
      } else {
        if (g && x === g.dest.x && y === g.dest.y) mark(g.x, g.y);
        // 逆向き：stop のマス（罠）からは戻れるが、そこを通り抜けて戻る道にはしない
        if (stop && stop(x, y)) continue;
      }
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!this.inside(nx, ny) || seen[idx(nx, ny)]) continue;
        if (reverse) {
          // 逆向き：となりの区画からこちらへ来られるか（門のマスからは歩いて出られない）
          if (!this.passable(nx, ny, (d + 2) % 4) || (g && nx === g.x && ny === g.y)) continue;
        } else if (!this.passable(x, y, d)) continue;
        mark(nx, ny);
      }
    }
    return n === total;
  }
  // 通路か部屋になっている（壁に囲まれた岩盤でない）区画
  isOpenCell(x, y) { for (let d = 0; d < 4; d++) if (this.passable(x, y, d)) return true; return false; }
  openCells() {
    const out = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (this.isOpenCell(x, y)) out.push({ x, y });
    return out;
  }
  // テレポーターの飛び先にしてよい区画：最下層では、迷宮の主を倒さないと入れない所（主のマス・部屋の奥・帰り道の通路）を除く
  warpCells() {
    if (!this.boss) return this.openCells();
    const B = this.boss, seen = new Uint8Array(W * H), q = [[this.up.x, this.up.y]];
    seen[this.up.y * W + this.up.x] = 1;
    while (q.length) {
      const [x, y] = q.pop();
      for (let d = 0; d < 4; d++) {
        if (!this.passable(x, y, d)) continue;
        const nx = x + DX[d], ny = y + DY[d];
        if (seen[ny * W + nx] || (nx === B.x && ny === B.y)) continue;
        seen[ny * W + nx] = 1; q.push([nx, ny]);
      }
    }
    return this.openCells().filter(p => seen[p.y * W + p.x]);
  }
  // 全体BFS（距離マップ）
  distances(sx, sy) {
    const dist = new Int16Array(W * H).fill(-1);
    const q = [[sx, sy]]; dist[sy * W + sx] = 0;
    while (q.length) {
      const [x, y] = q.shift();
      for (let d = 0; d < 4; d++) {
        if (!this.passable(x, y, d)) continue;
        const nx = x + DX[d], ny = y + DY[d];
        if (dist[ny * W + nx] >= 0) continue;
        dist[ny * W + nx] = dist[y * W + x] + 1;
        q.push([nx, ny]);
      }
    }
    return dist;
  }
}

const cache = new Map();
export function getFloor(worldSeed, floor) {
  const key = worldSeed + ':' + floor;
  if (!cache.has(key)) cache.set(key, generateFloor(worldSeed, floor));
  return cache.get(key);
}

// フロアのテーマ
//  A: 直線の通路の横に部屋が並ぶ   B: 幅1の迷路（扉と小部屋が少し）   C: 幅の広い通路
//  D: 通路少なめ、部屋どうしが直接つながる   E: ぎっしり並んだ小部屋を、分かれ道の多い短い通路で結ぶ（Rogue 風）
//  G: 同じ大きさの部屋が碁盤の目に並ぶ   H: 柱の並ぶ大広間を小部屋が囲む   I: 同心の四角い環（回廊）
//  J: でこぼこの岩盤のあいだの洞穴
//  F: 通路→部屋→通路→部屋…と順番に進む（最終フロア限定）
export const THEMES = {
  A: '直線の通路と部屋', B: '入り組んだ迷路', C: '広い通路', D: '部屋の連なり', E: '通路で結ぶ部屋',
  G: '格子の部屋', H: '柱の大広間', I: '回廊', J: '洞窟', F: '順路の迷宮',
};
const GENERATORS = { B: genMaze, E: genLinked, G: genGrid, H: genHall, I: genRings, J: genCave };
export function floorTheme(worldSeed, floor) {
  if (floor <= 1) return 'A';
  if (floor >= MAX_FLOOR) return 'F';
  const prev = floorTheme(worldSeed, floor - 1);
  const r = new Rng((worldSeed * 31 + floor * 977 + 13) >>> 0);
  return r.pick(['A', 'B', 'C', 'D', 'E', 'G', 'H', 'I', 'J'].filter(t => t !== prev));
}

// 保存されたテーマの版（saved。無ければすべて1）と比べて、作りが変わった最初の階。変わっていなければ MAX_FLOOR + 1
export function firstChangedFloor(worldSeed, saved) {
  for (let f = 1; f <= MAX_FLOOR; f++) {
    const t = floorTheme(worldSeed, f);
    if (((saved || {})[t] ?? 1) !== THEME_VERSION[t]) return f;
  }
  return MAX_FLOOR + 1;
}

function generateFloor(worldSeed, floor) {
  // 上り階段の位置は1つ上の階の下り階段と一致させる
  const up = floor === 1 ? { x: 0, y: H - 1 } : getFloor(worldSeed, floor - 1).down;
  const theme = floorTheme(worldSeed, floor);
  const rng = new Rng((worldSeed * 7919 + floor * 104729) >>> 0);
  for (let attempt = 0; attempt < 80; attempt++) {
    const F = theme === 'F' ? tryGenerate(rng, floor, up, theme, attempt < 40)
      : GENERATORS[theme] ? GENERATORS[theme](rng, floor, up, attempt < 60)
      : tryGenerateOpen(rng, floor, up, theme, attempt < 60);
    if (F) return F;
  }
  // どうしても作れない場合は、入り組んだ通路のテーマで作る
  for (let attempt = 0; attempt < 60; attempt++) {
    const F = tryGenerate(rng, floor, up, 'B', false);
    if (F) return F;
  }
  throw new Error('floor generation failed');
}

function tryGenerate(rng, floor, up, theme, needShortcut) {
  const F = new Floor(floor);
  F.theme = theme;
  const rooms = [];
  const idx = (x, y) => y * W + x;
  const isRoom = (x, y) => F.cell(x, y).room >= 0;
  const isRock = (x, y) => F.inside(x, y) && !isRoom(x, y) && !F.isOpenCell(x, y);
  const overlaps = (x, y, w, h, margin = 1) => rooms.some(r => x < r.x + r.w + margin && x + w + margin > r.x && y < r.y + r.h + margin && y + h + margin > r.y);
  const rectRock = (x, y, w, h) => {
    if (x < 0 || y < 0 || x + w > W || y + h > H) return false;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!isRock(xx, yy)) return false;
    return true;
  };
  const addRoom = (r) => {
    const i = rooms.length;
    rooms.push(r);
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) {
      F.cell(xx, yy).room = i;
      if (xx < r.x + r.w - 1) F.setWall(xx, yy, 1, OPEN);
      if (yy < r.y + r.h - 1) F.setWall(xx, yy, 2, OPEN);
    }
    return i;
  };
  const removeLastRoom = () => {
    const r = rooms.pop();
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) {
      F.cell(xx, yy).room = -1;
      for (let d = 0; d < 4; d++) F.setWall(xx, yy, d, WALL);
    }
  };
  const dirBetween = (a, b) => b.y < a.y ? 0 : b.x > a.x ? 1 : b.y > a.y ? 2 : 3;
  // 経路に沿って壁を開ける。部屋の出入りは扉。sealRoom に入る最初の境目は封印扉
  const carve = (path, sealRoom = -1) => {
    let sealed = null;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const d = dirBetween(a, b);
      const ra = F.cell(a.x, a.y).room, rb = F.cell(b.x, b.y).room;
      if (ra >= 0 && ra === rb) continue;
      if (sealRoom >= 0 && rb === sealRoom && ra !== sealRoom && !sealed) {
        F.setWall(a.x, a.y, d, SEAL); sealed = { x: b.x, y: b.y, d: (d + 2) % 4 }; continue;
      }
      if (F.wall(a.x, a.y, d) === SEAL) continue;
      F.setWall(a.x, a.y, d, (ra >= 0 || rb >= 0) ? DOOR : OPEN);
    }
    return sealed;
  };
  // 幅2の通路として掘る（進行方向の右隣の列も通路にする）
  const carveWide = (path) => {
    const set = new Set();
    const add = (x, y) => { if (F.inside(x, y) && !isRoom(x, y)) set.add(idx(x, y)); };
    for (let i = 0; i < path.length; i++) {
      const p = path[i], q = path[Math.min(path.length - 1, i + 1)], o = path[Math.max(0, i - 1)];
      add(p.x, p.y);
      const horiz = (q.y === p.y && q.x !== p.x) || (o.y === p.y && o.x !== p.x);
      const vert = (q.x === p.x && q.y !== p.y) || (o.x === p.x && o.y !== p.y);
      if (horiz) add(p.x, p.y + 1 < H ? p.y + 1 : p.y - 1);
      if (vert) add(p.x + 1 < W ? p.x + 1 : p.x - 1, p.y);
      if (horiz && vert) add(p.x + 1 < W ? p.x + 1 : p.x - 1, p.y + 1 < H ? p.y + 1 : p.y - 1);
    }
    for (const k of set) {
      const x = k % W, y = (k / W) | 0;
      if (set.has(idx(x + 1, y)) && x + 1 < W) F.setWall(x, y, 1, OPEN);
      if (set.has(idx(x, y + 1)) && y + 1 < H) F.setWall(x, y, 2, OPEN);
    }
    carve(path);
  };
  const lPath = (a, b, horizFirst) => {
    const path = [{ x: a.x, y: a.y }];
    let x = a.x, y = a.y;
    const stepX = () => { while (x !== b.x) { x += Math.sign(b.x - x); path.push({ x, y }); } };
    const stepY = () => { while (y !== b.y) { y += Math.sign(b.y - y); path.push({ x, y }); } };
    if (horizFirst) { stepX(); stepY(); } else { stepY(); stepX(); }
    return path;
  };
  // 岩盤だけを通る経路（曲がるほど高コスト）。from は開始区画の集合、goal は到達判定
  const route = (fromCells, goal, pass, turnCost = 3, jitter = 0.3) => {
    const INF = 1e9, cost = new Float64Array(W * H * 4).fill(INF), prev = new Int32Array(W * H * 4).fill(-1);
    const open = [];
    for (const c of fromCells) for (let d = 0; d < 4; d++) { const s = idx(c.x, c.y) * 4 + d; cost[s] = 0; open.push(s); }
    let found = -1;
    while (open.length) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (cost[open[i]] < cost[open[bi]]) bi = i;
      const s = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      const ci = s >> 2, d0 = s & 3, x = ci % W, y = (ci / W) | 0;
      if (goal(x, y) && prev[s] >= 0) { found = s; break; }
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!F.inside(nx, ny)) continue;
        if (!goal(nx, ny) && !pass(nx, ny)) continue;
        const ns = idx(nx, ny) * 4 + d;
        const c = cost[s] + 1 + (d === d0 ? 0 : turnCost) + rng.next() * jitter;
        if (c < cost[ns]) { cost[ns] = c; prev[ns] = s; open.push(ns); }
      }
    }
    if (found < 0) return null;
    const path = [];
    for (let s = found; s >= 0; s = prev[s]) path.unshift({ x: (s >> 2) % W, y: ((s >> 2) / W) | 0 });
    return path;
  };
  const roomCells = (r) => { const out = []; for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) out.push({ x: xx, y: yy }); return out; };
  const roomCell = (r) => ({ x: r.x + rng.int(r.w), y: r.y + rng.int(r.h) });
  const center = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const md = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const placeRooms = (n, wMin, wMax, hMin, hMax, tries = 400) => {
    for (let t = 0; t < tries && rooms.length < n; t++) {
      const w = rng.range(wMin, wMax), h = rng.range(hMin, hMax);
      const x = rng.range(0, W - w), y = rng.range(0, H - h);
      if (overlaps(x, y, w, h) || !rectRock(x, y, w, h)) continue;
      addRoom({ x, y, w, h });
    }
  };
  const mstEdges = () => {
    const inTree = new Set([0]), edges = [];
    while (inTree.size < rooms.length) {
      let best = null;
      for (const i of inTree) for (let j = 0; j < rooms.length; j++) {
        if (inTree.has(j)) continue;
        const dd = md(center(rooms[i]), center(rooms[j]));
        if (!best || dd < best[2]) best = [i, j, dd];
      }
      inTree.add(best[1]); edges.push(best);
    }
    return edges;
  };
  // 最初の部屋は上り階段を含むように置く
  const firstRoom = (wMin = 2, wMax = 3, hMin = 2, hMax = 3) => {
    const w = rng.range(wMin, wMax), h = rng.range(hMin, hMax);
    const x = Math.max(0, Math.min(W - w, up.x - rng.int(w)));
    const y = Math.max(0, Math.min(H - h, up.y - rng.int(h)));
    addRoom({ x, y, w, h });
  };
  let order = null;   // F テーマ：部屋を通る順番
  // 連結成分ごとにラベル付け
  const components = () => {
    const comp = new Int16Array(W * H).fill(-1);
    let n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (comp[idx(x, y)] >= 0 || !F.isOpenCell(x, y) && !isRoom(x, y)) continue;
      const q = [[x, y]]; comp[idx(x, y)] = n;
      while (q.length) {
        const [cx, cy] = q.pop();
        for (let d = 0; d < 4; d++) {
          if (!F.passable(cx, cy, d)) continue;
          const nx = cx + DX[d], ny = cy + DY[d];
          if (comp[idx(nx, ny)] >= 0) continue;
          comp[idx(nx, ny)] = n; q.push([nx, ny]);
        }
      }
      n++;
    }
    return { comp, n };
  };
  // 上り階段を含む部分に、ほかの部分を短い通路でつないでいく
  const joinComponents = () => {
    for (let guard = 0; guard < 30; guard++) {
      const { comp, n } = components();
      if (n <= 1) return true;
      const main = comp[idx(up.x, up.y)];
      const cells = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (comp[idx(x, y)] === main) cells.push({ x, y });
      const p = route(cells, (x, y) => comp[idx(x, y)] >= 0 && comp[idx(x, y)] !== main, isRock, 1.5, 1.5);
      if (!p) return false;
      carve(p);
    }
    return false;
  };
  // 空いている岩盤に部屋を詰め込み、それぞれ1本の短い通路でつなぐ。
  // loops > 0 なら、さらに遠回りになっている箇所どうしを結ぶ枝道を足す
  const densify = (loops) => {
    for (let t = 0; t < 2500; t++) {
      const w = rng.range(2, 4), h = rng.range(2, 3);
      const x = rng.range(0, W - w), y = rng.range(0, H - h);
      // 詰め込む部屋は、ほかの部屋や通路と壁一枚で隣り合ってよい
      if (overlaps(x, y, w, h, 0) || !rectRock(x, y, w, h)) continue;
      const i = addRoom({ x, y, w, h });
      const p = route(roomCells(rooms[i]), (gx, gy) => F.isOpenCell(gx, gy) && F.cell(gx, gy).room !== i, isRock, 1.5, 1.5);
      if (!p || p.length > 9) { removeLastRoom(); continue; }
      carve(p);
    }
    // 隙間に枝道：通路から岩盤へまっすぐ2〜4区画。輪を許すテーマでは、別の通路に抜けてもよい
    // 行き止まりは少しだけ、別の通路への抜け道は多めに
    let deadEnds = rng.range(2, 4);
    for (let t = 0; t < 400; t++) {
      const cells = F.openCells().filter(c => !isRoom(c.x, c.y));
      if (!cells.length) break;
      const s0 = rng.pick(cells), d = rng.int(4), len = rng.range(2, 4);
      const path = [s0];
      let x = s0.x, y = s0.y, joins = null;
      for (let k = 0; k < len; k++) {
        x += DX[d]; y += DY[d];
        if (!F.inside(x, y)) break;
        if (!isRock(x, y)) { if (!isRoom(x, y)) joins = { x, y }; break; }
        path.push({ x, y });
      }
      if (path.length < 2) continue;
      if (!joins) { if (deadEnds <= 0) continue; deadEnds--; }
      if (joins) {
        if (!loops) continue;
        const dd = F.distances(s0.x, s0.y)[idx(joins.x, joins.y)];
        if (dd >= 0 && dd < 10) continue;      // すぐ近くどうしを結んでも意味がない
        path.push(joins);
      }
      carve(path);
    }
    for (let k = 0; k < loops; k++) {
      const open = F.openCells();
      const s0 = rng.pick(open);
      const dist = F.distances(s0.x, s0.y);
      const p = route([s0], (x, y) => F.isOpenCell(x, y) && dist[idx(x, y)] >= 12 && Math.abs(x - s0.x) + Math.abs(y - s0.y) <= 7,
        (x, y) => isRock(x, y), 1.5, 1.5);
      if (p && p.length <= 9) carve(p);
    }
  };

  switch (theme) {
    case 'A': {
      // 短めの直線通路を数本（横・縦）。その両脇に部屋が並ぶ
      firstRoom();
      const spines = [];
      const nSp = rng.range(3, 4);
      for (let k = 0; k < nSp * 6 && spines.length < nSp; k++) {
        const horiz = k % 2 === 0 ? rng.chance(0.6) : !spines[spines.length - 1]?.horiz;
        const len = rng.range(6, 11), at = rng.range(2, 17), from = rng.range(1, 19 - len);
        const cells = [];
        for (let t = from; t < from + len; t++) cells.push(horiz ? { x: t, y: at } : { x: at, y: t });
        if (!cells.every(c => isRock(c.x, c.y))) continue;
        // 既存の通路と平行に隣り合うものは避ける
        if (spines.some(sp => sp.horiz === horiz && Math.abs(sp.at - at) < 4)) continue;
        carve(cells);
        spines.push({ horiz, at, from, len, cells });
      }
      if (spines.length < 2) return null;
      // 通路に面して部屋を並べ、通路との境に扉
      for (const sp of spines) for (const side of [-1, 1]) {
        let k = sp.from + rng.range(0, 1);
        while (k < sp.from + sp.len - 1) {
          const len = rng.range(2, 3), depth = rng.range(2, 3);
          let r;
          if (sp.horiz) r = { x: k, y: side < 0 ? sp.at - depth : sp.at + 1, w: len, h: depth };
          else r = { x: side < 0 ? sp.at - depth : sp.at + 1, y: k, w: depth, h: len };
          if (r.x >= 0 && r.y >= 0 && r.x + r.w <= W && r.y + r.h <= H && !overlaps(r.x, r.y, r.w, r.h) && rectRock(r.x, r.y, r.w, r.h)) {
            addRoom(r);
            const along = rng.range(0, len - 1);
            if (sp.horiz) { const x = Math.min(sp.from + sp.len - 1, r.x + along), y = side < 0 ? sp.at - 1 : sp.at + 1; F.setWall(x, y, side < 0 ? 2 : 0, DOOR); }
            else { const y = Math.min(sp.from + sp.len - 1, r.y + along), x = side < 0 ? sp.at - 1 : sp.at + 1; F.setWall(x, y, side < 0 ? 1 : 3, DOOR); }
          }
          k += len + 1;
        }
      }
      // ばらばらの部分（階段の部屋・各通路）を短い通路でつなぐ
      if (!joinComponents()) return null;
      densify(rng.range(3, 5));
      break;
    }
    case 'B': {
      // 少し入り組んだ通路：中継点を経由する曲がりの多い通路、輪、行き止まり
      firstRoom();
      placeRooms(rng.range(7, 9), 2, 4, 2, 3);
      if (rooms.length < 6) return null;
      const edges = mstEdges();
      for (let k = rng.range(3, 5); k > 0; k--) { const i = rng.int(rooms.length), j = rng.int(rooms.length); if (i !== j) edges.push([i, j, 0]); }
      for (const [i, j] of edges) {
        const a = roomCell(rooms[i]), b = roomCell(rooms[j]);
        const wp = { x: rng.range(Math.min(a.x, b.x), Math.max(a.x, b.x)), y: rng.range(Math.min(a.y, b.y), Math.max(a.y, b.y)) };
        const p1 = lPath(a, wp, rng.chance(0.5)), p2 = lPath(wp, b, rng.chance(0.5));
        carve([...p1, ...p2.slice(1)]);
      }
      // 行き止まりの枝道
      for (let k = rng.range(2, 4); k > 0; k--) {
        const cells = F.openCells().filter(c => !isRoom(c.x, c.y));
        if (!cells.length) break;
        let { x, y } = rng.pick(cells);
        const d = rng.int(4), len = rng.range(2, 5);
        const path = [{ x, y }];
        for (let s = 0; s < len; s++) { x += DX[d]; y += DY[d]; if (!isRock(x, y)) break; path.push({ x, y }); }
        if (path.length > 1) carve(path);
      }
      densify(rng.range(4, 7));
      break;
    }
    case 'C': {
      // 幅の広い通路（2列）で部屋をつなぐ
      firstRoom();
      placeRooms(rng.range(5, 7), 2, 4, 2, 3);
      if (rooms.length < 5) return null;
      const edges = mstEdges();
      if (rng.chance(0.7)) { const i = rng.int(rooms.length), j = rng.int(rooms.length); if (i !== j) edges.push([i, j, 0]); }
      for (const [i, j] of edges) carveWide(lPath(roomCell(rooms[i]), roomCell(rooms[j]), rng.chance(0.5)));
      densify(rng.range(2, 4));
      break;
    }
    case 'D': {
      // 部屋が主体：区画を分割して部屋で埋め、部屋どうしを短い通り道（1区画）や扉で直接つなぐ
      const leaves = [];
      const split = (x, y, w, h, depth) => {
        const canH = w >= 7, canV = h >= 7;
        if ((!canH && !canV) || (depth > 2 && w <= 6 && h <= 6 && rng.chance(0.5))) { leaves.push({ x, y, w, h }); return; }
        const horizCut = canV && (!canH || (h > w ? true : h < w ? false : rng.chance(0.5)));
        if (horizCut) { const c = rng.range(3, h - 4); split(x, y, w, c + 1, depth + 1); split(x, y + c + 1, w, h - c - 1, depth + 1); }
        else { const c = rng.range(3, w - 4); split(x, y, c + 1, h, depth + 1); split(x + c + 1, y, w - c - 1, h, depth + 1); }
      };
      split(0, 0, W + 1, H + 1, 0);   // 右と下の1列は仕切り（岩盤）として使う
      // 各葉の右端・下端の1列を仕切りとして残し、残りを部屋にする
      const rects = leaves.map(l => ({ x: l.x, y: l.y, w: l.w - 1, h: l.h - 1 })).filter(r => r.w >= 2 && r.h >= 2);
      const upRect = rects.find(r => up.x >= r.x && up.x < r.x + r.w && up.y >= r.y && up.y < r.y + r.h);
      if (!upRect) return null;
      addRoom(upRect);
      for (const r of rects) if (r !== upRect) addRoom(r);
      // 仕切りをはさんで隣り合う部屋を、仕切りの1区画を通り道にしてつなぐ
      const links = [];
      for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
        const a = rooms[i], b = rooms[j];
        const cands = [];
        if (a.x + a.w + 1 === b.x || b.x + b.w + 1 === a.x) {       // 左右に隣り合う
          const gx = a.x + a.w + 1 === b.x ? a.x + a.w : b.x + b.w;
          for (let y = Math.max(a.y, b.y); y < Math.min(a.y + a.h, b.y + b.h); y++) cands.push([{ x: gx - 1, y }, { x: gx, y }, { x: gx + 1, y }]);
        }
        if (a.y + a.h + 1 === b.y || b.y + b.h + 1 === a.y) {       // 上下に隣り合う
          const gy = a.y + a.h + 1 === b.y ? a.y + a.h : b.y + b.h;
          for (let x = Math.max(a.x, b.x); x < Math.min(a.x + a.w, b.x + b.w); x++) cands.push([{ x, y: gy - 1 }, { x, y: gy }, { x, y: gy + 1 }]);
        }
        if (cands.length) links.push([i, j, cands]);
      }
      // 全体がつながるように選び、いくつか輪を足す
      const parent = rooms.map((_, i) => i);
      const find = (i) => parent[i] === i ? i : (parent[i] = find(parent[i]));
      rng.shuffle(links);
      let extra = rng.range(1, 3);
      for (const [i, j, cands] of links) {
        const joined = find(i) !== find(j);
        if (!joined && extra <= 0) continue;
        if (!joined) extra--;
        parent[find(i)] = find(j);
        const path = rng.pick(cands).filter(c => F.inside(c.x, c.y));
        if (path.length === 3 && isRock(path[1].x, path[1].y)) carve(path);
      }
      if (new Set(rooms.map((_, i) => find(i))).size > 1) return null;
      break;
    }
    case 'F': {
      // 部屋を順番にたどる一本道：通路→部屋→通路→部屋…
      // 上り階段の部屋 → 途中の部屋（すべて玄室、6〜8個） → ボスの部屋。詰め込みはしない
      firstRoom();
      const want = 2 + rng.range(6, 8);
      placeRooms(want, 2, 4, 2, 3);
      if (rooms.length !== want) return null;
      // 近い順に並べて順路を決める
      order = [0];
      const left = new Set(rooms.map((_, i) => i).filter(i => i !== 0));
      while (left.size) {
        const last = rooms[order[order.length - 1]];
        let best = null;
        for (const j of left) { const dd = md(center(last), center(rooms[j])); if (!best || dd < best[1]) best = [j, dd]; }
        order.push(best[0]); left.delete(best[0]);
      }
      for (let k = 1; k < order.length; k++) {
        const a = rooms[order[k - 1]], bi = order[k];
        const p = route(roomCells(a), (x, y) => F.cell(x, y).room === bi, isRock);
        if (!p) return null;
        carve(p);
      }
      break;
    }
  }

  // 3. 階段：上り階段から最も遠い部屋（F は順路の最後の部屋）に下り階段（最下層はボス）
  F.up = { x: up.x, y: up.y };
  F.cell(up.x, up.y).type = 'up';
  const dist = F.distances(up.x, up.y);
  // すべての部屋に行けること
  for (const r of rooms) if (dist[idx(r.x, r.y)] < 0) return null;
  let downRoom = -1;
  if (order) downRoom = order[order.length - 1];
  else {
    let bestD = -1;
    rooms.forEach((r, i) => {
      if (i === 0) return;
      let dmin = 1e9;
      for (const c of roomCells(r)) dmin = Math.min(dmin, dist[idx(c.x, c.y)]);
      if (dmin > bestD) { bestD = dmin; downRoom = i; }
    });
  }
  if (downRoom < 0) return null;
  const dr = rooms[downRoom];
  let target = null;
  for (const c of roomCells(dr)) if (!target || dist[idx(c.x, c.y)] > dist[idx(target.x, target.y)]) target = c;
  if (floor < MAX_FLOOR) { F.down = target; F.cell(target.x, target.y).type = 'down'; }
  else {
    // ラスボスは最後の部屋の入口を入ってすぐ（上り階段からいちばん近い区画）。部屋に入るには必ずボスのいる区画を通る
    let entry = null;
    for (const c of roomCells(dr)) if (!entry || dist[idx(c.x, c.y)] < dist[idx(entry.x, entry.y)]) entry = c;
    F.boss = entry; F.cell(entry.x, entry.y).type = 'boss';
  }

  // 4. 近道：上り階段の部屋から下り階段の部屋へ、岩盤だけを通る通路。下り階段の部屋の入口に封印扉
  const closedD = dist[idx(target.x, target.y)];
  let made = false;
  for (let t = 0; t < 3 && !made; t++) {
    const p = route(roomCells(rooms[0]), (x, y) => F.cell(x, y).room === downRoom, isRock);
    if (!p) break;
    const saveH = F.h.slice(), saveV = F.v.slice();
    const sealed = carve(p, downRoom);
    if (sealed) {
      F.shortcut = sealed; F.shortcutPath = p;
      F.openShortcut();
      const open = F.distances(up.x, up.y)[idx(target.x, target.y)];
      F.setWall(sealed.x, sealed.y, sealed.d, SEAL);
      if (open >= 0 && open <= closedD - 6) {
        made = true;
        if (floor >= MAX_FLOOR) {
          // 最下層：最後の部屋から最初の部屋へ戻る通路。最後の部屋の出口はふつうの扉で、
          // 最初の部屋に入る扉が一方通行（最初の部屋の側からは壁に見え、通路へは入れない）。
          // かんぬきを外す近道ではないので F.shortcut は持たない（通り道 F.oneWayPath は、ボスを倒すと地図に載る）
          F.setWall(sealed.x, sealed.y, sealed.d, DOOR);
          for (let i = 1; i < p.length; i++) {
            const a = p[i - 1], b = p[i];
            if (F.cell(a.x, a.y).room === 0 && F.cell(b.x, b.y).room !== 0) { F.setOneWay(b.x, b.y, (dirBetween(a, b) + 2) % 4); break; }
          }
          F.oneWayPath = p; F.shortcut = null; F.shortcutPath = null;
        }
        break;
      }
      F.shortcut = null; F.shortcutPath = null;
    }
    F.h.set(saveH); F.v.set(saveV);
  }
  if (!made && needShortcut) return null;

  F.rooms = rooms;
  decorate(F, rng, floor, up, rooms, order, 0);
  return F;
}


// ---- 空き地に壁を立てる方式（テーマ①〜⑤） ----
// 全区画を床にしてから、長方形の区画割りで壁を立てる。区画の間に空けたすき間が通路になる。
// gap[depth]: その深さの分割で通路のすき間を空ける確率
// ---------- 区画割り以外の生成方式（B・G・H・I・J） ----------
// どれも「壁と部屋を作る」までを受け持ち、扉・階段などは finishOpen で共通に仕上げる

// 内側の壁をすべて取り払った階と、部屋づくりの道具
function blankFloor(floor, theme) {
  const F = new Floor(floor);
  F.theme = theme;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x < W - 1) F.setWall(x, y, 1, OPEN);
    if (y < H - 1) F.setWall(x, y, 2, OPEN);
  }
  const rooms = [];
  const setW = (x, y, d, v) => { if (F.inside(x + DX[d], y + DY[d])) F.setWall(x, y, d, v); };
  const inRect = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  const tools = {
    rooms, setW, inRect,
    wallAround(r) {
      for (let xx = r.x; xx < r.x + r.w; xx++) { setW(xx, r.y, 0, WALL); setW(xx, r.y + r.h - 1, 2, WALL); }
      for (let yy = r.y; yy < r.y + r.h; yy++) { setW(r.x, yy, 3, WALL); setW(r.x + r.w - 1, yy, 1, WALL); }
    },
    addRoom(r) {
      const i = rooms.length;
      rooms.push(r);
      for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) F.cell(xx, yy).room = i;
      tools.wallAround(r);
      return i;
    },
    solid(x, y) {
      for (let d = 0; d < 4; d++) setW(x, y, d, WALL);
      F.cell(x, y).solid = true;
    },
  };
  return { F, ...tools };
}

// B：入り組んだ通路。全体を幅1の迷路にして、少しだけ輪と扉を足し、小さな部屋を埋め込む
function genMaze(rng, floor, up, needShortcut) {
  const T = blankFloor(floor, 'B');
  const { F, rooms } = T;
  const idx = (x, y) => y * W + x;
  // 先に部屋の場所を決める（迷路はその外側に掘る）
  const want = rng.range(5, 7);
  for (let t = 0; t < 200 && rooms.length < want; t++) {
    const w = rng.range(2, 3), h = rng.range(2, 3);
    const r = { x: rng.int(W - w + 1), y: rng.int(H - h + 1), w, h };
    if (T.inRect(r, up.x, up.y)) continue;
    if (rooms.some(o => r.x < o.x + o.w + 1 && o.x < r.x + r.w + 1 && r.y < o.y + o.h + 1 && o.y < r.y + r.h + 1)) continue;
    T.addRoom(r);
  }
  // 迷路：通路の区画どうしの壁をいったんすべて閉じ、穴掘り法で木の形に開ける
  const isCorr = (x, y) => F.inside(x, y) && F.cell(x, y).room < 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isCorr(x, y)) for (const d of [1, 2]) if (isCorr(x + DX[d], y + DY[d])) F.setWall(x, y, d, WALL);
  const seen = new Uint8Array(W * H);
  const stack = [{ x: up.x, y: up.y }]; seen[idx(up.x, up.y)] = 1;
  while (stack.length) {
    const c = stack[stack.length - 1];
    // 直進を少し嫌って、曲がりくねらせる
    const ds = rng.shuffle([0, 1, 2, 3]).filter(d => isCorr(c.x + DX[d], c.y + DY[d]) && !seen[idx(c.x + DX[d], c.y + DY[d])]);
    if (!ds.length) { stack.pop(); continue; }
    const d = ds[0];
    const nx = c.x + DX[d], ny = c.y + DY[d];
    F.setWall(c.x, c.y, d, OPEN);
    seen[idx(nx, ny)] = 1;
    stack.push({ x: nx, y: ny });
  }
  // 輪を少し作る。そのうち何割かは通路の途中の扉にする
  const walls = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isCorr(x, y)) for (const d of [1, 2]) {
    const nx = x + DX[d], ny = y + DY[d];
    if (isCorr(nx, ny) && F.wall(x, y, d) === WALL) walls.push([x, y, d]);
  }
  rng.shuffle(walls);
  const loops = Math.round(walls.length * 0.07);
  for (let i = 0; i < loops; i++) { const [x, y, d] = walls[i]; F.setWall(x, y, d, rng.chance(0.35) ? DOOR : OPEN); }
  // 通路の途中の扉をさらに少し（迷路の分かれ道を扉で区切る）
  return finishOpen(F, rng, floor, up, rooms, new Set(), [2, 4], needShortcut);
}

// G：格子の部屋。同じ大きさの部屋が碁盤の目に並び、そのあいだを幅1の通路が通る
function genGrid(rng, floor, up, needShortcut) {
  const T = blankFloor(floor, 'G');
  const { F } = T;
  const off = rng.pick([0, 4]);                   // 通路の線の位置（0,5,10,15 か 4,9,14,19）
  const isLine = (v) => (v - off + 20) % 5 === 0;
  const starts = [];
  for (let v = 0; v < 20; v++) if (!isLine(v) && (v === 0 || isLine(v - 1))) starts.push(v);
  // 碁盤の目のひと升（4×4）ごとに使い道を決める
  const sealedFront = new Set();
  for (const sy of starts) for (const sx of starts) {
    const r = { x: sx, y: sy, w: 4, h: 4 };
    const upHere = T.inRect(r, up.x, up.y);
    const k = rng.next();
    if (!upHere && k < 0.08) { for (let yy = sy; yy < sy + 4; yy++) for (let xx = sx; xx < sx + 4; xx++) T.solid(xx, yy); continue; }
    if (k < 0.16) continue;                        // 広場：壁なし（通路の一部）
    if (k < 0.45) {
      // 2つに仕切った部屋（手前と奥、奥は手前を通って入る）
      const vertical = rng.chance(0.5);
      const a = vertical ? { x: sx, y: sy, w: 2, h: 4 } : { x: sx, y: sy, w: 4, h: 2 };
      const b = vertical ? { x: sx + 2, y: sy, w: 2, h: 4 } : { x: sx, y: sy + 2, w: 4, h: 2 };
      const ia = T.addRoom(a), ib = T.addRoom(b);
      if (vertical) F.setWall(a.x + 1, a.y + rng.int(4), 1, DOOR); else F.setWall(a.x + rng.int(4), a.y + 1, 2, DOOR);
      sealedFront.add(rng.chance(0.5) ? ia : ib);
      continue;
    }
    if (k < 0.6) {
      // 中に小部屋（2×2）を置いた部屋：外側がロの字の通路になる
      const inner = { x: sx + 1, y: sy + 1, w: 2, h: 2 };
      T.wallAround(r);
      T.addRoom(inner);
      continue;
    }
    T.addRoom(r);
  }
  // 通路の線の一部をふさいで、ただの碁盤にならないようにする
  for (let v = 0; v < 20; v++) if (isLine(v)) for (let u = 0; u < 19; u++) {
    if (!rng.chance(0.12)) continue;
    if (isLine(u + 1) || isLine(u)) continue;
    // 縦の線（x = v）を u と u+1 のあいだで、横の線（y = v）も同様に
    if (rng.chance(0.5)) { if (F.cell(v, u).room < 0 && F.cell(v, u + 1).room < 0) F.setWall(v, u, 2, WALL); }
    else if (F.cell(u, v).room < 0 && F.cell(u + 1, v).room < 0) F.setWall(u, v, 1, WALL);
  }
  return finishOpen(F, rng, floor, up, T.rooms, sealedFront, [2, 4], needShortcut);
}

// H：大広間。中央に柱の並ぶ大きな広間、その周りを通路がめぐり、外側に小部屋が並ぶ
function genHall(rng, floor, up, needShortcut) {
  const T = blankFloor(floor, 'H');
  const { F } = T;
  const band = 3;                                   // 外周：部屋2列＋通路1列
  // 広間の形：辺ごとに、通路のすぐ内側へもう1列ぶん部屋を並べて広間を狭めることがある（最大2辺。広間が長方形や片寄りになる）
  const deep = new Set(rng.shuffle([0, 1, 2, 3]).slice(0, rng.pick([0, 1, 1, 2])));   // 0北 1東 2南 3西
  const ins = [0, 1, 2, 3].map(d => deep.has(d) ? band + 2 : band);
  const hall = { x: ins[3], y: ins[0], w: W - ins[1] - ins[3], h: H - ins[0] - ins[2] };
  // 広間の壁：周りの通路とのあいだ。ところどころ開けて出入り口にする（内側に部屋を並べた辺には開けない）
  T.wallAround(hall);
  const gates = [];
  for (let xx = hall.x; xx < hall.x + hall.w; xx++) { if (!deep.has(0)) gates.push([xx, hall.y, 0]); if (!deep.has(2)) gates.push([xx, hall.y + hall.h - 1, 2]); }
  for (let yy = hall.y; yy < hall.y + hall.h; yy++) { if (!deep.has(3)) gates.push([hall.x, yy, 3]); if (!deep.has(1)) gates.push([hall.x + hall.w - 1, yy, 1]); }
  rng.shuffle(gates);
  for (const [x, y, d] of gates.slice(0, rng.range(4, 7))) F.setWall(x, y, d, OPEN);
  // 内側の部屋の列（通路と広間のあいだ、2列）。長さ2〜4で区切る
  const innerStrips = [];
  if (deep.has(0)) innerStrips.push({ horiz: true, y: band, x0: band, x1: W - band });
  if (deep.has(2)) innerStrips.push({ horiz: true, y: H - band - 2, x0: band, x1: W - band });
  if (deep.has(3)) innerStrips.push({ horiz: false, x: band, y0: ins[0], y1: H - ins[2] });
  if (deep.has(1)) innerStrips.push({ horiz: false, x: W - band - 2, y0: ins[0], y1: H - ins[2] });
  for (const s of innerStrips) {
    let pos = s.horiz ? s.x0 : s.y0;
    const end = s.horiz ? s.x1 : s.y1;
    while (pos < end) {
      const len = Math.min(end - pos, rng.range(2, 4));
      const r = s.horiz ? { x: pos, y: s.y, w: len, h: 2 } : { x: s.x, y: pos, w: 2, h: len };
      pos += len;
      if (T.inRect(r, up.x, up.y)) continue;
      T.addRoom(r);
    }
  }
  // 広間の中の作り：毎回同じに見えないよう、いくつかの型から選ぶ。上り階段の区画は柱や壁にしない
  const pillar = (x, y) => { if (!(x === up.x && y === up.y) && T.inRect(hall, x, y)) T.solid(x, y); };
  const hx0 = hall.x, hy0 = hall.y, hx1 = hall.x + hall.w - 1, hy1 = hall.y + hall.h - 1;
  // 広間を区切る壁（縦なら x と x+1 のあいだ、横なら y と y+1 のあいだ）。ところどころ開ける
  const divider = (vertical, at, openings) => {
    const span = vertical ? [hy0, hy1] : [hx0, hx1];
    const cells = []; for (let k = span[0]; k <= span[1]; k++) cells.push(k);
    const open = new Set(rng.shuffle(cells.slice()).slice(0, openings));
    for (const k of cells) if (!open.has(k)) { if (vertical) F.setWall(at, k, 1, WALL); else F.setWall(k, at, 2, WALL); }
  };
  const variant = rng.pick(['grid', 'nave', 'ring', 'sanctum', 'twin', 'quad']);
  F.hallVariant = variant;
  if (variant === 'grid') {
    // 碁盤の目に並ぶ柱
    const step = rng.pick([3, 4]), ph = rng.int(2) + 1;
    for (let yy = hy0 + ph; yy < hy1; yy += step) for (let xx = hx0 + ph; xx < hx1; xx += step) pillar(xx, yy);
  } else if (variant === 'nave') {
    // 身廊：2列の柱が向かい合って、中央に太い通り道を作る（縦か横）
    const vert = rng.chance(0.5), inset = rng.pick([3, 4]), gap = rng.pick([2, 3]);
    for (let k = (vert ? hy0 : hx0) + 1; k < (vert ? hy1 : hx1); k += gap) {
      if (vert) { pillar(hx0 + inset, k); pillar(hx1 - inset, k); } else { pillar(k, hy0 + inset); pillar(k, hy1 - inset); }
    }
  } else if (variant === 'ring') {
    // 柱の輪：広間の内側をぐるりと柱が囲み、中央は開けた空間
    const inset = rng.pick([2, 3]);
    for (let xx = hx0 + inset; xx <= hx1 - inset; xx += 2) { pillar(xx, hy0 + inset); pillar(xx, hy1 - inset); }
    for (let yy = hy0 + inset + 2; yy <= hy1 - inset - 2; yy += 2) { pillar(hx0 + inset, yy); pillar(hx1 - inset, yy); }
  } else if (variant === 'sanctum') {
    // 聖所：広間の中央に壁で囲まれた小部屋。周りに柱をまばらに
    const sw = rng.range(4, 6), sh = rng.range(4, 6);
    const r = { x: hx0 + Math.floor((hall.w - sw) / 2), y: hy0 + Math.floor((hall.h - sh) / 2), w: sw, h: sh };
    if (!T.inRect(r, up.x, up.y)) T.addRoom(r);
    for (let yy = hy0 + 1; yy < hy1; yy += 3) for (let xx = hx0 + 1; xx < hx1; xx += 3) {
      if (xx >= r.x - 1 && xx <= r.x + r.w && yy >= r.y - 1 && yy <= r.y + r.h) continue;
      if (rng.chance(0.6)) pillar(xx, yy);
    }
  } else if (variant === 'twin') {
    // 二つの広間：真ん中を壁で仕切り、数か所だけ行き来できる。それぞれに柱
    const vert = rng.chance(0.5), mid = (vert ? hx0 : hy0) + Math.floor((vert ? hall.w : hall.h) / 2) - 1;
    divider(vert, mid, rng.range(2, 3));
    const step = 3;
    for (let yy = hy0 + 1; yy < hy1; yy += step) for (let xx = hx0 + 1; xx < hx1; xx += step) {
      if ((vert ? xx : yy) === mid || (vert ? xx : yy) === mid + 1) continue;
      pillar(xx, yy);
    }
  } else {
    // 四つの間：十字の壁で広間を4つに分け、それぞれの真ん中に柱
    const mx = hx0 + Math.floor(hall.w / 2) - 1, my = hy0 + Math.floor(hall.h / 2) - 1;
    divider(true, mx, rng.range(2, 3));
    divider(false, my, rng.range(2, 3));
    for (const [cx, cy] of [[hx0 + 3, hy0 + 3], [hx1 - 3, hy0 + 3], [hx0 + 3, hy1 - 3], [hx1 - 3, hy1 - 3]]) pillar(cx, cy);
  }
  // 外周の小部屋（2列の帯を、長さ2〜4で区切る）
  const sides = [
    { horiz: true, y: 0, x0: 0, x1: W },            // 北
    { horiz: true, y: H - 2, x0: 0, x1: W },        // 南
    { horiz: false, x: 0, y0: 2, y1: H - 2 },       // 西
    { horiz: false, x: W - 2, y0: 2, y1: H - 2 },   // 東
  ];
  // 外周の小部屋は、4辺すべてとは限らない（1〜2辺は開けた回廊のままにすることがある）
  const bare = new Set(rng.shuffle([0, 1, 2, 3]).slice(0, rng.pick([0, 0, 1, 2])));
  for (const [si, s] of sides.entries()) {
    if (bare.has(si)) continue;
    let pos = s.horiz ? s.x0 : s.y0;
    const end = s.horiz ? s.x1 : s.y1;
    while (pos < end) {
      const len = Math.min(end - pos, rng.range(2, 4));
      const r = s.horiz ? { x: pos, y: s.y, w: len, h: 2 } : { x: s.x, y: pos, w: 2, h: len };
      pos += len;
      if (T.inRect(r, up.x, up.y) || rng.chance(0.15)) continue;   // 上り階段の場所と、ところどころは通路のまま
      T.addRoom(r);
    }
  }
  return finishOpen(F, rng, floor, up, T.rooms, new Set(), [2, 3], needShortcut);
}

// I：回廊。四角い環が重なる。通路の環（幅1）と、四角い小部屋が並ぶ環（幅2）が交互になる。中心の狭い範囲にも小部屋を並べる。
// 形は毎回変わる：①全体で1組の同心の環 ②中心が片寄った環（端で切れて弧になる）③左右か上下に2組 ④4組。
// ときどき中心から外へまっすぐ抜ける通り道（放射路）が環を横切る
function genRings(rng, floor, up, needShortcut) {
  const T = blankFloor(floor, 'I');
  const { F, rooms } = T;
  const layout = rng.pick(['single', 'offset', 'twin', 'quad']);
  F.ringLayout = layout;
  // 環の組ごとの範囲（x0..x1, y0..y1。片寄りのときは地図の外まで広げる）。own：その組が受け持つ地図上の範囲
  const systems = [];
  const half = (a, b) => Math.floor((a + b) / 2);
  if (layout === 'single') systems.push({ x0: 0, y0: 0, x1: W - 1, y1: H - 1 });
  else if (layout === 'offset') {
    const sx = rng.pick([-1, 1]) * rng.range(4, 7), sy = rng.pick([-1, 1]) * rng.range(0, 5);
    // 片側だけ地図の外へ広げる（中心がずれ、外側の環が地図の端で切れて弧になる）
    systems.push({ x0: Math.min(0, sx), y0: Math.min(0, sy), x1: W - 1 + Math.max(0, sx), y1: H - 1 + Math.max(0, sy) });
  } else if (layout === 'twin') {
    if (rng.chance(0.5)) { const m = half(0, W - 1); systems.push({ x0: 0, y0: 0, x1: m, y1: H - 1 }, { x0: m + 1, y0: 0, x1: W - 1, y1: H - 1 }); }
    else { const m = half(0, H - 1); systems.push({ x0: 0, y0: 0, x1: W - 1, y1: m }, { x0: 0, y0: m + 1, x1: W - 1, y1: H - 1 }); }
  } else {
    const mx = half(0, W - 1), my = half(0, H - 1);
    systems.push({ x0: 0, y0: 0, x1: mx, y1: my }, { x0: mx + 1, y0: 0, x1: W - 1, y1: my }, { x0: 0, y0: my + 1, x1: mx, y1: H - 1 }, { x0: mx + 1, y0: my + 1, x1: W - 1, y1: H - 1 });
  }
  const own = (x, y) => systems.length === 1 ? 0 : systems.findIndex(r => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
  const ringOf = (x, y) => { const r = systems[own(x, y)]; return Math.min(x - r.x0, y - r.y0, r.x1 - x, r.y1 - y); };
  // 環の区画を、環に沿った順に並べる（地図の外は除き、途切れたところで分ける）
  const ringSegments = (r, k) => {
    const x0 = r.x0 + k, y0 = r.y0 + k, x1 = r.x1 - k, y1 = r.y1 - k;
    const path = [];
    for (let x = x0; x <= x1; x++) path.push([x, y0]);
    for (let y = y0 + 1; y <= y1; y++) path.push([x1, y]);
    if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) path.push([x, y1]);
    if (x1 > x0) for (let y = y1 - 1; y > y0; y--) path.push([x0, y]);
    const segs = []; let cur = [];
    for (const c of path) {
      const ok = F.inside(c[0], c[1]) && own(c[0], c[1]) === systems.indexOf(r) && ringOf(c[0], c[1]) === k;
      if (ok) cur.push(c); else if (cur.length) { segs.push(cur); cur = []; }
    }
    if (cur.length) segs.push(cur);
    // 一周つながっている環で、先頭と末尾が地図の外で切れていなければ1本のまま
    return segs;
  };
  // 環の並び：外から「通路の環（幅1）」と「部屋の環（幅2）」が交互。どちらから始まるかは毎回変わる。
  // 中心に残った狭い範囲（芯）は、四角い部屋を並べる。band[組][深さ] = 帯の番号（部屋の環は2つの深さで1つの帯）
  const corrFirst = rng.chance(0.5);
  const bands = [];   // { sys, k0, k1, type: 'C' | 'R' | 'core' }
  const bandAt = systems.map(() => []);
  systems.forEach((r, si) => {
    const maxK = Math.floor(Math.min(r.x1 - r.x0, r.y1 - r.y0) / 2);
    let type = corrFirst ? 'C' : 'R';
    for (let k = 0; k <= maxK;) {
      const mn = Math.min(r.x1 - r.x0, r.y1 - r.y0) + 1 - 2 * k;
      if ((type === 'R' && mn <= 5) || (type === 'C' && mn <= 3)) {
        const b = bands.push({ sys: si, k0: k, k1: maxK, type: 'core' }) - 1;
        for (let kk = k; kk <= maxK; kk++) bandAt[si][kk] = b;
        break;
      }
      const w = type === 'R' ? 2 : 1;
      const b = bands.push({ sys: si, k0: k, k1: k + w - 1, type }) - 1;
      for (let kk = k; kk < k + w; kk++) bandAt[si][kk] = b;
      k += w; type = type === 'R' ? 'C' : 'R';
    }
  });
  const bandOf = (x, y) => bandAt[own(x, y)][ringOf(x, y)];
  // 帯と帯のあいだ、組と組のあいだはすべて壁
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (const d of [1, 2]) {
    const nx = x + DX[d], ny = y + DY[d];
    if (F.inside(nx, ny) && bandOf(x, y) !== bandOf(nx, ny)) F.setWall(x, y, d, WALL);
  }
  // 放射路：組の中心から外へまっすぐ（縦か横、または十字）。この区画は部屋にしない
  const spoke = new Set();
  for (const r of systems) {
    if (!rng.chance(layout === 'quad' ? 0.25 : 0.45)) continue;
    const cx = half(r.x0, r.x1), cy = half(r.y0, r.y1);
    const dirs = rng.pick([['h'], ['v'], ['h', 'v']]);
    for (const dd of dirs) for (let t = (dd === 'h' ? r.x0 : r.y0); t <= (dd === 'h' ? r.x1 : r.y1); t++) {
      const x = dd === 'h' ? t : cx, y = dd === 'h' ? cy : t;
      if (F.inside(x, y) && own(x, y) === systems.indexOf(r)) spoke.add(y * W + x);
    }
  }
  // 帯を「列」に分けて部屋にする。列 = 帯を横切る区画の並び（部屋の環なら2区画、芯なら芯の短い辺ぶん）。
  // 続いた2〜4列を1つの四角い部屋にし、ときどき1列あけて通り道にする（内外の通路の環をつなぐ）。
  // 放射路や地図の外にかかる列は部屋にしない
  const gaps = [];
  const cutLine = (cols, bi) => {
    // 地図の外の区画は除く（片寄った環は端で切れて幅1になることがある）
    cols = cols.map(c => c.filter(([x, y]) => F.inside(x, y)));
    const ok = (col) => col.length && col.every(([x, y]) => F.inside(x, y) && own(x, y) === bands[bi].sys && bandOf(x, y) === bi && !spoke.has(y * W + x));
    let i = 0;
    while (i < cols.length) {
      if (!ok(cols[i])) { i++; continue; }
      let j = i;
      while (j < cols.length && ok(cols[j])) j++;
      // i..j-1 が部屋にできる列。2〜4列ずつ区切る（1列だけ余れば前の部屋に足す）
      let p = i;
      while (p < j) {
        let len = Math.min(j - p, rng.range(2, 4));
        if (j - p - len === 1) len = len < 4 ? len + 1 : len - 1;
        if (len >= 2 || j - i === 1) {
          const cells = cols.slice(p, p + len).flat();
          const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
          const rr = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
          if (rr.w * rr.h === cells.length && cells.length >= 2) T.addRoom(rr);
        }
        p += len;
        if (p < j - 2 && rng.chance(0.3)) { gaps.push(...cols[p]); p++; }   // 通り道
      }
      i = j;
    }
  };
  for (let bi = 0; bi < bands.length; bi++) {
    const b = bands[bi], r = systems[b.sys];
    if (b.type === 'C') continue;
    const x0 = r.x0 + b.k0, y0 = r.y0 + b.k0, x1 = r.x1 - b.k0, y1 = r.y1 - b.k0;
    const col = (xa, xb, ya, yb) => { const c = []; for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) c.push([x, y]); return c; };
    if (b.type === 'core') {
      // 芯：放射路で区切られた四角ごとに、長い辺に沿って列を並べる
      const split = (a0, a1, isSpoke) => {
        const out = []; let st = a0;
        for (let t = a0; t <= a1 + 1; t++) if (t > a1 || isSpoke(t)) { if (t > st) out.push([st, t - 1]); st = t + 1; }
        return out;
      };
      const onSpoke = (x, y) => F.inside(x, y) && spoke.has(y * W + x);
      // 放射路が芯を縦か横に貫く列・行（地図の外は数えない）
      const xr = split(x0, x1, (x) => { let n = 0; for (let y = y0; y <= y1; y++) { if (!F.inside(x, y)) continue; if (!onSpoke(x, y)) return false; n++; } return n > 0; });
      const yr = split(y0, y1, (y) => { let n = 0; for (let x = x0; x <= x1; x++) { if (!F.inside(x, y)) continue; if (!onSpoke(x, y)) return false; n++; } return n > 0; });
      for (const [ax, bx] of xr) for (const [ay, by] of yr) {
        if (bx - ax >= by - ay) cutLine(Array.from({ length: bx - ax + 1 }, (_, t) => col(ax + t, ax + t, ay, by)), bi);
        else cutLine(Array.from({ length: by - ay + 1 }, (_, t) => col(ax, bx, ay + t, ay + t)), bi);
      }
      continue;
    }
    // 部屋の環：上下の辺は角まで含め、左右の辺は角を除く
    cutLine(Array.from({ length: x1 - x0 + 1 }, (_, t) => col(x0 + t, x0 + t, y0, y0 + 1)), bi);
    cutLine(Array.from({ length: x1 - x0 + 1 }, (_, t) => col(x0 + t, x0 + t, y1 - 1, y1)), bi);
    cutLine(Array.from({ length: y1 - y0 - 3 }, (_, t) => col(x0, x0 + 1, y0 + 2 + t, y0 + 2 + t)), bi);
    cutLine(Array.from({ length: y1 - y0 - 3 }, (_, t) => col(x1 - 1, x1, y0 + 2 + t, y0 + 2 + t)), bi);
  }
  // 通り道と放射路：となりの部屋でない区画（同じ組）へ通じる
  for (const [x, y] of gaps) for (let d = 0; d < 4; d++) {
    const nx = x + DX[d], ny = y + DY[d];
    if (F.inside(nx, ny) && F.cell(x, y).room < 0 && F.cell(nx, ny).room < 0 && own(nx, ny) === own(x, y)) F.setWall(x, y, d, OPEN);
  }
  for (const i of spoke) {
    const x = i % W, y = Math.floor(i / W);
    for (const d of [1, 2]) {
      const nx = x + DX[d], ny = y + DY[d];
      if (F.inside(nx, ny) && spoke.has(ny * W + nx) && own(x, y) === own(nx, ny) && F.cell(x, y).room < 0 && F.cell(nx, ny).room < 0) F.setWall(x, y, d, OPEN);
    }
  }
  // 環を区切る（部屋の帯の、部屋にならなかった区画は通路のまま）。通路の環のところどころをふさぐ（ぐるりと回れないところを作る）
  for (let bi = 0; bi < bands.length; bi++) {
    const b = bands[bi];
    if (b.type !== 'C') continue;
    for (const cells of ringSegments(systems[b.sys], b.k0)) {
      const cuts = rng.range(0, 2);
      for (let c = 0; c < cuts && cells.length > 2; c++) {
        const j = rng.int(cells.length - 1);
        const [x, y] = cells[j], [nx, ny] = cells[j + 1];
        if (F.cell(x, y).room >= 0 || F.cell(nx, ny).room >= 0 || spoke.has(y * W + x) || spoke.has(ny * W + nx)) continue;
        const d = [0, 1, 2, 3].find(dd => x + DX[dd] === nx && y + DY[dd] === ny);
        if (d !== undefined) F.setWall(x, y, d, WALL);
      }
    }
  }
  return finishOpen(F, rng, floor, up, rooms, new Set(), [3, 5], needShortcut);
}

// E：部屋を通路で結ぶ階（Rogue や「不思議のダンジョン」のつなぎ方）。
// 小部屋を階じゅうにぎっしり置き（となり合ってもよい）、すき間の岩盤に通路の合流点をいくつか置く。
// 近い部屋・合流点どうしを、扉から出て折れ曲がる短い通路で結ぶ（全体が1つにつながる木＋少しの輪）。
// さらに部屋から近くの通路の途中へ支線を通す。通路は交わったり分かれたりして十字路や丁字路になり、ときどき行き止まりの枝道もある
function genLinked(rng, floor, up, needShortcut) {
  const T = blankFloor(floor, 'E');
  const { F, rooms } = T;
  const idx = (x, y) => y * W + x;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) T.solid(x, y);
  const open = (x, y) => { F.cell(x, y).solid = false; };
  const link = (x0, y0, x1, y1) => { const d = [0, 1, 2, 3].find(dd => x0 + DX[dd] === x1 && y0 + DY[dd] === y1); F.setWall(x0, y0, d, OPEN); };
  const gapOf = (a, b) => Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)) + Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  // 部屋を置く。となり合ってもよい（あいだは壁）が、重ならない
  const want = rng.range(18, 22);
  const fits = (r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= W && r.y + r.h <= H &&
    rooms.every(o => r.x >= o.x + o.w || o.x >= r.x + r.w || r.y >= o.y + o.h || o.y >= r.y + r.h);
  const size = () => {
    let w = rng.range(2, 4), h = rng.range(2, 4);
    if (rng.chance(0.12)) { if (rng.chance(0.5)) { w = 5; h = Math.min(h, 3); } else { h = 5; w = Math.min(w, 3); } }
    return [w, h];
  };
  const place = (r) => {
    T.addRoom(r);
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) {
      open(xx, yy);
      if (xx < r.x + r.w - 1) F.setWall(xx, yy, 1, OPEN);
      if (yy < r.y + r.h - 1) F.setWall(xx, yy, 2, OPEN);
    }
  };
  // 上り階段は部屋の中に
  for (let t = 0; t < 50 && !rooms.length; t++) {
    const [w, h] = size();
    const r = { x: up.x - rng.int(w), y: up.y - rng.int(h), w, h };
    if (fits(r)) place(r);
  }
  if (!rooms.length) return null;
  // 置ける候補をいくつか作り、周りの部屋から2区画ほど離れたものを選ぶ（むらなく散らしてから、すき間を詰める）。
  // ときどき、となりの部屋とくっつける
  const nearGap = (r) => Math.min(...rooms.map(o => gapOf(r, o)));
  for (let t = 0; t < 60 && rooms.length < want; t++) {
    let best = null, bg = -1;
    const touchOK = rng.chance(0.3);
    for (let k = 0; k < 40; k++) {
      const [w, h] = size();
      const r = { x: rng.int(W - w + 1), y: rng.int(H - h + 1), w, h };
      if (!fits(r)) continue;
      const g0 = nearGap(r);
      if (g0 === 0 && !touchOK) continue;
      const g = Math.min(g0, 2) + rng.next();
      if (g > bg) { best = r; bg = g; }
    }
    if (best) place(best);
  }
  if (rooms.length < 14) return null;
  const corr = new Uint8Array(W * H);
  const isRock = (x, y) => F.inside(x, y) && F.cell(x, y).solid;
  // 合流点：部屋から2区画以上離れた岩盤のうち、なるべく広いすき間の中ほど
  const nodes = [];
  const distRoom = (x, y) => Math.min(...rooms.map(r => Math.max(0, r.x - x, x - (r.x + r.w - 1)) + Math.max(0, r.y - y, y - (r.y + r.h - 1))));
  const wantNodes = rng.range(3, 5);
  const nodeCand = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isRock(x, y) && distRoom(x, y) >= 2) nodeCand.push({ x, y, d: distRoom(x, y) + rng.next() });
  nodeCand.sort((a, b) => b.d - a.d);
  for (const p of nodeCand) {
    if (nodes.length >= wantNodes) break;
    if (nodes.some(n => Math.abs(n.x - p.x) + Math.abs(n.y - p.y) < 4)) continue;
    nodes.push({ x: p.x, y: p.y, w: 1, h: 1, node: true });
  }
  for (const n of nodes) { open(n.x, n.y); corr[idx(n.x, n.y)] = 1; }
  const ends = [...rooms, ...nodes];   // 結ぶ相手：部屋と合流点
  // r の d 側の外の1区画（部屋なら扉の位置、合流点ならその区画）
  const exitsOf = (r, d) => {
    if (r.node) return [{ x: r.x, y: r.y, door: null }];
    const out = [];
    if (d === 0 || d === 2) for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y: d === 0 ? r.y - 1 : r.y + r.h, door: [x, d === 0 ? r.y : r.y + r.h - 1, d] });
    else for (let y = r.y; y < r.y + r.h; y++) out.push({ x: d === 3 ? r.x - 1 : r.x + r.w, y, door: [d === 3 ? r.x : r.x + r.w - 1, y, d] });
    return out.filter(e => F.inside(e.x, e.y) && F.cell(e.x, e.y).room < 0);
  };
  const seg = (pts, x1, y1) => {
    let { x, y } = pts[pts.length - 1];
    while (x !== x1 || y !== y1) { if (x !== x1) x += Math.sign(x1 - x); else y += Math.sign(y1 - y); pts.push({ x, y }); }
  };
  const routes = (ea, eb) => {
    const out = [];
    const mk = (via) => { const pts = [{ x: ea.x, y: ea.y }]; for (const v of via) seg(pts, v[0], v[1]); seg(pts, eb.x, eb.y); return pts; };
    out.push(mk([[eb.x, ea.y]]), mk([[ea.x, eb.y]]));
    const mx = rng.range(Math.min(ea.x, eb.x), Math.max(ea.x, eb.x)), my = rng.range(Math.min(ea.y, eb.y), Math.max(ea.y, eb.y));
    out.push(mk([[mx, ea.y], [mx, eb.y]]), mk([[ea.x, my], [eb.x, my]]));
    return out.filter(p => p.every(q => F.cell(q.x, q.y).room < 0));
  };
  const carve = (p) => { for (let k = 0; k < p.length; k++) { open(p[k].x, p[k].y); corr[idx(p[k].x, p[k].y)] = 1; if (k) link(p[k - 1].x, p[k - 1].y, p[k].x, p[k].y); } };
  const setDoor = (e) => { if (e && e.door) F.setWall(e.door[0], e.door[1], e.door[2], rng.chance(0.2) ? OPEN : DOOR); };
  const sides = (r, o) => {
    const s = [];
    if (o.y + o.h <= r.y) s.push(0); if (o.x >= r.x + r.w) s.push(1);
    if (o.y >= r.y + r.h) s.push(2); if (o.x + o.w <= r.x) s.push(3);
    return s;
  };
  const connect = (a, b) => {
    const ra = ends[a], rb = ends[b];
    let best = null;
    for (let t = 0; t < 12; t++) {
      const sa = sides(ra, rb), sb = sides(rb, ra);
      if (!sa.length || !sb.length) return false;
      const ea = rng.pick(exitsOf(ra, rng.pick(sa))), eb = rng.pick(exitsOf(rb, rng.pick(sb)));
      if (!ea || !eb) continue;
      for (const p of routes(ea, eb)) if (!best || p.length < best.p.length) best = { p, ea, eb };
    }
    if (!best || best.p.length > 9) return false;
    carve(best.p); setDoor(best.ea); setDoor(best.eb);
    return true;
  };
  // 近いものどうしの辺（それぞれ近い順に4つ）
  const cand = new Map();
  ends.forEach((r, a) => {
    const near = ends.map((o, b) => [b, gapOf(r, o)]).filter(([b]) => b !== a).sort((p, q) => p[1] - q[1]).slice(0, 4);
    for (const [b, g] of near) { const k = Math.min(a, b) * 64 + Math.max(a, b); if (!cand.has(k)) cand.set(k, [Math.min(a, b), Math.max(a, b), g + rng.next() * 2 + (r.node || ends[b].node ? -1 : 0)]); }
  });
  const edges = [...cand.values()].sort((p, q) => p[2] - q[2]);
  const par = ends.map((_, k) => k);
  const find = (k) => par[k] === k ? k : (par[k] = find(par[k]));
  const unused = [];
  for (const [a, b] of edges) {
    if (find(a) === find(b)) { unused.push([a, b]); continue; }
    if (connect(a, b)) par[find(a)] = find(b);
  }
  // 支線：部屋の扉から、近くの通路の途中まで（丁字路になる）。まだつながっていない部屋もこれで結ぶ
  const branch = (ri) => {
    const r = rooms[ri];
    const starts = rng.shuffle([0, 1, 2, 3].flatMap(d => exitsOf(r, d)));
    let best = null;
    for (const e of starts.slice(0, 6)) {
      if (corr[idx(e.x, e.y)]) continue;
      // 岩盤だけを通って、いちばん近い通路の区画まで
      const prev = new Int16Array(W * H).fill(-1);
      const q = [idx(e.x, e.y)]; prev[q[0]] = q[0];
      let hit = -1;
      for (let h = 0; h < q.length && hit < 0; h++) {
        const c = q[h], cx = c % W, cy = (c - cx) / W;
        for (const d of rng.shuffle([0, 1, 2, 3])) {
          const x = cx + DX[d], y = cy + DY[d], k = idx(x, y);
          if (!F.inside(x, y) || prev[k] >= 0) continue;
          if (corr[k]) { prev[k] = c; hit = k; break; }
          if (!isRock(x, y)) continue;
          prev[k] = c; q.push(k);
        }
      }
      if (hit < 0) continue;
      const p = [];
      for (let k = hit; ; k = prev[k]) { p.push({ x: k % W, y: (k - k % W) / W }); if (k === prev[k]) break; }
      if (p.length > 7) continue;
      if (!best || p.length < best.p.length) best = { p, e };
    }
    if (!best) return false;
    carve(best.p.reverse()); setDoor(best.e);
    return true;
  };
  // 通路の区画がどの部屋の組につながっているかを、あとで数え直す（支線でつないだ部屋をまとめる）
  const regroup = () => {
    const seen = new Int16Array(W * H).fill(-1);
    let g = 0;
    for (let s = 0; s < W * H; s++) {
      const sx = s % W, sy = (s - sx) / W;
      if (seen[s] >= 0 || F.cell(sx, sy).solid) continue;
      const st = [s]; seen[s] = g;
      while (st.length) {
        const c = st.pop(), cx = c % W, cy = (c - cx) / W;
        for (let d = 0; d < 4; d++) {
          const x = cx + DX[d], y = cy + DY[d], k = idx(x, y);
          if (F.inside(x, y) && seen[k] < 0 && F.wall(cx, cy, d) !== WALL && !F.cell(x, y).solid) { seen[k] = g; st.push(k); }
        }
      }
      g++;
    }
    return seen;
  };
  // 合流点から四方へ腕を伸ばし、近くの通路か部屋の壁（扉をつける）まで通す（十字路にする）
  const arm = (n, d) => {
    if (F.wall(n.x, n.y, d) !== WALL) return true;
    const pts = [{ x: n.x, y: n.y }];
    let x = n.x, y = n.y;
    for (let k = 0; k < 7; k++) {
      x += DX[d]; y += DY[d];
      if (!F.inside(x, y)) return false;
      const c = F.cell(x, y);
      if (c.room >= 0) {
        const last = pts[pts.length - 1];
        carve(pts); F.setWall(last.x, last.y, d, rng.chance(0.2) ? OPEN : DOOR);
        return true;
      }
      pts.push({ x, y });
      if (!c.solid) { carve(pts); return true; }
    }
    return false;
  };
  for (const n of nodes) for (const d of rng.shuffle([0, 1, 2, 3])) arm(n, d);
  // つながっていない部屋は支線で
  for (let it = 0; it < 4; it++) {
    const seen = regroup();
    const g0 = seen[idx(up.x, up.y)];
    const lost = rooms.map((r, k) => k).filter(k => seen[idx(rooms[k].x, rooms[k].y)] !== g0);
    if (!lost.length) break;
    for (const k of lost) branch(k);
  }
  // 輪と支線を足す（十字路・丁字路を増やす）
  let loops = rng.range(2, 4);
  for (const [a, b] of rng.shuffle(unused)) { if (loops <= 0) break; if (connect(a, b)) loops--; }
  let br = rng.range(3, 5);
  for (const k of rng.shuffle(rooms.map((_, k) => k))) { if (br <= 0) break; if (branch(k)) br--; }
  {
    const seen = regroup();
    const g0 = seen[idx(up.x, up.y)];
    if (rooms.some(r => seen[idx(r.x, r.y)] !== g0)) return null;
    // 十字路（四方に通じる通路の区画）が1つもなければ作り直す。転移装置はここに置く（finishOpen）
    const cross = nodes.filter(n => seen[idx(n.x, n.y)] === g0 && [0, 1, 2, 3].every(d => F.wall(n.x, n.y, d) !== WALL));
    if (!cross.length) return null;
    // 届かない合流点は岩盤に戻す
    for (const n of nodes) if (seen[idx(n.x, n.y)] !== g0) T.solid(n.x, n.y);
  }
  // 行き止まりの枝道：通路の途中から岩盤へまっすぐ2〜3区画
  let stubs = rng.range(0, 2);
  for (const p of rng.shuffle(F.openCells().filter(q => corr[idx(q.x, q.y)]))) {
    if (stubs <= 0) break;
    const d = rng.int(4), len = rng.range(2, 3);
    const pts = [];
    let x = p.x, y = p.y, ok = true;
    for (let k = 0; k < len; k++) {
      x += DX[d]; y += DY[d];
      if (!isRock(x, y)) { ok = false; break; }
      if ([0, 1, 2, 3].some(e => e !== (d + 2) % 4 && F.inside(x + DX[e], y + DY[e]) && !F.cell(x + DX[e], y + DY[e]).solid)) { ok = false; break; }
      pts.push({ x, y });
    }
    if (!ok) continue;
    carve([p, ...pts]);
    stubs--;
  }
  F.linkStyle = '部屋' + rooms.length;
  return finishOpen(F, rng, floor, up, rooms, new Set(), [0, 0], needShortcut);
}

// J：洞窟。いびつな溜まりを曲がりくねった洞穴で結び、洞穴は途中で分かれたり行き止まりの枝をのばしたりする。
// 岩盤の奥（洞穴から離れた所）には小部屋や枝道を掘り、使われない岩盤を減らす。ところどころに小部屋
function genCave(rng, floor, up, needShortcut) {
  const T = blankFloor(floor, 'J');
  const { F } = T;
  const idx = (x, y) => y * W + x;
  // 洞穴：いくつかの「溜まり」（いびつな小さい空洞）を、曲がりくねった細い洞穴で結ぶ。
  // ところどころで洞穴が分かれ、行き止まりの枝も伸びる（大広間にしない）
  const rock = new Uint8Array(W * H).fill(1);
  const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const dig = (x, y) => { if (inside(x, y)) rock[idx(x, y)] = 0; };
  // 溜まりの位置：階じゅうに散らす（上り階段も1つ）
  const nodes = [{ x: up.x, y: up.y }];
  const nNodes = rng.range(9, 12);
  for (let t = 0; t < 400 && nodes.length < nNodes; t++) {
    let best = null, bd = -1;
    for (let k = 0; k < 12; k++) {
      const p = { x: rng.range(1, W - 2), y: rng.range(1, H - 2) };
      const dmin = Math.min(...nodes.map(n => Math.abs(n.x - p.x) + Math.abs(n.y - p.y)));
      if (dmin > bd) { bd = dmin; best = p; }
    }
    if (bd >= 4) nodes.push(best);
  }
  // 溜まり：中心のまわりを、いびつに掘る（2〜7区画くらい）
  for (const n of nodes) {
    dig(n.x, n.y);
    const r = rng.chance(0.55) ? 2 : 1;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const dd = Math.abs(dx) + Math.abs(dy);
      if (dd && rng.chance(dd === 1 ? 0.6 : dd === 2 ? 0.3 : 0.12)) dig(n.x + dx, n.y + dy);
    }
  }
  // 曲がりくねった洞穴：a から b へ、向かう向きを主にしつつ、ときどき横へそれる
  const worm = (x, y, tx, ty, maxLen = 80) => {
    let px = -1;
    for (let k = 0; k < maxLen && (x !== tx || y !== ty); k++) {
      const toward = [];
      if (tx > x) toward.push(1); if (tx < x) toward.push(3); if (ty > y) toward.push(2); if (ty < y) toward.push(0);
      let d = rng.chance(0.65) ? rng.pick(toward) : rng.int(4);
      if (d === px && rng.chance(0.3)) d = rng.pick(toward);
      const nx = x + DX[d], ny = y + DY[d];
      if (!inside(nx, ny)) continue;
      x = nx; y = ny; dig(x, y); px = (d + 2) % 4;
      if (rng.chance(0.2)) { const e = rng.int(4); dig(x + DX[e], y + DY[e]); }   // ときどき幅2に
    }
  };
  // 近い溜まりどうしを結ぶ（全体がつながる木＋輪を少し）
  const par = nodes.map((_, i) => i);
  const find = (i) => par[i] === i ? i : (par[i] = find(par[i]));
  const pairs = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) pairs.push([i, j, Math.abs(nodes[i].x - nodes[j].x) + Math.abs(nodes[i].y - nodes[j].y) + rng.next() * 3]);
  pairs.sort((p, q) => p[2] - q[2]);
  const spare = [];
  for (const [i, j] of pairs) {
    if (find(i) === find(j)) { spare.push([i, j]); continue; }
    par[find(i)] = find(j);
    worm(nodes[i].x, nodes[i].y, nodes[j].x, nodes[j].y);
  }
  for (const [i, j] of spare.slice(0, rng.range(1, 3))) worm(nodes[i].x, nodes[i].y, nodes[j].x, nodes[j].y);
  // 行き止まりの枝：洞穴の途中から、岩盤へ短くのびる
  const nBranch = rng.range(6, 9);
  for (let b = 0; b < nBranch; b++) {
    const cells = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!rock[idx(x, y)]) cells.push([x, y]);
    const [sx, sy] = rng.pick(cells);
    const len = rng.range(3, 7);
    worm(sx, sy, Math.max(0, Math.min(W - 1, sx + rng.range(-len, len))), Math.max(0, Math.min(H - 1, sy + rng.range(-len, len))), len + 2);
  }
  rock[idx(up.x, up.y)] = 0;
  // 小部屋：岩盤の中に掘る（洞穴とは扉でつながる）
  const want = rng.range(5, 7);
  for (let t = 0; t < 300 && T.rooms.length < want; t++) {
    const w = rng.range(2, 3), h = rng.range(2, 3);
    const r = { x: rng.int(W - w + 1), y: rng.int(H - h + 1), w, h };
    if (T.inRect(r, up.x, up.y)) continue;
    if (T.rooms.some(o => r.x < o.x + o.w + 1 && o.x < r.x + r.w + 1 && r.y < o.y + o.h + 1 && o.y < r.y + r.h + 1)) continue;
    let rk = 0;
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) rk += rock[idx(xx, yy)];
    if (rk < r.w * r.h * 0.6) continue;              // 岩盤の多いところに掘る
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) rock[idx(xx, yy)] = 0;
    T.addRoom(r);
  }
  // 空白地帯を減らす：まわり5×5がすべて岩盤の区画（洞穴から2区画以上離れた岩盤の奥）があれば、
  // （なくなっても洞穴が6割に満たなければ、まわり3×3がすべて岩盤の区画も）
  // そこに小部屋を掘るか、いちばん近い洞穴から曲がりくねった枝道を掘り込む
  const deepCells = () => {
    const out = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let all = true;
      for (let dy = -R; dy <= R && all; dy++) for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && !rock[idx(xx, yy)]) { all = false; break; }
      }
      if (all) out.push([x, y]);
    }
    return out;
  };
  let R = 2;
  const openRatio = () => { let n = 0; for (let k = 0; k < W * H; k++) n += rock[k] ? 0 : 1; return n / (W * H); };
  for (let guard = 0; guard < 24; guard++) {
    let deep = deepCells();
    // 奥まった岩がなくなっても洞穴が少なければ、3×3の岩の塊にも枝を掘り込む
    if (!deep.length && R === 2 && openRatio() < 0.6) { R = 1; deep = deepCells(); }
    if (!deep.length || (R === 1 && openRatio() >= 0.6)) break;
    const [cx, cy] = rng.pick(deep);
    let dug = false;
    if (T.rooms.length < want + 3 && rng.chance(0.6)) {
      const w = rng.range(2, 3), h = rng.range(2, 3);
      const r = { x: Math.max(0, Math.min(W - w, cx - (w >> 1))), y: Math.max(0, Math.min(H - h, cy - (h >> 1))), w, h };
      if (!T.inRect(r, up.x, up.y) && !T.rooms.some(o => r.x < o.x + o.w + 1 && o.x < r.x + r.w + 1 && r.y < o.y + o.h + 1 && o.y < r.y + r.h + 1)) {
        for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) rock[idx(xx, yy)] = 0;
        T.addRoom(r); dug = true;
      }
    }
    if (!dug) {
      // 枝道：深いところから、いちばん近い洞穴（部屋でない）へ、ときどき曲がりながら掘る
      let best = null;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!rock[idx(x, y)] && F.cell(x, y).room < 0) {
        const dd = Math.abs(x - cx) + Math.abs(y - cy);
        if (!best || dd < best.dd) best = { x, y, dd };
      }
      if (!best) break;
      worm(cx, cy, best.x, best.y);
    }
  }
  // 洞穴のまとまりのうち、上り階段とつながっていないものは、岩盤を掘ってつなぐ
  const label = () => {
    const lab = new Int32Array(W * H).fill(-1); let n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (rock[idx(x, y)] || lab[idx(x, y)] >= 0) continue;
      const q = [[x, y]]; lab[idx(x, y)] = n;
      while (q.length) {
        const [cx, cy] = q.pop();
        for (let d = 0; d < 4; d++) {
          const nx = cx + DX[d], ny = cy + DY[d];
          if (!F.inside(nx, ny) || rock[idx(nx, ny)] || lab[idx(nx, ny)] >= 0) continue;
          lab[idx(nx, ny)] = n; q.push([nx, ny]);
        }
      }
      n++;
    }
    return lab;
  };
  for (let guard = 0; guard < 30; guard++) {
    const lab = label();
    const main = lab[idx(up.x, up.y)];
    const other = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (lab[idx(x, y)] >= 0 && lab[idx(x, y)] !== main) other.push([x, y]);
    if (!other.length) break;
    // ほかのまとまりの1区画から、本体まで岩盤をまっすぐ（縦横）掘る
    const [sx, sy] = rng.pick(other);
    let best = null;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (lab[idx(x, y)] === main) {
      const dd = Math.abs(x - sx) + Math.abs(y - sy);
      if (!best || dd < best.dd) best = { x, y, dd };
    }
    let x = sx, y = sy;
    while (x !== best.x || y !== best.y) {
      if (x !== best.x && (y === best.y || rng.chance(0.5))) x += Math.sign(best.x - x); else y += Math.sign(best.y - y);
      if (F.cell(x, y).room < 0) rock[idx(x, y)] = 0;
    }
  }
  // 岩盤は四方を壁で閉じる。洞穴と部屋の境目は壁（扉はあとで付く）
  let open = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (rock[idx(x, y)]) T.solid(x, y); else open++;
  if (open < W * H * 0.5 || open > W * H * 0.68) return null;
  return finishOpen(F, rng, floor, up, T.rooms, new Set(), [1, 2], needShortcut);
}

const OPEN_THEMES = {
  A: { gap: [1, 1, 0.75, 0.55, 0.4], gapW: 1, leafMax: 5, leafArea: 12, stopP: 0.25, hallP: 0.10, clusterP: 0.20, nookP: 0.12, plazaP: 0.00, solidP: 0.04, extra: [3, 5], tree: false },
  B: { gap: [0.9, 0.85, 0.8, 0.7, 0.6], gapW: 1, leafMax: 4, leafArea: 9, stopP: 0.15, hallP: 0.05, clusterP: 0.30, nookP: 0.25, plazaP: 0.06, solidP: 0.05, extra: [6, 9], tree: false },
  C: { gap: [1, 1, 0.7, 0.5, 0.3], gapW: 2, leafMax: 5, leafArea: 12, stopP: 0.30, hallP: 0.20, clusterP: 0.15, nookP: 0.10, plazaP: 0.00, solidP: 0.03, extra: [3, 5], tree: false },
  D: { gap: [0.3, 0, 0, 0, 0], gapW: 1, leafMax: 5, leafArea: 12, stopP: 0.20, hallP: 0.15, clusterP: 0.30, nookP: 0.00, plazaP: 0.00, solidP: 0.02, extra: [4, 6], tree: false },
  E: { gap: [1, 0.9, 0.85, 0.75, 0.6], gapW: 1, leafMax: 4, leafArea: 9, stopP: 0.20, hallP: 0.08, clusterP: 0.25, nookP: 0.15, plazaP: 0.00, solidP: 0.04, extra: [0, 0], tree: true },
};

function tryGenerateOpen(rng, floor, up, theme, needShortcut) {
  const P = OPEN_THEMES[theme];
  const F = new Floor(floor);
  F.theme = theme;
  const idx = (x, y) => y * W + x;
  // 内側の壁をすべて取り払う
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x < W - 1) F.setWall(x, y, 1, OPEN);
    if (y < H - 1) F.setWall(x, y, 2, OPEN);
  }
  const setW = (x, y, d, v) => { if (F.inside(x + DX[d], y + DY[d])) F.setWall(x, y, d, v); };

  // 1. 区画割り
  const leaves = [];
  const split = (r, depth) => {
    const canV = r.w >= 4 + P.gapW, canH = r.h >= 4 + P.gapW;   // 両側に幅2以上を残せるか
    const small = r.w <= P.leafMax && r.h <= P.leafMax;
    if ((!canV && !canH) || (small && (r.w * r.h <= P.leafArea || rng.chance(P.stopP)))) { leaves.push(r); return; }
    const vertical = canV && (!canH || (r.w > r.h ? true : r.w < r.h ? false : rng.chance(0.5)));
    const gap = rng.chance(P.gap[Math.min(depth, P.gap.length - 1)]) ? P.gapW : 0;
    const len = vertical ? r.w : r.h;
    const c = rng.range(2, len - 2 - gap);            // 前半の幅
    if (vertical) {
      split({ x: r.x, y: r.y, w: c, h: r.h }, depth + 1);
      split({ x: r.x + c + gap, y: r.y, w: r.w - c - gap, h: r.h }, depth + 1);
    } else {
      split({ x: r.x, y: r.y, w: r.w, h: c }, depth + 1);
      split({ x: r.x, y: r.y + c + gap, w: r.w, h: r.h - c - gap }, depth + 1);
    }
  };
  split({ x: 0, y: 0, w: W, h: H }, 0);

  // 2. 区画の使い道：部屋・小部屋の集まり・広間・広場（壁なし）・岩盤
  const rooms = [];
  const roomOf = (x, y) => F.cell(x, y).room;
  const addRoom = (r) => {
    const i = rooms.length;
    rooms.push(r);
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) F.cell(xx, yy).room = i;
    return i;
  };
  const wallAround = (r) => {
    for (let xx = r.x; xx < r.x + r.w; xx++) { setW(xx, r.y, 0, WALL); setW(xx, r.y + r.h - 1, 2, WALL); }
    for (let yy = r.y; yy < r.y + r.h; yy++) { setW(r.x, yy, 3, WALL); setW(r.x + r.w - 1, yy, 1, WALL); }
  };
  const innerDoors = [];          // 小部屋の集まりの中の扉（あとで付ける）
  const sealedFront = new Set();  // 集まりの奥の部屋（外への扉を付けない）
  for (const r of leaves) {
    const area = r.w * r.h;
    const upHere = up.x >= r.x && up.x < r.x + r.w && up.y >= r.y && up.y < r.y + r.h;
    if (!upHere && area <= 6 && rng.chance(P.solidP)) {
      // 岩盤：すべての壁を閉じる
      for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) for (let d = 0; d < 4; d++) setW(xx, yy, d, WALL);
      F.cell(r.x, r.y).solid = true;
      continue;
    }
    if (rng.chance(P.plazaP)) continue;   // 広場：壁を立てない（通路の一部になる）
    wallAround(r);
    if (!upHere && rng.chance(P.nookP)) {
      // くぼみ：三方だけ壁を立て、一方を通路に開く（部屋ではなく通路の一部）
      const sides = [0, 1, 2, 3].filter(d => d === 0 ? r.y > 0 : d === 2 ? r.y + r.h < H : d === 3 ? r.x > 0 : r.x + r.w < W);
      if (sides.length) {
        const d = rng.pick(sides);
        if (d === 0 || d === 2) for (let xx = r.x; xx < r.x + r.w; xx++) setW(xx, d === 0 ? r.y : r.y + r.h - 1, d, OPEN);
        else for (let yy = r.y; yy < r.y + r.h; yy++) setW(d === 3 ? r.x : r.x + r.w - 1, yy, d, OPEN);
        // 中に短い仕切りを1本立てて、L字やコの字の通路にする
        if (r.w >= 3 && r.h >= 3) {
          if (d === 0 || d === 2) { const xx = r.x + 1 + rng.int(r.w - 2); for (let yy = r.y; yy < r.y + r.h - 1; yy++) setW(xx, d === 0 ? yy : yy + 1, 3, WALL); }
          else { const yy = r.y + 1 + rng.int(r.h - 2); for (let xx = r.x; xx < r.x + r.w - 1; xx++) setW(d === 3 ? xx : xx + 1, yy, 0, WALL); }
        }
        continue;
      }
    }
    if (area >= 8 && rng.chance(P.clusterP)) {
      // 小部屋の集まり：長い方向に2〜3つに仕切り、手前から順に扉でつなぐ
      const vertical = r.w >= r.h;
      const len = vertical ? r.w : r.h;
      const n = Math.min(len >= 6 ? 3 : 2, Math.floor(len / 2));
      const cuts = [];
      let pos = 0;
      for (let k = 0; k < n; k++) {
        const rest = len - pos, left = n - k;
        const size = k === n - 1 ? rest : rng.range(2, rest - 2 * (left - 1));
        cuts.push([pos, size]); pos += size;
      }
      const ids = cuts.map(([o, sz]) => addRoom(vertical ? { x: r.x + o, y: r.y, w: sz, h: r.h } : { x: r.x, y: r.y + o, w: r.w, h: sz }));
      ids.forEach((id, k) => {
        wallAround(rooms[id]);
        if (k > 0) {
          sealedFront.add(id);
          const a = rooms[ids[k - 1]];
          if (vertical) innerDoors.push([a.x + a.w - 1, a.y + rng.int(a.h), 1]);
          else innerDoors.push([a.x + rng.int(a.w), a.y + a.h - 1, 2]);
        }
      });
      // 手前（外とつながる側）をランダムに。奥の部屋は手前の部屋を通らないと入れない
      if (rng.chance(0.5)) { sealedFront.delete(ids[ids.length - 1]); sealedFront.add(ids[0]); for (let k = 1; k < ids.length - 1; k++) sealedFront.add(ids[k]); }
      continue;
    }
    const id = addRoom(r);
    if (area >= 12 && rng.chance(P.hallP)) rooms[id].hall = true;   // 広間（中に何もない大部屋）
  }
  for (const [x, y, d] of innerDoors) setW(x, y, d, DOOR);

  // 3. 通路だけを木の形にする（⑤：輪を作らない）
  const isCorr = (x, y) => F.inside(x, y) && roomOf(x, y) < 0 && !F.cell(x, y).solid;
  if (P.tree) {
    const seen = new Uint8Array(W * H);
    const starts = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isCorr(x, y)) starts.push({ x, y });
    rng.shuffle(starts);
    for (const s0 of starts) {
      if (seen[idx(s0.x, s0.y)]) continue;
      seen[idx(s0.x, s0.y)] = 1;
      const stack = [s0];
      const treeEdges = new Set();
      while (stack.length) {
        const c = stack[stack.length - 1];
        const ds = rng.shuffle([0, 1, 2, 3]).filter(d => {
          const nx = c.x + DX[d], ny = c.y + DY[d];
          return isCorr(nx, ny) && F.wall(c.x, c.y, d) === OPEN && !seen[idx(nx, ny)];
        });
        if (!ds.length) { stack.pop(); continue; }
        const d = ds[0], nx = c.x + DX[d], ny = c.y + DY[d];
        seen[idx(nx, ny)] = 1;
        treeEdges.add(Math.min(idx(c.x, c.y), idx(nx, ny)) + ':' + Math.max(idx(c.x, c.y), idx(nx, ny)));
        stack.push({ x: nx, y: ny });
      }
      // 木に使わなかった通路どうしの境目は壁にする
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!isCorr(x, y)) continue;
        for (const d of [1, 2]) {
          const nx = x + DX[d], ny = y + DY[d];
          if (!isCorr(nx, ny) || F.wall(x, y, d) !== OPEN) continue;
          const key = Math.min(idx(x, y), idx(nx, ny)) + ':' + Math.max(idx(x, y), idx(nx, ny));
          if (seen[idx(x, y)] && seen[idx(nx, ny)] && !treeEdges.has(key)) {
            // 別の木の辺かもしれないので、全部の木の辺を集めてから判断する
          }
        }
      }
      F._treeEdges = (F._treeEdges || new Set());
      for (const k of treeEdges) F._treeEdges.add(k);
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!isCorr(x, y)) continue;
      for (const d of [1, 2]) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!isCorr(nx, ny) || F.wall(x, y, d) !== OPEN) continue;
        const key = Math.min(idx(x, y), idx(nx, ny)) + ':' + Math.max(idx(x, y), idx(nx, ny));
        if (!F._treeEdges.has(key)) F.setWall(x, y, d, WALL);
      }
    }
    delete F._treeEdges;
  }

  return finishOpen(F, rng, floor, up, rooms, sealedFront, P.extra, needShortcut);
}

// 壁と部屋を作り終えた階に、扉・階段・近道・転移装置・玄室・罠を付けて仕上げる（区画割り以外の生成方式でも共通）。
// 前提：部屋は F.cell().room に番号、部屋の周りは壁。通路は room < 0 で、通路どうしは OPEN か WALL。
// 岩盤（通れない区画）は cell.solid = true で四方が壁。sealedFront の部屋には外からの扉を付けない
function finishOpen(F, rng, floor, up, rooms, sealedFront, extraRange, needShortcut) {
  sealedFront = reshapeRooms(F, rng, rooms, up, sealedFront);
  const idx = (x, y) => y * W + x;
  const roomOf = (x, y) => F.cell(x, y).room;
  const isCorr = (x, y) => F.inside(x, y) && roomOf(x, y) < 0 && !F.cell(x, y).solid;
  // 4. 扉：まず各部屋を通路へ、次に全体がつながるまで、最後に輪を作る扉を少し
  //    領域：部屋は部屋ごと、通路は壁で区切られたまとまりごと
  const region = new Int32Array(W * H).fill(-1);
  let nReg = rooms.length;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (roomOf(x, y) >= 0) region[idx(x, y)] = roomOf(x, y);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!isCorr(x, y) || region[idx(x, y)] >= 0) continue;
    const id = nReg++;
    const q = [[x, y]]; region[idx(x, y)] = id;
    while (q.length) {
      const [cx, cy] = q.pop();
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d], ny = cy + DY[d];
        if (!isCorr(nx, ny) || F.wall(cx, cy, d) !== OPEN || region[idx(nx, ny)] >= 0) continue;
        region[idx(nx, ny)] = id; q.push([nx, ny]);
      }
    }
  }
  const parent = Array.from({ length: nReg }, (_, i) => i);
  const find = (i) => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const union = (a, b) => { parent[find(a)] = find(b); };
  // 既存の扉（集まりの中）でつながっている部屋をまとめる
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (const d of [1, 2]) {
    const nx = x + DX[d], ny = y + DY[d];
    if (!F.inside(nx, ny) || F.wall(x, y, d) === WALL) continue;
    const a = region[idx(x, y)], b = region[idx(nx, ny)];
    if (a >= 0 && b >= 0 && a !== b) union(a, b);
  }
  // 扉の候補：異なる領域の間の壁
  const cands = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (const d of [1, 2]) {
    const nx = x + DX[d], ny = y + DY[d];
    if (!F.inside(nx, ny) || F.wall(x, y, d) !== WALL) continue;
    const a = region[idx(x, y)], b = region[idx(nx, ny)];
    if (a < 0 || b < 0 || a === b) continue;
    // 集まりの奥の部屋には外からの扉を付けない
    const ra = roomOf(x, y), rb = roomOf(nx, ny);
    if ((ra >= 0 && sealedFront.has(ra)) || (rb >= 0 && sealedFront.has(rb))) continue;
    cands.push({ x, y, d, a, b, toCorr: (ra < 0) !== (rb < 0) });
  }
  rng.shuffle(cands);
  // (1) 通路に面した部屋は、通路側に扉を1つ
  const hasDoor = new Set();
  for (const c of cands) {
    if (!c.toCorr) continue;
    const room = roomOf(c.x, c.y) >= 0 ? roomOf(c.x, c.y) : roomOf(c.x + DX[c.d], c.y + DY[c.d]);
    if (hasDoor.has(room) || find(c.a) === find(c.b)) continue;
    hasDoor.add(room);
    F.setWall(c.x, c.y, c.d, DOOR); union(c.a, c.b);
  }
  // (2) 全体がつながるまで
  for (const c of cands) {
    if (F.wall(c.x, c.y, c.d) !== WALL || find(c.a) === find(c.b)) continue;
    F.setWall(c.x, c.y, c.d, DOOR); union(c.a, c.b);
  }
  // (3) 輪を作る扉
  let extra = rng.range(extraRange[0], extraRange[1]);
  for (const c of cands) {
    if (extra <= 0) break;
    if (F.wall(c.x, c.y, c.d) !== WALL) continue;
    F.setWall(c.x, c.y, c.d, DOOR); extra--;
  }

  // 5. 階段
  F.up = { x: up.x, y: up.y };
  F.cell(up.x, up.y).type = 'up';
  const dist = F.distances(up.x, up.y);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (F.isOpenCell(x, y) && dist[idx(x, y)] < 0) return null;
  const startRoom = roomOf(up.x, up.y);
  // 下り階段は、上り階段から遠い小さめの部屋に
  let downRoom = -1, bestD = -1;
  rooms.forEach((r, i) => {
    // 部屋の形は長方形とは限らない（回廊の階の折れ曲がった部屋）。area があればそれが区画の数
    if (i === startRoom || (r.area ?? r.w * r.h) > 12) return;
    // 上り階段から見た目にも離れていること
    if (Math.abs(r.x + r.w / 2 - up.x) + Math.abs(r.y + r.h / 2 - up.y) < 10) return;
    let dmin = 1e9;
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) if (roomOf(xx, yy) === i) dmin = Math.min(dmin, dist[idx(xx, yy)]);
    if (dmin > bestD) { bestD = dmin; downRoom = i; }
  });
  if (downRoom < 0) return null;
  const dr = rooms[downRoom];
  let target = null;
  for (let yy = dr.y; yy < dr.y + dr.h; yy++) for (let xx = dr.x; xx < dr.x + dr.w; xx++)
    if (roomOf(xx, yy) === downRoom && (!target || dist[idx(xx, yy)] > dist[idx(target.x, target.y)])) target = { x: xx, y: yy };
  if (!target) return null;
  if (floor < MAX_FLOOR) { F.down = target; F.cell(target.x, target.y).type = 'down'; }
  else { F.boss = target; F.cell(target.x, target.y).type = 'boss'; }

  // 6. 近道：下り階段の部屋の壁のうち、開けると上り階段からの道のりが最も縮む壁を封印扉に
  const closedD = dist[idx(target.x, target.y)];
  let best = null;
  for (let yy = dr.y; yy < dr.y + dr.h; yy++) for (let xx = dr.x; xx < dr.x + dr.w; xx++) for (let d = 0; d < 4; d++) {
    const nx = xx + DX[d], ny = yy + DY[d];
    if (roomOf(xx, yy) !== downRoom || !F.inside(nx, ny) || roomOf(nx, ny) === downRoom || F.wall(xx, yy, d) !== WALL || dist[idx(nx, ny)] < 0) continue;
    if (F.cell(nx, ny).type === 'elevator') continue;
    const via = dist[idx(nx, ny)] + 1 + Math.abs(xx - target.x) + Math.abs(yy - target.y);
    const gain = closedD - via;
    if (!best || gain > best.gain) best = { x: xx, y: yy, d, gain };
  }
  if (best && best.gain >= Math.max(6, closedD * 0.3)) {
    F.setWall(best.x, best.y, best.d, SEAL);
    F.shortcut = { x: best.x, y: best.y, d: best.d };
    // 近道を開けたときの道筋（地図に載せる区画）
    F.openShortcut();
    const prev = new Int32Array(W * H).fill(-1), seen = new Uint8Array(W * H);
    const q = [[up.x, up.y]]; seen[idx(up.x, up.y)] = 1;
    while (q.length) {
      const [x, y] = q.shift();
      for (let d = 0; d < 4; d++) {
        if (!F.passable(x, y, d)) continue;
        const nx = x + DX[d], ny = y + DY[d];
        if (seen[idx(nx, ny)]) continue;
        seen[idx(nx, ny)] = 1; prev[idx(nx, ny)] = idx(x, y); q.push([nx, ny]);
      }
    }
    const path = [];
    for (let k = idx(target.x, target.y); k >= 0; k = prev[k]) path.unshift({ x: k % W, y: (k / W) | 0 });
    F.shortcutPath = path;
    F.setWall(best.x, best.y, best.d, SEAL);
  } else if (needShortcut) return null;

  // 7. 転移装置：上り階段と下り階段の中間あたりの通路に、壁で囲った1×1の部屋を置く。
  //    もともと通れた側は扉、通れなかった側は壁のまま（新しい抜け道を作らない）
  if (floor < MAX_FLOOR) {
    const d2 = F.distances(up.x, up.y);
    const total = d2[idx(target.x, target.y)];
    const cands = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = F.cell(x, y);
      if (c.room >= 0 || c.type || c.solid || !F.isOpenCell(x, y)) continue;
      if (F.shortcut && (F.shortcutPath || []).some(p => p.x === x && p.y === y)) continue;
      const v = d2[idx(x, y)];
      if (v < 0) continue;
      cands.push({ x, y, score: Math.abs(v / Math.max(1, total) - 0.5) });
    }
    // 通路で結ぶ部屋の階：十字路（四方へ通じる通路の区画）のうち、中間に近いものに
    const isCross = (p) => [0, 1, 2, 3].every(d => F.inside(p.x + DX[d], p.y + DY[d]) && F.wall(p.x, p.y, d) !== WALL);
    // （近道の道筋にしか十字路がなければ作り直す）
    if (F.theme === 'E') { const cr = cands.filter(isCross); if (!cr.length) return null; cands.length = 0; cands.push(...cr); }
    cands.sort((a, b) => a.score - b.score);
    const pick = cands.length ? rng.pick(cands.slice(0, Math.max(1, Math.ceil(cands.length * 0.15)))) : null;
    if (!pick) return null;
    for (let d = 0; d < 4; d++) {
      if (!F.inside(pick.x + DX[d], pick.y + DY[d])) continue;
      if (F.wall(pick.x, pick.y, d) === OPEN) F.setWall(pick.x, pick.y, d, DOOR);
    }
    F.elevator = { x: pick.x, y: pick.y };
    F.cell(pick.x, pick.y).type = 'elevator';
  }

  F.rooms = rooms;
  makeGate(F, rng, floor, downRoom);
  addOneWayDoors(F, rng, floor, up);
  decorate(F, rng, floor, up, rooms, null, startRoom);
  return F;
}

// テレポートでしか進めない階：地下3〜9階の GATE_FLOOR_CHANCE。下り階段の部屋を閉じ、
// 入口は部屋の外のテレポートの罠（門）1つだけ、出口は部屋から外へ出る一方通行の扉1つ（近道の扉があればそれを使う）。
// 閉じたあとも、門を通れば全部の区画へ行けて、どこからでも上り階段へ戻れるときだけ採用する
const GATE_FLOOR_CHANCE = 0.075;   // テレポートの階（合計約15%）のおよそ半分
function makeGate(F, rng, floor, downRoom) {
  F.gate = null; F.gateFloor = false;
  if (floor < 3 || floor >= MAX_FLOOR || !rng.chance(GATE_FLOOR_CHANCE)) return;
  const inRoom = (x, y) => F.inside(x, y) && F.cell(x, y).room === downRoom;
  const area = F.openCells().filter(p => inRoom(p.x, p.y));
  if (area.length < 2) return;
  // 部屋の外へ通じる壁
  const exits = [];
  for (const p of area) for (let d = 0; d < 4; d++) {
    const nx = p.x + DX[d], ny = p.y + DY[d];
    if (!F.inside(nx, ny) || inRoom(nx, ny) || F.wall(p.x, p.y, d) === WALL) continue;
    exits.push({ x: p.x, y: p.y, d, w: F.wall(p.x, p.y, d) });
  }
  if (!exits.length) return;
  const saveH = F.h.slice(), saveV = F.v.slice(), saveSc = [F.shortcut, F.shortcutPath];
  // 出口：近道の扉（上り階段の近くへ出られる）があればそれ、なければどれか1つ
  const out = exits.find(e => e.w === SEAL) || rng.pick(exits);
  for (const e of exits) F.setWall(e.x, e.y, e.d, WALL);
  F.setOneWay(out.x, out.y, out.d);
  F.shortcut = null; F.shortcutPath = null;
  // 門：部屋の外の、何もない区画。上り階段・転移装置の近くは避ける
  const near = (x, y) => [[x, y], ...[0, 1, 2, 3].map(d => [x + DX[d], y + DY[d]])].some(([a, b]) => F.inside(a, b) && ['elevator', 'up', 'down'].includes(F.cell(a, b).type));
  const dests = area.filter(p => !F.cell(p.x, p.y).type);
  const spots = rng.shuffle(F.openCells().filter(p => !inRoom(p.x, p.y) && !F.cell(p.x, p.y).type && !near(p.x, p.y)
    && Math.abs(p.x - F.up.x) + Math.abs(p.y - F.up.y) >= 4));
  for (const p of spots.slice(0, 30)) {
    const dest = rng.pick(dests);
    F.gate = { x: p.x, y: p.y, dest: { x: dest.x, y: dest.y } };
    if (F.reachesAll(false) && F.reachesAll(true)) {
      const c = F.cell(p.x, p.y);
      c.type = 'teleport'; c.gate = true; c.dest = F.gate.dest;
      F.gateFloor = true; F.gateExit = { x: out.x, y: out.y, d: out.d };
      F.gateArea = area.map(q => q.y * W + q.x);
      return;
    }
  }
  // 条件を満たす門が置けなければ元に戻す
  F.gate = null; F.h.set(saveH); F.v.set(saveV); [F.shortcut, F.shortcutPath] = saveSc;
}

// 一方通行の扉：地下2階以降、ふだんは扉のうち0〜3か所を一方通行にする。
// 地下3〜9階は ONEWAY_FLOOR_CHANCE の確率で「一方通行の階」になり、10〜15か所を一方通行にする。扉が足りなければ、扉のない通り道にも置く
// （対象のテーマは ONEWAY_THEMES）。扉のない所は、両側を壁にはさまれた狭い通り道だけ。一方通行の扉どうしは間を空ける。
// どの区画にも上り階段から行けて、どの区画からも上り階段へ戻れる（行ったきりで戻れない場所を作らない）向きだけを選ぶ
const ONEWAY_FLOOR_CHANCE = 0.27;   // 対象のテーマの階だけで判定するので、地下3〜9階全体では約15%
// 一方通行の階にできるテーマ：扉や狭い通り道が多いもの。通路で結ぶ部屋（輪が少なく、一方通行にすると戻れなくなりやすい）、
// 洞窟・広い通路・部屋の連なり（狭い通り道が少なく、数か所しか置けない）は対象外
const ONEWAY_THEMES = ['A', 'B', 'G', 'H', 'I'];
const TELEPORT_FLOOR_CHANCE = 0.11, TELEPORT_NORMAL_MAX = 2;   // 門のある階とあわせて、テレポートの階は約15%
function addOneWayDoors(F, rng, floor, up) {
  if (floor < 2) return;
  const special = floor >= 3 && floor < MAX_FLOOR && ONEWAY_THEMES.includes(F.theme) && !F.gateFloor && rng.chance(ONEWAY_FLOOR_CHANCE);
  const want = special ? rng.range(10, 15) : rng.range(0, 3);
  F.oneWayFloor = special;
  const idx = (x, y) => y * W + x;
  const total = F.openCells().length;
  const reachAll = (reverse) => F.reachesAll(reverse);
  const near = (x, y) => [[x, y], ...[0, 1, 2, 3].map(d => [x + DX[d], y + DY[d]])].some(([a, b]) => F.inside(a, b) && ['elevator', 'up', 'down', 'boss'].includes(F.cell(a, b).type));
  // 近道の通り道には置かない（帰り道が近道でなくなるのを避ける）
  const onShortcut = new Set((F.shortcutPath || []).map(p => idx(p.x, p.y)));
  // (x,y) と向き d のとなりの区画が、どちらも進む向きの左右が開いていない（幅1の通り道）
  const narrow = (x, y, d) => {
    const nx = x + DX[d], ny = y + DY[d];
    return [(d + 1) % 4, (d + 3) % 4].every(s => F.wall(x, y, s) !== OPEN && F.wall(nx, ny, s) !== OPEN);
  };
  const cands = [], extra = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (const d of [1, 2]) {
    if (near(x, y) || near(x + DX[d], y + DY[d])) continue;
    if (onShortcut.has(idx(x, y)) && onShortcut.has(idx(x + DX[d], y + DY[d]))) continue;
    const w = F.wall(x, y, d);
    if (w === DOOR) cands.push([x, y, d]);
    // 一方通行の階では、扉のない「狭い通り道」にも置く：両側を壁にはさまれた幅1の所（細い通路の途中、部屋の入口）。
    // 広間・洞穴・広い通路のような開けた場所や、部屋の中には置かない
    else if (special && w === OPEN && F.inside(x + DX[d], y + DY[d]) && narrow(x, y, d)) {
      const r1 = F.cell(x, y).room, r2 = F.cell(x + DX[d], y + DY[d]).room;
      if (r1 < 0 || r2 < 0 || r1 !== r2) extra.push([x, y, d]);
    }
  }
  rng.shuffle(cands);
  // 扉を先に使い、足りなければ扉のない通り道から
  cands.push(...rng.shuffle(extra));
  // 一方通行の扉どうしは間を空ける（壁の中点どうしが3区画以上離れる）。並んで見えると不自然なので
  const placed = [];
  const tooClose = (x, y, d) => placed.some(([px, py, pd]) => Math.abs((px + DX[pd] / 2) - (x + DX[d] / 2)) + Math.abs((py + DY[pd] / 2) - (y + DY[d] / 2)) < 3);
  let made = 0;
  for (const [x, y, d] of cands) {
    if (made >= want) break;
    if (tooClose(x, y, d)) continue;
    const orig = F.wall(x, y, d);
    for (const dir of rng.shuffle([d, (d + 2) % 4])) {
      const [sx, sy] = dir === d ? [x, y] : [x + DX[d], y + DY[d]];
      F.setOneWay(sx, sy, dir);
      if (reachAll(false) && reachAll(true)) { made++; placed.push([x, y, d]); break; }
      F.setWall(x, y, d, orig);
    }
  }
}

// 玄室・罠・暗闇を置く（どの生成方式でも共通）。startRoom は上り階段のある部屋（なければ -1）
function decorate(F, rng, floor, up, rooms, order, startRoom) {
  // 5. 玄室（固定の敵と宝箱）：上り階段の部屋以外の、およそ半分の部屋。扉に面していない区画を選ぶ
  // 玄室は部屋の3分の1ほど、多くても5つ
  const lairCount = Math.min(5, Math.max(3, Math.round((rooms.length - 1) / 3)));
  const lairRooms = order
    ? new Set(order.slice(1, -1))   // 順路の迷宮：途中の部屋はすべて玄室（ボスの部屋は除く）
    : new Set([...rng.shuffle([...(F.oddRooms || [])].filter(i => i !== startRoom)), ...rng.shuffle(rooms.map((_, i) => i).filter(i => i !== startRoom && !(F.oddRooms || new Set()).has(i)))].slice(0, lairCount));
  const doorCount = (x, y) => [0, 1, 2, 3].filter(d => {
    const w = F.wall(x, y, d);
    return w === DOOR || w === SEAL || (w === OPEN && F.inside(x + DX[d], y + DY[d]) && F.cell(x + DX[d], y + DY[d]).room !== F.cell(x, y).room);
  }).length;
  F.lairs = [];
  rooms.forEach((r, i) => {
    if (!lairRooms.has(i)) return;
    let best = null, bestScore = 1e9;
    for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) {
      if (F.cell(xx, yy).room !== i) continue;
      if (F.cell(xx, yy).type || (F.gate && F.gate.dest.x === xx && F.gate.dest.y === yy)) continue;
      const sc = doorCount(xx, yy) * 10 + rng.next();
      if (sc < bestScore) { bestScore = sc; best = { x: xx, y: yy }; }
    }
    if (!best) return;
    const c = F.cell(best.x, best.y);
    c.type = 'lair'; c.lairId = i;
    F.lairs.push({ x: best.x, y: best.y, id: i });
  });

  // 6. 罠：通路の区画のうち、そこを通らなくても迷宮全体がつながっている（迂回できる）区画に。
  //    近道の通路には置かない。罠どうしで迂回路をふさがないよう、置くたびに確かめる
  const allOpen = F.openCells();
  const onShortcut = new Set((F.shortcut ? (F.shortcutPath || []) : (F.oneWayPath || [])).map(p => p.y * W + p.x));
  const blocked = new Set();
  // 罠のマスは「通り抜けない」として、上り階段から全部の区画（罠のマス自体も含む）に行けるか。
  // 罠のマスには、別の罠を通らずに入れなければならない（罠の奥の袋小路に罠を置かない）
  // 行きだけでなく帰り（どの区画からも罠を通らずに上り階段へ戻れる）も確かめる。一方通行の扉があると、行きだけでは足りない
  const connectedWithout = (bx, by) => {
    const stop = (x, y) => (x === bx && y === by) || blocked.has(y * W + x);
    return F.reachesAll(false, stop) && F.reachesAll(true, stop);
  };
  const corridor = allOpen.filter(p => F.cell(p.x, p.y).room < 0 && !F.cell(p.x, p.y).type
    && !onShortcut.has(p.y * W + p.x) && Math.abs(p.x - up.x) + Math.abs(p.y - up.y) >= 3);
  const nTraps = floor === 1 ? 0 : rng.range(3, 4 + Math.floor(floor / 2));
  // テレポートの罠：ふだんは多くても TELEPORT_NORMAL_MAX 個。地下3〜9階は TELEPORT_FLOOR_CHANCE の確率で「テレポートの階」になり、
  // ふつうの罠に加えて、テレポートの罠を合計10〜15個にする（一方通行の階とは重ねない）。
  // テレポートの階では、通路だけでなく部屋の中（玄室は除く）にも置く。どの罠も 6. と同じ条件（迂回できる・罠の奥に置かない）で確かめる
  F.teleportFloor = !!F.gateFloor || (floor >= 3 && floor < MAX_FLOOR && !F.oneWayFloor && rng.chance(TELEPORT_FLOOR_CHANCE));
  const inGateArea = new Set(F.gateArea || []);
  let nTele = 0;
  rng.shuffle(corridor);
  for (const p of corridor) {
    if (blocked.size >= nTraps) break;
    if (!connectedWithout(p.x, p.y)) continue;
    blocked.add(p.y * W + p.x);
    let kind = rng.pick(floor >= 3 ? ['pit', 'pit', 'teleport', 'alarm'] : floor === 2 ? ['pit', 'alarm'] : ['alarm']);
    if (kind === 'teleport' && (F.teleportFloor || nTele >= TELEPORT_NORMAL_MAX)) kind = 'pit';
    if (kind === 'teleport') nTele++;
    F.cell(p.x, p.y).type = kind;
  }
  if (F.teleportFloor) {
    const want = rng.range(10, 15);
    const spots = allOpen.filter(p => {
      const c = F.cell(p.x, p.y);
      return !c.type && !onShortcut.has(p.y * W + p.x) && !inGateArea.has(p.y * W + p.x) && Math.abs(p.x - up.x) + Math.abs(p.y - up.y) >= 3;
    });
    // 通路を先に（よく通るので踏みやすい）、足りなければ部屋の中
    rng.shuffle(spots);
    spots.sort((a, b) => (F.cell(a.x, a.y).room >= 0) - (F.cell(b.x, b.y).room >= 0));
    for (const p of spots) {
      if (nTele >= want) break;
      if (F.cell(p.x, p.y).type || !connectedWithout(p.x, p.y)) continue;
      blocked.add(p.y * W + p.x);
      F.cell(p.x, p.y).type = 'teleport';
      nTele++;
    }
  }

  // 7. 暗闇
  if (floor >= 2) {
    const zones = rng.range(1, 2);
    for (let z = 0; z < zones; z++) {
      const zx = rng.int(W - 3), zy = rng.int(H - 3), zw = rng.range(2, 4), zh = rng.range(2, 4);
      for (let y = zy; y < Math.min(H, zy + zh); y++) for (let x = zx; x < Math.min(W, zx + zw); x++) {
        const c = F.cell(x, y);
        if (c.type !== 'up' && c.type !== 'down' && c.type !== 'boss' && c.type !== 'elevator') c.dark = true;
      }
    }
  }

  // 8. テレポートの罠の飛び先：罠ごとに決まった場所（ランダムではない）。
  //    罠のない普通の区画で、罠から離れた場所。罠を通らなくても迷宮全体がつながっている（6.で確認済み）ので、
  //    飛ばされた先からも、どこへでも歩いて行ける
  //    テレポートでしか進めない階では、門のほかの罠で奥の部屋へ飛ばない
  const plain = allOpen.filter(p => { const c = F.cell(p.x, p.y); return !c.type && !onShortcut.has(p.y * W + p.x) && !inGateArea.has(p.y * W + p.x); });
  for (const p of allOpen) {
    const c = F.cell(p.x, p.y);
    if (c.type !== 'teleport' || c.gate) continue;
    const far = plain.filter(q => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) >= 8);
    const q = rng.pick(far.length ? far : plain);
    c.dest = { x: q.x, y: q.y };
  }
}

// 既知情報に基づく経路探索。visited された区画の壁だけを知っているものとする。
// goal(x,y) を満たす最寄り区画への経路（方向の配列）を返す。avoid(x,y) が真なら避ける（他に道がなければ通る）、'block' なら通らない
export function findPath(F, known, sx, sy, goal, avoid = null, startDir = -1) {
  // 歩数＋曲がる回数（90度で1、180度で2）が最小の経路。避けたいマスは大きな手間として扱い、
  // 他に道がないときだけ通る。未踏の区画の先は分からないので、そこからは広げない
  const N = W * H * 4;
  const cost = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const heap = [];
  const push = (c, st) => {
    heap.push([c, st]);
    let i = heap.length - 1;
    while (i > 0) { const pa = (i - 1) >> 1; if (heap[pa][0] <= heap[i][0]) break; [heap[pa], heap[i]] = [heap[i], heap[pa]]; i = pa; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  const start = sy * W + sx;
  const d0 = startDir >= 0 ? startDir : 0;
  for (let d = 0; d < 4; d++) {
    const st = start * 4 + d;
    const c = startDir >= 0 ? Math.min(Math.abs(d - d0), 4 - Math.abs(d - d0)) : 0;
    cost[st] = c; push(c, st);
  }
  while (heap.length) {
    const [c, st] = pop();
    if (c > cost[st]) continue;
    const idx = st >> 2, dir = st & 3;
    const x = idx % W, y = (idx / W) | 0;
    if (idx !== start && goal(x, y)) {
      const path = [];
      for (let cur = st; cur >= 0 && (cur >> 2) !== start; cur = prev[cur]) path.unshift(cur & 3);
      return path;
    }
    if (idx !== start && !known[idx]) continue;   // 未踏区画の先は分からない
    for (let d = 0; d < 4; d++) {
      if (!F.passable(x, y, d)) continue;
      const nx = x + DX[d], ny = y + DY[d], n = ny * W + nx;
      const turn = Math.min(Math.abs(d - dir), 4 - Math.abs(d - dir));
      let nc = c + 1 + turn;
      // avoid が 'block' を返すマスは通れない（踏むと飛ばされるテレポートの罠など）。行き先そのものなら入れる
      const av = avoid ? avoid(nx, ny) : false;
      if (av && !goal(nx, ny)) { if (av === 'block') continue; nc += 1000; }
      const ns = n * 4 + d;
      if (nc < cost[ns]) { cost[ns] = nc; prev[ns] = st; push(nc, ns); }
    }
  }
  return null;
}

// いびつな部屋：四角い部屋のいくつかの輪郭を、となりの部屋との合体・かじり取り・出っ張りでいびつな形にする。
// かじり取った跡や出っ張りは、ときどき独立した小部屋にする。
// 玄室はこの部屋から優先して選ぶ（decorate）。上り階段の部屋と、集まりの奥の部屋（sealedFront）とその合体相手は変えない。
// 扉のある区画は欠かない。部屋の中はつながったまま。戻り値は部屋の番号を詰め直したあとの sealedFront
function reshapeRooms(F, rng, rooms, up, sealedFront) {
  const idx = (x, y) => y * W + x;
  const cellsOf = (i) => { const r = rooms[i], out = []; for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (F.inside(x, y) && F.cell(x, y).room === i) out.push([x, y]); return out; };
  const refit = (i) => {
    const cs = cellsOf2(i);
    const xs = cs.map(c => c[0]), ys = cs.map(c => c[1]);
    Object.assign(rooms[i], { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1, area: cs.length });
  };
  // 合体のあとは外接の四角が変わるので、地図全体から探す
  const cellsOf2 = (i) => { const out = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (F.cell(x, y).room === i) out.push([x, y]); return out; };
  const startRoom = F.cell(up.x, up.y).room;
  const dead = new Set();
  // 部屋の中がつながっているか（壁を通らずに）
  const connected = (i, without = -1) => {
    const cs = cellsOf2(i).filter(([x, y]) => idx(x, y) !== without);
    if (!cs.length) return false;
    const seen = new Set([idx(...cs[0])]), st = [cs[0]];
    while (st.length) {
      const [x, y] = st.pop();
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!F.inside(nx, ny) || F.cell(nx, ny).room !== i || idx(nx, ny) === without || seen.has(idx(nx, ny)) || F.wall(x, y, d) === WALL) continue;
        seen.add(idx(nx, ny)); st.push([nx, ny]);
      }
    }
    return seen.size === cs.length;
  };
  // 部屋の外へ通じている（扉・通り道のある）区画
  const hasExit = (x, y, i) => [0, 1, 2, 3].some(d => { const nx = x + DX[d], ny = y + DY[d]; return F.inside(nx, ny) && F.cell(nx, ny).room !== i && F.wall(x, y, d) !== WALL; });
  // かじり取った跡・出っ張りを、独立した小部屋にする（扉は finishOpen が付ける）
  const nook = (blk) => {
    const xs = blk.map(c => c[0]), ys = blk.map(c => c[1]);
    const id = rooms.length;
    rooms.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1, area: blk.length, nook: true });
    for (const [bx, by] of blk) { F.cell(bx, by).solid = false; F.cell(bx, by).room = id; }
    for (const [bx, by] of blk) for (let e = 0; e < 4; e++) {
      const nx = bx + DX[e], ny = by + DY[e];
      if (F.inside(nx, ny)) F.setWall(bx, by, e, F.cell(nx, ny).room === id ? OPEN : WALL);
    }
  };
  const want = Math.min(6, Math.max(3, Math.round(rooms.length / 4)));
  const order = rng.shuffle(rooms.map((_, i) => i).filter(i => i !== startRoom && !sealedFront.has(i)));
  const odd = [];
  for (const i of order) {
    if (odd.length >= want) break;
    if (dead.has(i)) continue;
    let changed = false;
    // 1. 合体：となりの部屋と1つになる（L字・T字・凸字など）。小さい部屋ほど合体しやすい
    for (let m = 0; m < 2; m++) if (rng.chance(m ? 0.4 : ((rooms[i].area ?? rooms[i].w * rooms[i].h) <= 6 ? 0.9 : 0.6))) {
      const nb = new Set();
      for (const [x, y] of cellsOf2(i)) for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!F.inside(nx, ny)) continue;
        const j = F.cell(nx, ny).room;
        if (j >= 0 && j !== i && j !== startRoom && !dead.has(j) && !sealedFront.has(j) && !odd.includes(j)) nb.add(j);
      }
      const cand = [...nb].filter(j => (rooms[i].area ?? rooms[i].w * rooms[i].h) + (rooms[j].area ?? rooms[j].w * rooms[j].h) <= 24);
      if (cand.length) {
        const j = rng.pick(cand);
        for (const [x, y] of cellsOf2(j)) F.cell(x, y).room = i;
        for (const [x, y] of cellsOf2(i)) for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], ny = y + DY[d];
          if (F.inside(nx, ny) && F.cell(nx, ny).room === i && F.wall(x, y, d) !== OPEN) F.setWall(x, y, d, OPEN);
        }
        dead.add(j); refit(i); changed = true;
      }
    }
    // 2. 欠け：輪郭から四角くかじり取る（1×1〜2×2）。かじった区画は岩盤に
    let bites = rng.range(changed ? 1 : 2, 3);
    for (let t = 0; t < 40 && bites > 0; t++) {
      const cs = cellsOf2(i);
      if (cs.length <= 7) break;
      const edge = [];
      for (const [x, y] of cs) for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (!F.inside(nx, ny) || F.cell(nx, ny).room !== i) edge.push([x, y, d]);
      }
      const [x, y, d] = rng.pick(edge);
      const along = rng.chance(0.5) ? 1 : 2, deep = rng.chance(0.35) ? 2 : 1;
      const sd = rng.pick([(d + 1) % 4, (d + 3) % 4]), inD = (d + 2) % 4;
      const blk = [];
      for (let a2 = 0; a2 < along; a2++) for (let b2 = 0; b2 < deep; b2++) blk.push([x + DX[sd] * a2 + DX[inD] * b2, y + DY[sd] * a2 + DY[inD] * b2]);
      if (blk.length >= cs.length - 5) continue;
      if (!blk.every(([bx, by]) => F.inside(bx, by) && F.cell(bx, by).room === i && !F.cell(bx, by).type && !hasExit(bx, by, i))) continue;
      const save = blk.map(([bx, by]) => F.cell(bx, by).room);
      for (const [bx, by] of blk) F.cell(bx, by).room = -2;
      const ok = connected(i);
      blk.forEach(([bx, by], k) => { F.cell(bx, by).room = save[k]; });
      if (!ok) continue;
      // 残った部屋の外接の四角の中で、かじった跡が部屋の外とつながっていること（穴にしない）
      if (blk.length >= 2 && rng.chance(0.5)) nook(blk);   // 2区画以上なら、ときどき小部屋に
      else for (const [bx, by] of blk) { F.cell(bx, by).room = -1; F.cell(bx, by).solid = true; for (let e = 0; e < 4; e++) if (F.inside(bx + DX[e], by + DY[e])) F.setWall(bx, by, e, WALL); }
      bites--; changed = true;
    }
    // 3. 出っ張り：となりの岩盤へ1〜3区画はみ出す（部屋の輪郭に突起を作る）
    let bumps = rng.range(0, 2);
    for (let t = 0; t < 40 && bumps > 0; t++) {
      const cs = cellsOf2(i);
      const [x, y] = rng.pick(cs), d = rng.int(4);
      const len = rng.range(1, 3), sd = rng.pick([(d + 1) % 4, (d + 3) % 4]);
      const blk = [];
      for (let a2 = 0; a2 < len; a2++) blk.push([x + DX[d] + DX[sd] * a2, y + DY[d] + DY[sd] * a2]);
      // はみ出す先はすべて岩盤で、元の部屋の区画と接している
      if (!blk.every(([bx, by], k) => F.inside(bx, by) && F.cell(bx, by).solid && F.inside(bx - DX[d], by - DY[d]) && F.cell(bx - DX[d], by - DY[d]).room === i)) continue;
      // ときどき、出っ張りを部屋の一部にせず、奥行き1〜2の小部屋にする
      if (rng.chance(0.5)) {
        const two = blk.map(([bx, by]) => [bx + DX[d], by + DY[d]]);
        if (rng.chance(0.5) && two.every(([bx, by]) => F.inside(bx, by) && F.cell(bx, by).solid)) blk.push(...two);
        if (blk.length >= 2) { nook(blk); bumps--; changed = true; continue; }
      }
      for (const [bx, by] of blk) {
        F.cell(bx, by).solid = false; F.cell(bx, by).room = i;
      }
      for (const [bx, by] of blk) for (let e = 0; e < 4; e++) {
        const nx = bx + DX[e], ny = by + DY[e];
        if (!F.inside(nx, ny)) continue;
        F.setWall(bx, by, e, F.cell(nx, ny).room === i ? OPEN : WALL);
      }
      bumps--; changed = true;
    }
    refit(i);
    if (changed) odd.push(i);
  }
  // 合体で消えた部屋を詰める
  const remap = new Map();
  const kept = [];
  rooms.forEach((r, i) => { if (!dead.has(i)) { remap.set(i, kept.length); kept.push(r); } });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = F.cell(x, y); if (c.room >= 0) c.room = remap.get(c.room); }
  rooms.length = 0; rooms.push(...kept);
  F.oddRooms = new Set(odd.filter(i => !dead.has(i)).map(i => remap.get(i)));
  return new Set([...sealedFront].filter(i => remap.has(i)).map(i => remap.get(i)));
}
