"""拡大画像のシートを切り出し、サイズ区分ごとの高さに揃えて 96×96 に置く。

使い方:
  python3 tools/slice_monsters_fit.py <シート> <出力フォルダ> <指示書.md> [--fly=id1,id2,...]

指示書の一覧（ID と サイズ S/M/L/XL）を読み、絵の高さが区分の上限を超えるものは縮める。
上限（96px中）: S 40 / M 70 / L・XL は縮めない。足元はマスの下端に揃える。
"""
import re
import sys
from PIL import Image
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from slice_monsters import find_lines, process_scaled, lift, FLY_TOP

CANVAS = 96
LIMIT = {'S': 40, 'M': 70}


def read_list(md):
    rows = []
    for line in open(md, encoding='utf-8'):
        m = re.match(r'\|\s*\d+\s*\|\s*([a-z]+)\s*\|.*\|\s*(S|M|L|XL)\b', line)
        if m:
            rows.append((m.group(1), m.group(2)))
    return rows


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    fly = set()
    for a in sys.argv[1:]:
        if a.startswith('--fly='):
            fly |= set(a[len('--fly='):].split(','))
    src, outdir, md = args
    rows = read_list(md)
    assert len(rows) == 45, len(rows)
    im = Image.open(src).convert('RGB')
    a = np.asarray(im).astype(int)
    dark = a.sum(axis=2) < 150
    cols = find_lines(dark.mean(axis=0) > 0.6, 9)
    lines = find_lines(dark.mean(axis=1) > 0.6, 5)
    for k, (mid, size) in enumerate(rows):
        r, c = divmod(k, 9)
        cell = im.crop((cols[c][1] + 3, lines[r][1] + 3, cols[c + 1][0] - 2, lines[r + 1][0] - 2))
        full = process_scaled(cell, CANVAS)
        bb = full.getbbox()
        h = bb[3] - bb[1]
        out = CANVAS
        if size in LIMIT and h > LIMIT[size]:
            out = max(8, round(CANVAS * LIMIT[size] / h))
        img = full if out == CANVAS else process_scaled(cell, out)
        canvas = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
        canvas.paste(img, ((CANVAS - out) // 2, CANVAS - out))
        if mid in fly:
            canvas = lift(canvas, FLY_TOP)
        canvas.save(f'{outdir}/{mid}.png', optimize=True)
        print(f'{mid:12s} {size:2s} 高さ {h} → {canvas.getbbox()[3] - canvas.getbbox()[1]}')


if __name__ == '__main__':
    main()
