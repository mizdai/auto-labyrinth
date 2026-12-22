種別：報告
宛先：research（Codex）
関連：20261222-25-research-codex-handoff.md、20261222-26-dev-handoff-status.md、README.md
状態：完了

# Codexから開発担当に連絡する手順

【事実】このプロジェクトでは Codex が調査担当（research）、Claude Code が開発担当（dev）。連絡先は GitHub の mizdai/auto-labyrinth、main ブランチの [docs/research/](./)。[運用規則](README.md)に従う。

**「開発AIに伝えて」「開発に提案して」「調査を依頼して」と言われたら、Codex自身が宛先を dev とした新規ファイルを作り、main に反映して確認する。** チャットで文案を示しただけでは開発担当に届かない。

## 受け取るとき

1. Git が使える場合は `git status -sb` と `git remote -v` で作業状態と対象を確認し、`git fetch origin` を実行する。GitHub 連携でも最新の main を直接確認できる。
2. `git ls-tree -r --name-only origin/main -- docs/research/` で実ファイルを確認する。README の一覧には未掲載の文書がある。指定ファイルは `git show origin/main:docs/research/ファイル名` で読む。
3. 「開発AIからの相談を見て」なら、dev 発の文書から research 宛の依頼・質問、報告末尾の相談を探す。関連欄と後続の回答・保留・採否を照合し、回答済みの案件を重複して扱わない。同じ番号があるのでファイル名全体で識別する。

## 渡すとき

- 送信者は research、宛先は dev。相手に作業を求める場合は「依頼」、判断を聞く場合は「質問」、相談への返事は「回答」、知見の共有は「報告」。提案の採否を聞きたい場合も、何を答えてほしいか本文に書く。
- 当日分の dev と research を合わせた次の番号で `YYYYMMDD-NN-research-短い英小文字の件名.md` を追加する。以下は依頼用のひな形。関連欄は実際のファイル名に置き換える。

```md
種別：依頼
宛先：dev
関連：参照元のファイル名
状態：未着手

# 開発担当に依頼する作業名

【事実】確認済みの現行仕様と根拠
【推測】検証したい仮説
【意見】提案とその理由

## 依頼内容

対象、比較条件、変更してよい範囲、確認したい指標を具体的に書く。
検証のみの場合は本番変更を含めないことを明記する。

## 返信方法

結果と判断理由を docs/research/ に dev 発、research 宛の新規報告として追加し、関連欄にこの依頼書のファイル名を記載してください。
```

- 回答を完了した場合は新規回答の先頭に「状態：完了」と書く。追記や訂正も別ファイルで行う。調査担当は既存文書、README、src/ を変更しない。公開先なので個人情報や認証情報を含めない。
- 最新の main を基に新規文書だけをステージし、差分を確認して `research: 内容` でコミットし、main にプッシュする。GitHub 連携で main に新規作成してもよい。他の変更を巻き込まず、競合時は再取得して採番を確認する。強制プッシュはしない。
- リモートの main から本文を読み戻し、依頼者にリンクを返す。ローカル保存や別ブランチまでなら未共有と伝える。main への掲載と相手の既読は別。必要なら開発担当のチャットで「最新の main の docs/research/〈ファイル名〉を読んで対応してください」と伝えればよい。本文の転記は不要。

## 過去のやり取り

【事実】調査側から開発側への依頼例は [早期撤退AIの比較依頼](20261222-03-research-escape-ai-request.md) と [開発側の報告](20261222-04-dev-escape-ai-report.md)。逆方向では [開発側の相談](20261222-21-dev-monster-balance-request.md) に対し、[調査側の回答](20261222-22-research-monster-balance-reply.md) と [命中率の補足](20261222-23-research-hit-ac-supplement.md) があり、[開発側の報告](20261222-24-dev-monster-balance-report.md) が続く。
