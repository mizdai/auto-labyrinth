// 画面：実際の Chrome で開いて、エラーなく始まり、進み、保存から再開できること
// 追加の部品は使わず、Chrome の開発用の接続（CDP）を直接使う。場所は環境変数 CHROME_PATH で指定できる
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game, SAVE_KEY, HURT_HP } from '../src/game.js';
import { DYING_HP } from '../src/ai.js';
import { exportSave, importSave } from '../src/savefile.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/opt/pw-browsers/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(p => p && existsSync(p));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function serve() {
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try {
      const body = await readFile(join(ROOT, path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return server;
}

async function launch(profile) {
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`Chrome が起動しない\n${out}`)), 30_000);
    proc.stderr.on('data', (d) => { out += d; const m = /DevTools listening on (ws:\S+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1]); } });
    proc.once('error', reject);
    proc.once('exit', () => reject(new Error(`Chrome が終了した\n${out}`)));
  });
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const waiting = new Map(), errors = [];
  let id = 0, sessionId;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const { resolve, reject } = waiting.get(m.id); waiting.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.description || a.value).join(' '));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url || '')) errors.push(`${m.params.entry.text} ${m.params.entry.url || ''}`);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression, what) => {
    for (const end = Date.now() + 20_000; Date.now() < end; await sleep(100)) if (await evaluate(expression).catch(() => false)) return;
    assert.fail(`${what}（20秒待った）\nエラー：${errors.join('\n') || 'なし'}\nログ：${await evaluate("document.querySelector('#log')?.textContent.slice(-300)").catch(() => '')}`);
  };
  // 強制終了だと、残った子プロセスが一時フォルダに書き続けることがあるので、Chrome 自身に終わらせる
  const close = async () => {
    const gone = new Promise(r => proc.once('exit', r));
    ws.send(JSON.stringify({ id: ++id, method: 'Browser.close' }));
    waiting.set(id, { resolve() {}, reject() {} });
    const timer = setTimeout(() => proc.kill('SIGKILL'), 10_000);
    await gone; clearTimeout(timer);
  };
  return { send, evaluate, until, errors, close };
}

test('画面が動く', { skip: !chrome && !process.env.CI && 'Chrome が見つからない（CHROME_PATH で指定できる）' }, async (t) => {
  assert.ok(chrome, 'Chrome が見つからない');
  const profile = mkdtempSync(join(tmpdir(), 'labyrinth-'));
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await launch(profile);
  t.after(async () => {
    await page.close(); server.close();
    // 一時フォルダが消しきれなくても、ゲームの良し悪しとは関係ないので失敗にしない
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { t.diagnostic(`一時フォルダが残った：${e.message}`); }
  });
  const logText = "document.querySelector('#log').textContent";

  await t.test('新しい冒険が始まり、自動で迷宮へ進む', async () => {
    await page.send('Page.navigate', { url: `${base}/index.html` });
    await page.until("document.querySelectorAll('#party tbody tr[data-i]').length === 6", '仲間が6人表示されない');
    await page.evaluate("document.querySelector('#btnX2').click()");   // 初めは×4なので、×8になる（×4を押すと×1に落ち、20秒の待ちに間に合わないことがある）
    await page.until(`${logText}.includes('迷宮に入った')`, '迷宮に入らない');
    assert.deepEqual(page.errors, []);
  });

  await t.test('記録・設定・仲間の詳細を開いて閉じられる', async () => {
    for (const [open, close] of [['#btnInfo', '#iClose'], ['#btnSettings', '#sClose'], ['#party tbody tr', '#cClose']]) {
      await page.evaluate(`document.querySelector('${open}').click()`);
      await page.evaluate(`document.querySelector('${close}').click()`);
      assert.ok(await page.evaluate("document.querySelector('#modal').classList.contains('hidden')"), `${open} の窓が閉じない`);
    }
    assert.deepEqual(page.errors, []);
  });

  await t.test('ステータス画面は、左に能力値、右に強さと状態が6行ずつ並ぶ', async () => {
    const d = JSON.parse(readFileSync(new URL('./fixtures/save-20261226.json', import.meta.url), 'utf8'));
    Object.assign(d.party[0], { name: '試し', align: 'G', goal: 'ninja', poison: true, kills: 1234, died: 3, stats: { str: 9, iq: 9, pie: 9, vit: 9, agi: 9, luk: 9 } });
    await page.send('Page.navigate', { url: `${base}/data/names.json` });
    await page.until("location.pathname === '/data/names.json'", 'ページが開かない');
    await page.evaluate(`localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(JSON.stringify(d))})`);
    await page.send('Page.navigate', { url: `${base}/index.html` });
    await page.until(`${logText}.includes('（前回の続きから再開）')`, '保存から再開しない');
    await page.evaluate("[...document.querySelectorAll('#party tbody tr')].find(r => r.textContent.startsWith('試し')).click()");
    const col = (n) => page.evaluate(`[...document.querySelectorAll('table.vitals tr')].map(r => r.cells[${n}].textContent)`);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.goalRow, table.vitals')].map(e => e.className === 'goalRow' ? e.firstElementChild.textContent : '能力値')"), ['参加', '転職', '能力値']);
    assert.deepEqual(await col(0), ['力', '知恵', '信仰', '生命力', '素早さ', '運']);
    assert.deepEqual(await col(3), ['Lv', '経験値', '次まで', 'HP', 'AC', '状態']);
    assert.match((await col(4))[5], /^(毒|健康)$/);   // 開くまでに治っていることがある
    assert.deepEqual(await col(2), Array(6).fill('(あと8)'));
    assert.equal(await page.evaluate("document.querySelector('#cGoal + .goalNote').textContent"), '悪の性格が必要');
    assert.match(await page.evaluate("document.querySelector('.sheetScroll').textContent"), /経歴倒した数 1,234　死亡した回数 3/);
    await page.evaluate("document.querySelector('#cClose').click()");
    assert.deepEqual(page.errors, []);
  });

  await t.test('パーティ欄のHPは、手当ての基準と同じ半分未満で黄色、瀕死の基準と同じ25%未満で赤になる', async () => {
    const d = JSON.parse(readFileSync(new URL('./fixtures/save-20261226.json', import.meta.url), 'utf8'));
    // 手当てで数字が動かないように、回復の呪文と持ち物をなくしておく
    d.party.forEach((c, i) => Object.assign(c, { maxhp: 200, hp: [120, 100, 99, 50, 49, 200][i], mp: { mage: Array(7).fill(0), priest: Array(7).fill(0) } }));
    d.bag = [];
    await page.send('Page.navigate', { url: `${base}/data/names.json` });
    await page.until("location.pathname === '/data/names.json'", 'ページが開かない');
    await page.evaluate(`localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(JSON.stringify(d))})`);
    await page.send('Page.navigate', { url: `${base}/index.html` });
    await page.until(`${logText}.includes('（前回の続きから再開）')`, '保存から再開しない');
    const cells = await page.evaluate("[...document.querySelectorAll('#party tbody tr[data-i] td.hp')].map(e => [e.textContent, e.className])");
    // 読むまでに戦闘で傷つくことがあるので、そのとき出ている数字と色の組で確かめる
    for (const [text, cls] of cells) {
      const [hp, max] = text.split('/').map(Number);
      assert.equal(cls, `hp ${hp / max < DYING_HP ? 'low' : hp / max < HURT_HP ? 'mid' : 'ok'}`, text);
    }
    assert.ok(cells.some(([, cls]) => cls === 'hp mid'));
    assert.deepEqual(page.errors, []);
  });

  await t.test('参加を選べ、待機が10人いれば待機は選べない', async () => {
    const d = JSON.parse(readFileSync(new URL('./fixtures/save-20261226.json', import.meta.url), 'utf8'));
    d.reserve = Array.from({ length: 9 }, (_, i) => ({ ...d.party[0], id: 9000 + i, name: `控え${i}`, join: 'rest' }));
    await page.send('Page.navigate', { url: `${base}/data/names.json` });
    await page.until("location.pathname === '/data/names.json'", 'ページが開かない');
    await page.evaluate(`localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(JSON.stringify(d))})`);
    await page.send('Page.navigate', { url: `${base}/index.html` });
    await page.until(`${logText}.includes('（前回の続きから再開）')`, '保存から再開しない');
    await page.evaluate("document.querySelector('#party tbody tr').click()");
    const rest = "document.querySelector('#cJoin option[value=rest]')";
    assert.equal(await page.evaluate(`${rest}.disabled`), false);
    await page.evaluate("(() => { const s = document.querySelector('#cJoin'); s.value = 'rest'; s.onchange({ target: s }); })()");
    assert.equal(await page.evaluate("document.querySelector('#cJoin').value"), 'rest');
    await page.evaluate("document.querySelector('#cNext').click()");
    assert.equal(await page.evaluate(`${rest}.disabled`), true);
    assert.equal(await page.evaluate(`${rest}.textContent`), '酒場で待機（10人まで）');
    await page.evaluate("document.querySelector('#cClose').click()");
    assert.deepEqual(page.errors, []);
  });

  await t.test('保存した冒険から再開する', async () => {
    const d = JSON.parse(readFileSync(new URL('./fixtures/save-20261226.json', import.meta.url), 'utf8'));
    d.lost = [1, 2].map(fell => ({ ...d.party[0], id: 9000 + fell, name: `故人${fell}`, status: 'lost', hp: 0, fell }));
    const save = JSON.stringify(d);
    // ゲームの画面で書くと、離れるときの自動保存で上書きされるので、同じ場所の別のファイルを開いて書く
    await page.send('Page.navigate', { url: `${base}/data/names.json` });
    await page.until("location.pathname === '/data/names.json'", 'ページが開かない');
    await page.evaluate(`localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(save)})`);
    await page.send('Page.navigate', { url: `${base}/index.html` });
    await page.until(`${logText}.includes('（前回の続きから再開）')`, '保存から再開しない');
    const names = await page.evaluate("[...document.querySelectorAll('#party tbody tr[data-i] td:first-child')].map(e => e.textContent.replace('✦', ''))");
    assert.deepEqual(names.sort(), d.party.map(c => c.name).sort());
    // 失われた冒険者の欄：新しい順に並び、行を押すと詳細が開き、閉じると記録に戻る
    await page.evaluate("document.querySelector('#btnInfo').click()");
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('table.lost tr[data-r]')].map(tr => [tr.cells[0], tr.cells[3]].map(e => e.textContent.replace('✦', '')).join())"), ['故人2,地下2階', '故人1,地下1階']);
    await page.evaluate("document.querySelector('table.lost tr[data-r]').click()");
    assert.match(await page.evaluate("document.querySelector('#modalBody h2').textContent"), /故人2/);
    await page.evaluate("document.querySelector('#cClose').click()");
    assert.equal(await page.evaluate("document.querySelectorAll('table.lost tr[data-r]').length"), 2);
    await page.evaluate("document.querySelector('#iClose').click()");
    assert.deepEqual(page.errors, []);
  });

  await t.test('セーブをコピーし、貼り付けて切り替え、元に戻せる', async () => {
    const seed = (key = SAVE_KEY) => page.evaluate(`JSON.parse(localStorage.getItem('${key}') || '{}').seed`);
    const click = (s) => page.evaluate(`document.querySelector('${s}').click()`);
    const open = async () => { await click('#btnSettings'); await click('#sSave'); await page.until("document.querySelector('#vMsg')", 'セーブの画面が開かない'); };
    const paste = async (text) => { await page.evaluate(`document.querySelector('#vText').value = ${JSON.stringify(text)}`); await click('#vPaste'); };
    const see = (sel) => page.until(`document.querySelector('${sel}')`, `${sel} が出ない`);
    const swap = async () => {
      await page.evaluate('window.before = true'); await click('#vYes');
      await page.until(`!window.before && ${logText}.includes('（前回の続きから再開）')`, '切り替えて再開しない');
    };
    const now = await seed();
    await open();
    await page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: { write: async ([i]) => { window.copied = await (await i.getType('text/plain')).text(); } }, configurable: true })");
    await click('#vCopy');
    await page.until('window.copied', 'コピーされない');
    assert.equal((await importSave(await page.evaluate('window.copied'))).data.seed, now);

    const text = await exportSave(Game.newGame({}, 12345).serialize());
    await paste(text.slice(0, -100));
    await page.until("/壊れています/.test(document.querySelector('#vMsg').textContent)", '断った理由が出ない');
    assert.match(await page.evaluate("document.querySelector('#vMsg').textContent"), /壊れています.*今の冒険はそのままです/);
    await paste(text); await see('#vYes');
    assert.equal(await seed(), now, '確かめる前に切り替わった');
    await swap();
    assert.deepEqual([await seed(), await seed(`${SAVE_KEY}.backup`)], [12345, now]);
    await open(); await click('#vUndo'); await see('#vYes'); await swap();
    assert.deepEqual([await seed(), await seed(`${SAVE_KEY}.backup`)], [now, 12345]);
    assert.deepEqual(page.errors, []);
  });

  await t.test('名前メンテ画面が開く', async () => {
    await page.send('Page.navigate', { url: `${base}/admin.html` });
    await page.until("document.querySelectorAll('input').length > 50", '名前の一覧が出ない');
    assert.deepEqual(page.errors, []);
  });
});
