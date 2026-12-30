# Claude Code 最新機能チェック & 自動設定

Claude Code と **Claude 本体・周辺サービス**（claude.ai・アプリ・アーティファクト・コネクタ・モデル）の新機能を調査し、このプロジェクトに有効なものがあれば提案・紹介する。

**ガードレール（必ず守る）:**
- `settings.json` の変更は**提案のみ**。ユーザーが明示的に承認した項目だけを適用する（このプロジェクトは「settings変更はユーザー手動」が原則）。承認前に書き換えない。
- 拒否された提案は無理に再提案せず「見送り」として報告に残す。
- フック（hooks）はほかの設定と同じ基準で提案してよい（過去のトラブルの注記は不要）。提案には、壊れたときに作業が止まるか・素通りするかを1行添える。

## ステップ1: 最新情報を調査

1. **第一情報源**: WebFetch で公式 changelog を読む
   `https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md`（リリース日は `https://api.github.com/repos/anthropics/claude-code/releases`）
2. 補助: WebSearch（検索語には**実行時点の年**を含める。過去の年をハードコードしない）
   - 例: "Claude Code changelog <今年> new features"
3. **周辺情報（毎回必須・2026-12-30 ユーザー指示）**：Claude Code の changelog には claude.ai 側の新機能が載らない（12/30 のチェックで 12/21 公開の「3D Builds」を見落とし、ユーザーに指摘された）。次の3つを、前回チェック日の**3日前**から今日までの分について必ず見る：
   - `https://claude.com/changelog`（claude.ai・アプリ・Platform の更新履歴）
   - `https://claude.com/blog`（製品の紹介記事。3D Builds はここに載っていた）
   - `https://www.anthropic.com/news`（発表）
   - 加えて WebSearch を日本語で1回（例: "Claude 新機能 <今年>年<今月>月"）＝ユーザーがニュースで目にする話題を先に拾う
   - 読めなかった情報源があれば、報告にその名前を書く（「新機能なし」で済ませない）
4. 公式ドキュメントも必要に応じて確認する

## ステップ2: 現在の設定を確認

以下を読んで現在の設定状況を把握する：
- `C:/Users/akayu/Documents/registro500-giappone/.claude/settings.json`
- `.claude/agents/` 配下のエージェント定義（全ファイル）
- `.claude/commands/` 配下のスキル定義

## ステップ3: 差分分析

調査結果と現在の設定を比較して、**まだ設定されていない有効な機能**をリストアップする。

このプロジェクトのコンテキスト（提案の判断基準）：
- Fiat 500/126パーツ情報サイト（静的HTML + Supabase DB）
- Cloudflare Pagesでデプロイ（git push → 自動デプロイ）
- MCP: Supabase・GitHub・Playwright を使用（**MCPの追加は慎重に**。過去にツール過多でコンテキスト肥大→軽量化した経緯あり）
- Pythonクローラーで定期的にパーツデータを収集・AI翻訳
- 運営者は非エンジニアのため、自動化・安全装置が特に有効

## ステップ4: 提案 & 設定

有効な機能が見つかった場合、機能ごとに：
1. 何が嬉しいのか日本語で簡潔に説明する（1〜3行）
2. 変更内容のdiff案を提示する
3. **ユーザーの承認を得てから** `settings.json` を更新する

設定に関係しない新機能（claude.ai 側など）も、**名前・できること・この活動での使い道の有無**を1件1行で紹介する。使い道が無いものも名前だけは挙げる。

報告は「Claude Code の設定」と「周辺の新機能」に分ける。新しいものが無い側は「なし」と書き、見た情報源を添える。

## ステップ5: 実行日を記録（新機能の有無にかかわらず必須）

本日の日付を以下のファイルに書き込む。これによりSessionStart hookが次回7日後に再発火する：

```
C:/Users/akayu/Documents/registro500-giappone/.claude/last_update_check.txt
```

内容は `YYYY-MM-DD` 形式1行のみ。**このステップを飛ばして終了しない。**
