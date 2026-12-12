# progress（再開したら最初に読む）

## 完了
- 雛形を作成（2026-12-12、`../ゲーム仕様書/tools/new_game.cjs`）。
- 仕様 v1（`docs/01_spec.md`）。仕様レビュー REVISE（高0・中6・低7）を反映（§11）。
- 実装（2026-12-12）: engine・timing・audio・game・app。`.\verify.ps1` PASS（8項目: ビルド・HTML・ルール・engine 15・timing 7・audio 3・結合 9・画面の通し 1）。コミット e158b19。
- 2026-12-13 公開: GitHub `tokei`（site → main、source の控え 436a2db）。Pages 設定・Firebase ルール貼り直し（ユーザー）。本物の Firebase で受付・拒否を29項目確認し全部 pass（presence・settings・meta の人数とジャマ・current・stops・log・hall の拒否・after）。試験卓・presence は削除、settings は元（なし）に戻した。公開ページが public/index.html と同じことを確認。台帳を公開済みに（75d9137）、ゲームhome を deploy（9e8ddb0）。

## 実行中
- なし。

## ブロック中（ユーザー待ち）
- 実機確認（`docs/02_setup.md` D1〜D11）。

## 次にやること
1. （済）実装レビュー REVISE（中4・低7）を反映、verify PASS（仕様 §12）。
2. （済）公開・本物の Firebase での確認・台帳・ゲームhome。
3. 実機確認（`docs/02_setup.md` D）。済んだら仕様書を `../ゲーム仕様書/03_公開済み/` へ移す（他のゲームと同じく実機確認後）。
