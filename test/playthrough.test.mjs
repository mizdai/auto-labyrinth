// 通しプレイ：AIに任せて、始まりから迷宮制覇まで進むこと
// 途中の例外、おかしな状態（HPや所持金など）、進まなくなる状態を見つける。難しさの良し悪しは見ない
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';

// 制覇までは、ふつう4万〜7万手。大きく超えたら、どこかで進まなくなっている
const MAX_TICKS = 200_000;

const play = (workerData) => new Promise((resolve, reject) => {
  const w = new Worker(new URL('./lib/play-worker.mjs', import.meta.url), { workerData });
  w.once('message', resolve);
  w.once('error', reject);
  w.once('exit', (code) => reject(new Error(`途中で終わった（終了コード ${code}）`)));
});

test('通しプレイで迷宮を制覇できる', { concurrency: true }, async (t) => {
  await Promise.all([
    { seed: 1 }, { seed: 2 }, { seed: 4 },
    { seed: 5, reloadEvery: 500 },   // 何度も保存と再開をくり返しながら
  ].map(({ seed, reloadEvery = 0 }) => t.test(`シード${seed}${reloadEvery ? '（保存と再開をくり返す）' : ''}`, async (t) => {
    const r = await play({ seed, reloadEvery, maxTicks: MAX_TICKS });
    t.diagnostic(JSON.stringify(r));
    assert.ok(r.cleared, `${MAX_TICKS}手で制覇できなかった：${JSON.stringify(r)}`);
    assert.ok(r.story.length >= 2 && !r.unmarked.length, `重要なメッセージの印がない行：${JSON.stringify(r)}`);   // 主の前口上2行は必ず出る（首の呪いの行は、直前で読み込み直すと出ない）
    if (reloadEvery) assert.ok(r.reloads > 10, '保存と再開が行われていない');
  })));
});
