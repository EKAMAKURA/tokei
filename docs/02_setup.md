# 体内時計王 公開と設定

## A. GitHub に置く（初回だけ）
1. ★ GitHub で新しいリポジトリ **`tokei`**（Public、README なし）を作る。
2. 手元で公開用の枝を作る（Claude が実行）:
   ```
   git remote add origin https://github.com/EKAMAKURA/tokei.git
   git worktree add --orphan -b site .site
   copy public\index.html .site\index.html → .site でコミット → git -C .site push origin site:main
   git push -u origin HEAD:source        # ソースの控え（手元の枝の名前によらない）
   ```
3. ★ GitHub の Settings → Pages → Branch を `main` / `(root)` にして Save。`https://ekamakura.github.io/tokei/` で開ける。
4. 以後の更新は `.\deploy.ps1 "変更の説明"`（verify が通ったときだけ送る）。

## B. Firebase のルール
- ルールは DB 全体で1枚。台帳の全ゲーム分をまとめて作る: `node ../ゲーム仕様書/tools/make_rules.cjs <家族キー>` → `../ゲーム仕様書/firebase.rules.json`
- ★ Firebase コンソール → Realtime Database → ルール に中身を全部貼って「公開」。
- Claude が本物の Firebase で書き込み・拒否を確かめる（確認用データは消す）。

## C. ホーム
- 台帳 `../ゲーム仕様書/games.json` の status を「公開済み」にして、`../ゲームhome` で `.\deploy.ps1`。

## D. 実機で確かめること
| # | 項目 |
|---|---|
| D1 | 2〜5台で同じ画面・同じ進み方になる |
| D2 | iPhone をスリープ→復帰しても続きから遊べる |
| D3 | 🏠 でホームへ、ホームから入れる |
| D4 | 音: 音のテスト、ジングル・3・2・1・ポーン・手拍子・ドラムロール・ファンファーレがそれらしく聞こえる |
| D5 | iPhone: 最初のタップで音が出る。消音スイッチを入れたままでも鳴るか（鳴らなければ注意書きで足りるか） |
| D6 | 「止める！」が押した瞬間に反応する（pointerdown）。止めた時間の感覚が実感と合う |
| D7 | 三三七拍子: 手拍子と点がそろって見える。「パン！」を最後の拍で押したときの誤差（端末の音の遅れ。getOutputTimestamp・outputLatency が iOS Safari で効くか〔要確認〕）。Bluetooth イヤホンでの影響 |
| D8 | ジャマ3種（ニセの時計・ニセのカウント音・画面のいたずら）が遊べる強さか。画面のいたずらの光り方がつらくないか（D15） |
| D9 | 挑戦中に画面が自動ロックで消えないか（wakeLock）。スリープ・着信のあと「タップして音を出す」で音が戻るか |
| D10 | 所要時間（原本は約4分）。消える時点・テンポ・20秒ラウンドの重み（原本 §6「遊んでから調整するもの」） |
| D11 | ひとりで遊ぶとき、ほかの人の画面が観戦になり、終わると待合室に戻る |
