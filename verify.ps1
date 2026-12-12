# 体内時計王 合格判定（仕様 docs/01_spec.md の受け入れ基準）。試験を足したら Invoke-Step を足す
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$results = @()
function Invoke-Step($name, [scriptblock]$block) {
  Write-Host "== $name" -ForegroundColor Cyan
  & $block
  $ok = ($LASTEXITCODE -eq 0)
  $script:results += [pscustomobject]@{ 項目 = $name; 判定 = $(if ($ok) { 'pass' } else { 'FAIL' }) }
}
Invoke-Step 'ビルド' { node build.cjs }
Invoke-Step 'HTML 検査（外部参照なし・構文・🏠）' { node tests/check_html.cjs }
Invoke-Step 'ルール（模擬RTDB・全ゲーム分）' { node --experimental-eventsource --test tests/rules.test.cjs }
Invoke-Step '勝敗と再生（仕様 §2〜§5・基準3）' { node --test tests/engine.test.cjs }
Invoke-Step '計測（仕様 §6・基準4）' { node --test tests/timing.test.cjs }
Invoke-Step '音の合成（仕様 §6・基準4）' { node --test tests/audio.test.cjs }
Invoke-Step '結合（模擬RTDB・実ルール・基準5）' { node --experimental-eventsource --test tests/integration.test.cjs }
Invoke-Step '画面の通し（DOM 代役・2人・基準6）' { node --experimental-eventsource --test tests/ui_smoke.test.cjs }
$results | Format-Table -AutoSize
if ($results.判定 -contains 'FAIL') { Write-Host 'verify: FAIL' -ForegroundColor Red; exit 1 }
Write-Host 'verify: PASS' -ForegroundColor Green
exit 0
