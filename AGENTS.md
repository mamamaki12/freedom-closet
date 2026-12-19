# AGENTS.md

## アプリの概要
服を 1 着ずつ撮って手持ちの服を管理し、コーデと買い足しを提案する Web アプリ（洋服選びからの解放）。スマホのブラウザ向け。

## 技術構成と Node のバージョン
- React `^19.3.1`／three 0.186.1／TypeScript `^7.0.2`／Vite `^8.3.5`／Vitest `^5.0.5`。Claude API は `server/`（tsx）の中継サーバー経由で使う。公開は GitHub Pages（`pages.yml`）
- Node は今 22（CI は 22）。規格は Node 24（`.nvmrc` に `24`）。切り替えは、古いライブラリが 24 で動くかを確かめてから別の作業で行う。

## セットアップ・テスト・ビルド
```sh
npm install
cp .env.example .env
npm run dev                                   # http://localhost:5173
ANTHROPIC_API_KEY=... npm run dev:server      # Claude API を試すとき（http://localhost:8787）
npm test                                      # vitest run
npm run typecheck                             # tsc -p .
npm run build
```
- API キーは中継サーバーだけが持つ。`VITE_` で始まる変数には入れない（ブラウザに埋め込まれる）。
- 端末内 AI の説明文を変えたら `npm run ai:embeddings` で数値を作り直す（`npm test` で作り直し忘れが分かる）。

## PRの作り方
- 手順は ①作業ブランチを作る ②変更をコミットする ③`git push -u origin <ブランチ名>` ④GitHub で PR を作る（`gh` を使うなら認証済みが必要。ブラウザで作ってもよい）。どのAIエージェントでも、人でも同じ手順で行う。コミット・push・PR作成を一度に行う道具は、使ってもよいが必須ではない。
- ブランチ名は「種類/短い説明」（`feat/` `fix/` `docs/` `chore/` のみ）。`claude/` や `codex/` のようなAIツール名の接頭辞は使わない（AIが作るときも同じ）。
- コミット文は日本語で、先頭に種類を付ける（例：`feat: ○○を追加`、`fix: ○○を直す`）。種類のあとのコロンは半角 `:`。
- コミット文と PR のタイトル・本文は、出す前に yomiyasu で推敲する（ https://github.com/nanaism/yomiyasu ・MIT）。スキルが無ければ `npx skills add nanaism/yomiyasu` で入れる。入れられない環境は https://github.com/nanaism/yomiyasu-pocket の短い指示文を使う。直すのは文章だけで、コマンド・数値・エラー文・見出しは変えない。

## ローカルで確かめてから push する
- 変更は、まず上の手順でローカルで動かして確かめてから push する。ローカルで確かめられないときは、push の前にユーザーに伝えて、どうするか聞く。
- 本番のデータベース・本番の設定（環境変数など）・本番へのデプロイを、確かめる目的で直接さわらない。
- ローカル開発では `.env` 系のファイルを使ってよい。値は commit しない（`.env.example` にはキー名だけを書く）。本番の値は各サービスの管理画面に置く。
- 作業の終わりに、ローカルで何を確かめたか（動かしたコマンドと結果）を伝える。

## My海馬（作業の記録）

このアプリの記録は、GitHub の `mamamaki12/my-kaiba-ai`（Obsidian の保管庫）の `20_開発/進行中/freedom-closet/` にある（アーカイブに移したら `20_開発/アーカイブ/freedom-closet/`）。

- 作業を始める前に、そのフォルダーの `概要.md` を読む。
- 作業が一区切りしたら（push した・プルリクエストを作った）、記録を更新して my-kaiba-ai の main に push する。ユーザーに毎回頼まれなくてよい。
- 細かい手順は my-kaiba-ai の `AGENTS.md` の「アプリのリポジトリから使うとき」に従う。

## コードを書くとき
- コードの作業（書く・直す・レビューする・依存関係を選ぶ）では、ponytail スキルを使う（既定は full レベル。「normal mode」と言われたら解除する）。
