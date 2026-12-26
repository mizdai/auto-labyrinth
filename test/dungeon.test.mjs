// 迷宮と名前のデータ。迷宮の点検は tools/ の再発防止の確認をそのまま使う（問題があれば終了コード1で終わる）
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ITEMS } from '../src/items.js';
import { SPELL_BY_ID } from '../src/data.js';

const run = promisify(execFile);
const tool = (name, ...args) => async (t) => {
  const { stdout } = await run(process.execPath, [fileURLToPath(new URL(`../tools/${name}`, import.meta.url)), ...args])
    .catch((e) => { throw new Error(`tools/${name} が失敗した\n${e.stdout}${e.stderr}`); });
  t.diagnostic(stdout.trim().split('\n').at(-1));
};

test('迷宮の点検', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('どの階も、罠を通らずに全部の区画へ行けて戻れる', tool('trapcheck.mjs', '1', '30')),
    t.test('知らない場所へ飛ばされても帰れる', tool('teleportcheck.mjs')),
    t.test('玄室の中から始めても、往復せずに戦う', tool('lairtrap.mjs')),
  ]);
});

// 名前メンテ画面（admin.html）は、このファイルを main に直接書き込む
test('data/names.json は読み込める形で、実在する品と呪文だけを指している', () => {
  const names = JSON.parse(readFileSync(new URL('../data/names.json', import.meta.url), 'utf8'));
  for (const [id, v] of Object.entries(names.items || {})) {
    assert.ok(ITEMS[id], `存在しない品 ${id}`);
    assert.equal(typeof v, 'object', `品 ${id} の形がおかしい`);
  }
  for (const [id, v] of Object.entries(names.spells || {})) {
    assert.ok(SPELL_BY_ID[id], `存在しない呪文 ${id}`);
    assert.equal(typeof v, 'string', `呪文 ${id} の形がおかしい`);
  }
});
