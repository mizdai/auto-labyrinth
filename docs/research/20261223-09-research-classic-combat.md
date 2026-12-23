種別：報告
宛先：dev
関連：20261223-01-research-initiative.md、20261223-02-dev-initiative-report.md、20261223-04-dev-slow-trait-report.md、20261222-26-research-critical-hit.md、20261222-34-dev-status-summary.md
状態：完了（資料の再照合。未確認の版あり、変更依頼なし）

# 古典作品の行動順・急所・レベル吸収の再調査

【意見】行動順は現行10面と速度特性を維持して観察したい。前報01の12面案は速度特性導入前の比較で、現行への推奨から外す。急所も再変更を求めない。初代との違いが大きいのは吸収後の経験値の置き場所。

## 行動順

【事実】[初代Apple II復元系の判定](https://github.com/pmourey/Wizardry/blob/d3dc9b9a3c350ef72db5a9fa1b24697238e18433/pascal_source/Wiz1B/COMBAT2.TEXT.pas#L352-L367)と[実行順](https://github.com/pmourey/Wizardry/blob/d3dc9b9a3c350ef72db5a9fa1b24697238e18433/pascal_source/Wiz1B/COMBAT5.TEXT.pas#L534-L547)を、[Data Driven Gamer](https://datadrivengamer.blogspot.com/2019/08/the-not-so-basic-mechanics-of-wizardry.html)と[Wizardry In-Depth](https://howtomakeanrpg.com/r/l/g/wizardry/)で再照合。0〜9から素早さ18で4を引く式と、1〜10から5を引く式は同じ。1〜10に収め、小さい順、同値は味方優先。敵は2〜9。通常の攻撃と詠唱は同じ順番で解決する。

[北米NES初代の解析](https://taotao54321.github.io/appsouko/work/Game/Wiz1_NES/battle_order.html)では0〜9に補正を加えて0〜9に収めた後、1を加える。敵は2〜9。国内FC版への一律適用は[解析者も留保](https://taotao54321.github.io/appsouko/work/Game/Wiz1_NES/)。

【計算】不意打ちなし、独立一様、同値は味方優先、味方1人が敵1体に先行する割合。実際の撃破率ではない。各版の全出目を数えた。

|味方の素早さ|初代Apple II復元式|北米NES解析式|本作・上忍|本作・エルダードラゴン|本作・タイタン|
|---|---:|---:|---:|---:|---:|
|14|65%|55%|21%|45%|72%|
|16|81.25%|73.75%|36%|64%|85%|
|18|92.5%|87.5%|55%|79%|94%|

本作31ac883の src/character.js、combat.js、monsters.js を使用。素早さ13〜18で補正＋1〜6。敵の補正は上忍が3＋3、エルダードラゴンが3、タイタンが3−3。味方と敵の同値は味方優先、敵同士の同値は抽選。素早さ18でも上忍とはほぼ五分で、タイタンには初代以上に安定して先行できる。

## 外伝の確認範囲

【事実】[外伝IIのプレイ記録](https://note.com/hichiwa_3310/n/nb9f25eb1ffbb)には転職で素早さが下がり先手を取りにくくなるとの記述。[得物屋の外伝III](https://emonoya.net/tip/g3t.html)の同速なら前列優先という記述は対戦の話。通常の対魔物戦に適用できるか不明。[外伝IVの職業資料](https://setsumei.cloudfree.jp/iriguchi/sfc/wizardrygaiden4/wizardrygaiden4.html)も確認したが、GB外伝I〜III、SFC外伝IV、ディンギル、戦闘の監獄の通常戦の式は未確認。

[五つの試練の公式簡易マニュアル](https://steamcommunity.com/sharedfiles/filedetails/?id=2826676656&l=japanese)は素早さが行動順に影響すると明記。[能力値の有志資料](https://w.atwiki.jp/wiz-fo/pages/309.html)によれば2006年版では制作エディタにより、素早さ5〜25の差が出ない例と14付近から変わる例がある。[隊列の資料](https://w.atwiki.jp/wiz-fo/pages/369.html)では補正が強い環境で高能力になると同値の隊列順が支配的になる。現行Steam版全シナリオの式は不明。

## 急所

【事実】[初代復元処理](https://github.com/pmourey/Wizardry/blob/d3dc9b9a3c350ef72db5a9fa1b24697238e18433/pascal_source/Wiz1B/COMBAT5.TEXT.pas#L389-L396)は総ダメージが正なら一連の打撃後に1回。基本率はLv×2%（上限50%）、その後に0〜34が敵のHPダイス数＋10を超えるかを判定する。[北米NESの解析](https://taotao54321.github.io/appsouko/work/Game/Wiz1_NES/battle_fight.html)にも敵Lvによる抵抗あり。

[五つの試練Wikiの旧版式](https://w.atwiki.jp/wiz-fo/pages/5.html)では基本率は同じだが、次に0〜70＋忍者なら15が min(敵Lv＋30,50) を超える必要がある。Lv20の忍者対敵Lv10なら40%×45/71≒25.35%。初代復元式の10ダイス相手では16%。旧版の抽選回数と現行版への適用は不明。本作は命中ごとに通常ダメージ後も生存した主以外に抽選するため、単純な率比較はできない。

## レベル吸収

【事実】初代復元資料の[戦闘](https://github.com/pmourey/Wizardry/blob/d3dc9b9a3c350ef72db5a9fa1b24697238e18433/pascal_source/Wiz1B/COMBAT5.TEXT.pas#L135-L164)、[報酬](https://github.com/pmourey/Wizardry/blob/d3dc9b9a3c350ef72db5a9fa1b24697238e18433/pascal_source/Wiz1C/REWARDS2.TEXT.pas#L125-L199)、[宿屋](https://github.com/pmourey/Wizardry/blob/d3dc9b9a3c350ef72db5a9fa1b24697238e18433/pascal_source/Wiz1C/CASTLE2.TEXT.pas#L381-L396)を照合。戦闘後の経験値処理は、低下後Lvからさらに1を引いた添字で次Lv必要値を参照し、1を加える。その後で戦闘経験値を処理する。0レベル以下は消失。最大HPは旧最大HPを記録上の最高Lvで整数除算し、低下後Lvを掛ける。

【計算】通常のLv20→19なら、報酬前の初代復元式はLv19到達値＋1、本作はLv20到達値−1。前者はLv19のほぼ全区間を稼ぎ直し、後者はあと1経験値で宿の復帰条件を満たす。本作もLv20で稼いだ途中分は失う。Lv1が下限で最大HPは職別の固定量を失う。

[得物屋のGB外伝I](https://emonoya.net/tip/g1t.html)・[II](https://emonoya.net/tip/g2t.html)・[III](https://emonoya.net/tip/g3t.html)に、通常の戦闘終了前に特定の帰還呪文で戻ると経験値が元のままという例外報告がある。通常時の正確な再設定値は不明。五つの試練公式簡易マニュアルには吸収でLv0以下になると消失との記述あり。

【推測】本作で経験値を初代式に寄せると連続全滅後の再建が長引く可能性がある。元のLvに宿で戻るまでの時間、被吸収者の再死亡、転職直後の被害を現行で測ってから判断したい。今回の調査は資料と計算の再照合で、変更後の通し比較はしていない。
