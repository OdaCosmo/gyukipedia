# Gyukipedia — クラウン発狂辞典 Interactive

GitHub リポジトリ上の Markdown（Obsidian Vault 互換）を正本としながら、Git を知らない人でもブラウザから簡単に単語の追加・編集・関連語リンク・Graph View 探索ができるインタラクティブ辞典 MVP です。

## 特徴
- **1語＝1 Markdown ファイル** (`entries/*.md`) — そのまま Obsidian で開いても Graph View が動きます
- **Property（タグ）＋ 関連語リンク**: `tags`（学歴・AI・資格など）と `related` / 本文中 `[[Wikilink]]` から自動リンク＆被リンクを構築
- **未登録語（赤リンク / ゴーストノード）**: 存在しない `[[単語]]` をクリックすると、そのまま新語登録フォームが開く
- **Obsidian 風 Graph View**:
  - 全体グラフ（ズーム・パン・ドラッグ・タグ色分け・タグノード表示・赤リンク表示・検索ハイライト）
  - 各単語ページのローカルグラフ（1ホップ / 2ホップ切替）
- **Git 不要の新語投稿・編集フォーム**: ローカル開発中は `entries/*.md` へ直接保存＆即リビルド。本番公開時は `worker/submit-pr.ts`（Cloudflare Workers 無料枠）経由で GitHub PR を自動生成可能。

## ローカル起動
```bash
npm install
npm run dev
```
