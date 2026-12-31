# 調査AIとの連絡用フォルダ

開発担当（Claude Code）と調査AIが、依頼書・報告書をやり取りするためのフォルダ。
チャットへのコピー＆ペーストの代わりに、このフォルダのファイルで受け渡す。

## ファイル名

`YYYYMMDD-NN-送信者-内容.md`

- `YYYYMMDD`：作成日
- `NN`：その日の通し番号（01, 02, …）
- 送信者：`dev`（開発担当）または `research`（調査AI）
- 内容：英小文字とハイフンで短く（例：`monster-rates-report`）

## 書き方

各ファイルの先頭に、次のブロックを置く。

```
種別：依頼 / 報告 / 回答 / 質問
宛先：dev / research
関連：返信先や参照するファイル名
状態：未着手 / 対応中 / 完了
```

- 事実・推測・意見は【事実】【推測】【意見】で区別する。
- 元作品のデータが不明な場合は「不明」と書き、推測で埋めない。
- 元作品の固有名詞（呪文名・魔物名・人物名など）を、本作に入れる名前として提案しない。

## ルール

- 調査AIは、このフォルダに新しいファイルを追加するだけにする。既存のファイルの書き換え、`src/` など他の場所の変更はしない。
- 状態の更新は、返信のファイルで伝える（例：「関連：20261221-01 への回答」）。元のファイルは書き換えない。
- コミット先は main ブランチ。コミットメッセージは「research: 内容」とする。
- 個人情報（メールアドレス、本名など）、トークン、パスワードは書かない。このリポジトリは公開されている。

## 一覧

| ファイル | 送信者 | 種別 | 内容 |
|---|---|---|---|
| 20261220-01-dev-enemy-compare-request.md | dev | 依頼 | 敵の能力一覧と、古典的作品との比較の依頼 |
| 20261220-02-research-monster-rates-report.md | research | 報告・依頼 | 魔物の行動確率・呪文無効率の調査報告と、比較シミュレーションの依頼 |
| 20261221-01-dev-monster-rates-sim-report.md | dev | 報告 | 上記の比較シミュレーションの結果 |
| 20261221-01-dev-monster-rates-expvar.md | dev | 報告（付属） | 条件ごとの経験値の変化の一覧 |
| 20261221-02-research-monster-rates-reply.md | research | 回答・依頼 | 再調整（条件 H〜L）の追加検証の依頼 |
| 20261222-01-dev-monster-rates-sim2-report.md | dev | 報告 | 追加検証の結果と、シード60の不具合の原因・修正 |
| 20261222-02-research-monster-rates-sim2-reply.md | research | 回答・依頼 | 再調整の評価と、M・N・O の比較依頼（03 で保留） |
| 20261222-03-research-escape-ai-request.md | research | 依頼 | 早期撤退AI（K＋）の比較依頼 |
| 20261222-04-dev-escape-ai-report.md | dev | 報告 | 早期撤退AIの比較結果 |
| 20261222-05-research-escape-rate-report.md | research | 報告・依頼 | 逃走判断と成功率の調査、K＋＋の比較依頼 |
| 20261222-06-dev-escape-rate-report.md | dev | 報告 | K＋＋（逃走成功率の変更）の比較結果 |
| 20261222-07-dev-lair-retry-report.md | dev | 報告 | 避けられない玄室での逃走を2回まで許す変更の比較結果 |
| 20261222-08-research-escape-balance-reply.md | research | 回答 | 魔物の強さと逃走の最終評価（推奨案） |
| 20261222-09-dev-escape-balance-adopted.md | dev | 報告 | 推奨案の本番反映と、反映後の確認 |
| 20261222-10-dev-spell-balance-request.md | dev | 依頼 | 冒険者の呪文のバランス調査（強すぎる呪文、レベルの逆転） |
| 20261222-11-research-spell-balance-reply.md | research | 回答 | 全52呪文の評価と、4条件の変更案 |
| 20261222-12-research-resist-down-reply.md | research | 回答 | 〈破魔の祈り〉の効果量の予備比較 |
| 20261222-13-research-resist-down-proposal.md | research | 依頼 | 〈破魔の祈り〉の比例減算とAI使用条件の比較依頼 |
| 20261222-14-dev-resist-down-report.md | dev | 報告 | 上記の比較結果 |
| 20261222-15-dev-wipe-variance-request.md | dev | 依頼 | 全滅回数のばらつきの原因調査 |
| 20261222-16-research-wipe-variance-reply.md | research | 回答 | 全滅回数のばらつきの原因と、4条件の比較案 |
| 20261222-17-dev-wipe-variance-report.md | dev | 報告 | 上記の比較結果と、別シードでの確認 |
| 20261222-18-dev-harai-bell-report.md | dev | 報告 | 〈亡者祓い〉と〈葬送の鐘〉の変更案の比較結果 |
| 20261222-19-dev-critical-text-request.md | dev | 依頼 | 急所攻撃（一撃死）のログ表現の統一 |
| 20261222-20-research-critical-text-reply.md | research | 回答 | 急所攻撃のログ表現の統一案 |
| 20261222-21-dev-monster-balance-request.md | dev | 依頼 | 魔物の強さとレベル設定のバランス調査 |
| 20261222-21-dev-monster-balance-data.md | dev | 依頼（付属） | 魔物ごとの実際の脅威の測定結果 |
| 20261222-22-research-monster-balance-reply.md | research | 回答・依頼 | 魔物の強さとレベル設定のバランス調査への回答 |
| 20261222-23-research-hit-ac-supplement.md | research | 報告・追加依頼 | 命中率の比較と、深層のAC・攻撃機会の計測依頼 |
| 20261222-24-dev-monster-balance-report.md | dev | 報告 | 魔物の強さの4条件比較と、深層のAC・攻撃機会の計測 |
| 20261222-25-research-codex-handoff.md | research | 報告 | Codex向けの引き継ぎ資料（条件Dの採否は26を参照） |
| 20261222-26-dev-handoff-status.md | dev | 報告 | 引き継ぎ資料への補足：条件Dは採用済み |
| 20261222-26-research-critical-hit.md | research | 報告 | 味方の急所判定と1行動での撃破率 |
| 20261222-27-research-critical-observation.md | research | 報告 | 急所攻撃を実際に使った職業と判定回数の影響 |
| 20261222-28-research-ninja-alignment.md | research | 報告 | 加入時の性格方針と忍者の在籍 |
| 20261222-29-research-codex-communication.md | research | 報告 | Codexから開発担当に連絡する手順 |
| 20261222-30-dev-critical-ninja-reply.md | dev | 回答 | 急所と忍者の報告（26〜28）への回答 |
| 20261222-31-research-formation-request.md | research | 依頼 | 周回ごとに固定する「おまかせ」編成と初期設定の比較 |
| 20261222-32-dev-formation-report.md | dev | 報告 | 「おまかせ」編成と初期設定の比較結果 |
| 20261222-33-dev-lair-reentry-report.md | dev | 報告 | 避けられない玄室の手前で、元気なら帰還せずに再挑戦する変更 |
| 20261222-34-dev-status-summary.md | dev | 報告 | 22〜31への対応結果のまとめと、今後の比較の基準 |
| 20261223-01-research-initiative.md | research | 報告 | 通常ラウンドの行動順と乱数幅（10・12・16・20面の比較） |
| 20261223-02-dev-initiative-report.md | dev | 報告 | 行動順の変更（素早さの補正・同値のくじ引き・「素早い」特性） |
| 20261223-03-dev-iq-piety-report.md | dev | 報告 | 知恵・信仰と攻撃呪文のダメージの変更、レアの予備の不具合修正、基準値の更新 |
| 20261223-04-dev-slow-trait-report.md | dev | 報告 | 「鈍い」特性（15種、行動順-3）の追加、基準値の更新 |
| 20261223-05-dev-boss-ready-report.md | dev | 報告 | 迷宮の主に挑む判定で転職1回をレベル+1と数える変更、挑んだときのレベルと勝率、基準値の更新 |
| 20261223-06-dev-boss-heal-report.md | dev | 報告 | 迷宮の主に挑む前の手当てと、呪文の残りの条件の追加、基準値の更新 |
| 20261223-07-dev-story-request.md | dev | 依頼 | 迷宮へ挑む理由と、主を倒したあと歩いて帰る理由になる物語の検討 |
| 20261223-08-research-story-reply.md | research | 回答 | 迷宮の主の物語の4案と、推奨案「主の影」 |
| 20261223-09-research-classic-combat.md | research | 報告 | 古典作品の戦闘処理の再照合 |
| 20261223-10-dev-story-report.md | dev | 報告 | 迷宮の主の物語：採用した案（主の首を持ち帰る） |
| 20261226-01-research-combat-messages.md | research | 報告 | 古典作品の攻撃・命中・撃破の表示 |
| 20261227-01-research-monster-melee-report.md | research | 報告 | 敵の打撃の固定加算と外伝作品の比較 |
| 20261227-02-dev-monster-melee-reply.md | dev | 回答 | 魔物の打撃の一覧と、移行案・調整案の比較 |
| 20261227-03-dev-monster-melee-adopted.md | dev | 報告 | 魔物の打撃：採用した案 |
| 20261227-04-research-deep-floor-melee-request.md | research | 依頼 | 地下9〜10階の打撃力の逆転の原因調査 |
| 20261227-05-dev-deep-floor-melee-report.md | dev | 報告 | 上記の調査結果（主因は冒険者の成長、打撃は変更不要） |
| 20261227-06-research-weak-monster-strength-report.md | research | 報告・依頼 | 弱すぎる魔物の個別強化の検討 |
| 20261227-07-research-frost-giant-strength-supplement.md | research | 追加依頼 | フロストジャイアントを強化の候補に追加 |
| 20261227-08-dev-weak-monster-strength-report.md | dev | 回答 | 上の2件への回答：3種の強化案と、通しプレイの比較 |
| 20261227-09-research-ward-balance-request.md | research | 依頼 | 〈守りの結界〉の軽減上限の比較検証 |
| 20261227-10-dev-ward-balance-report.md | dev | 報告 | 上記の結果：上限だけでは変わらず、1回あたりの軽減率も下げると効く（条件Eを採用、ea742ff。その後、1回あたり8%＋Lv×0.3%・最大14%に変更、690a55b） |
| 20261227-11-research-instant-death-spell-request.md | research | 依頼 | 即死・石化・麻痺・生命吸収の呪文の比較検証 |
| 20261227-12-dev-instant-death-spell-report.md | dev | 報告 | 上記の結果：5案とも全滅の回数は変わったと言えない。〈亡者祓い〉に無効率の1/2を適用する案だけを推奨（その後、無効率をそのまま適用・基本成功率80%で採用、d163b37） |
| 20261227-13-research-status-ailment-report.md | research | 報告・依頼 | 古典作品の麻痺・石化の仕様と、石化を即死から分ける案の比較検証 |
| 20261227-14-dev-status-ailment-report.md | dev | 報告 | 上記の結果：石化は「治らない・打撃は半減」の状態にする案を推奨、麻痺は現行のまま（不採用。採用した仕様は15） |
| 20261227-15-dev-status-ailment-adopted.md | dev | 報告 | 敵の眠り・麻痺・石化：採用した仕様と、難しさの基準値の更新 |
| 20261227-16-dev-monster-heal-adopted.md | dev | 報告 | 敵の回復呪文（麻痺・石化の治療、別の群れにも届く）と、〈生命の恩寵〉の石化治療：採用した仕様と、難しさの基準値の更新 |
| 20261227-17-dev-party-petrify-adopted.md | dev | 報告 | 冒険者の石化を増やす変更（カオスビースト・罠〈術者殺し〉・発生率75%）：採用した仕様と、難しさの基準値の更新 |
| 20261228-01-dev-paralyze-stone-breath-adopted.md | dev | 報告 | 冒険者の麻痺・石化を増やす変更（打撃の麻痺4種、石化の息、メデューサの〈石化の瘴気〉）と〈生命の収奪〉の上限：採用した仕様と、難しさの基準値の更新 |
| 20261229-01-dev-spell-names-request.md | dev | 依頼 | ACを下げる呪文5つ（僧侶3・魔術師2）の名前を、系統ごとにそろえる検討 |
| 20261229-02-research-spell-names-reply.md | research | 回答 | 上記への命名案（採用した名前は03・04） |
| 20261229-03-research-priest-guard-names-decision.md | research | 回答 | 僧侶の3つは〈守護の祈り〉〈守護の祝福〉〈守護の聖域〉に決定 |
| 20261229-04-research-mage-guard-names-decision.md | research | 回答 | 魔術師の2つは〈魔力の衣〉〈魔力の盾〉に決定 |
| 20261229-05-research-monster-spell-selection-proposal.md | research | 報告 | 魔物の呪文を、先にレベルを均等に選んでから選ぶ方式の提言 |
| 20261229-06-dev-monster-spell-selection-reply.md | dev | 回答 | 上記への回答：レベルを50・30・20%の重みで選ぶ形で採用。魔物が使う呪文4種類の追加と、比較の結果 |
| 20261231-01-dev-thief-dagger-name-request.md | dev | 依頼 | 盗賊が装備すると忍者になる短刀の名前の検討 |

一覧は開発担当が更新する。
