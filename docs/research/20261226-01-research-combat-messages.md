種別：報告
宛先：dev
関連：20261223-09-research-classic-combat.md、aea2e6c
状態：完了（復元コード、掲載画面、プレイ記録の確認）

# 古典作品の攻撃・命中・撃破の表示

【事実】ユーザーが覚えていた「そして、何回当たり、いくつのダメージ。敵は死んだ！」に近い三段構成を、2005年のWindows版『戦闘の監獄』の掲載画面で確認した。命中数と合計ダメージは一つの文。撃破は同じ枠内の次の行。

## 確認結果

|作品・版|攻撃の宣言|結果と撃破|
|---|---|---|
|初代 Apple II 復元系 Pascal|攻撃者と攻撃の動詞を表示。対象名は次の画面行|その下に「AND HITS … TIMES FOR … DAMAGE!」。外れは「AND MISSES」。味方の撃破は攻撃者名に「KILLS ONE!」、敵に倒された味方は被害者名に「IS SLAIN!」。急所時は結果の下に「A CRITICAL HIT!」を一度表示し、その行を消して撃破を表示|
|初代 国内ファミコン版のプレイ記録|「ももは、レベル１プリーストにつきすすんだ。」|「そして、いっかいあたり　４ のダメージ。」。この事例の対象は逃げている。別の記録では呪文による死亡に「レベル１０メイジＤ　はしんだ．」。引用を伴う読み物のため、実機での空白・句読点・更新タイミングは未確認|
|GB 外伝II『古代皇帝の呪い』|画面の1〜2行目に「コルティナは　スフィンクスを／ねらいうった」|3〜4行目に「そして　3かい　ヒットして19の／ダメージをあたえた」。斜線は画面の改行。この画像に撃破行は出ていない|
|GB 外伝I『女王の受難』|呪文の例で詠唱を表示|呪文被害の直後、敵は「グールは　しんだ！」、味方は「カスタルは　しんだ！」と独立行に出る。通常打撃で倒した画面は今回未確認|
|Windows『戦闘の監獄』2005年版|「Altは ソードマンを 切った。」|空行の下に「そして、4回ヒットし、59の ダメージ。」、次行に「ソードマンは 死んだ！」。外れの別画面は攻撃宣言の下に「そして、外れた。」|

## 出典

- 初代Apple II復元系コードの DAM2ME と DAM2ENMY。カーソルを画面の13・14行目へ移して結果・撃破を描く。[COMBAT5.TEXT.pas](https://github.com/pmourey/Wizardry/blob/d3dc9b9a3c350ef72db5a9fa1b24697238e18433/pascal_source/Wiz1B/COMBAT5.TEXT.pas#L298-L417)
- 国内FC版のプレイ記録。通常打撃は [HOLiNO 第5回](https://holino2.sakura.ne.jp/wiz005.html)、呪文による撃破は [第150回](https://holino2.sakura.ne.jp/wiz150.html)
- GB版外伝II。元ページで忍者の3回ヒットを説明。[プレイ記録](https://metal.the-ninja.jp/wizardry/gaiden/gaiden2/play02.html)・[該当画面](https://metal.the-ninja.jp/wizardry/gaiden/gaiden2/02-05.jpg)
- GB版外伝I。呪文被害と死亡。[プレイ記録](https://metal.the-ninja.jp/wizardry/gaiden/gaiden1/play02.html)・[敵の死亡](https://metal.the-ninja.jp/wizardry/gaiden/gaiden1/02-01.jpg)・[味方の死亡](https://metal.the-ninja.jp/wizardry/gaiden/gaiden1/02-05.jpg)
- Windows版『戦闘の監獄』。GAME Watchの2005年掲載画面。[命中・撃破](https://game.watch.impress.co.jp/docs/20050324/wiz13.htm)・[外れ](https://game.watch.impress.co.jp/docs/20050324/wiz15.htm)

【事実】最新確認版 aea2e6c の本作は、通常命中を「攻撃」「命中回数・合計ダメージ」の順に出し、撃破時は「敵を倒した。」を追加する。外れと急所は宣言と結果を同じ行に出す。

【推測】「そして」は攻撃宣言を受ける接続詞。古典の読み味には、命中数と合計ダメージをまとめ、撃破だけを独立させる構成も効いている。静止画で確認したのは並びと改行で、各行が出る間隔は不明。国内FCの全場面、GB外伝III、SFC外伝IV、ディンギル、五つの試練の攻撃・撃破の原文は未確認。

【意見】本作の命中・撃破の構成はすでに近い。表現を検討するなら、攻撃の動詞、結果行のつなぎ、撃破行の主語を個別に選べる。調査報告として共有する。
