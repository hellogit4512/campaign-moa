# 이 PC에서 목록을 수집해 GitHub에 올립니다 (작업 스케줄러가 매일 실행, 관리자 버튼을 누르면 watch-request.ps1 이 실행).
# GitHub Actions 는 일부 플랫폼에 접속이 막혀 있어서, PC가 켜져 있는 날은 이 결과로 덮어씁니다.
# 평소에는 서울·경기만. 전국이 필요할 때: .\sync-and-push.ps1 -All   (또는 npm run sync:all)
param([switch]$All)
$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location $PSScriptRoot
$log = Join-Path $PSScriptRoot "data\sync.log"
$lock = Join-Path $PSScriptRoot "data\sync.lock"
function Log($msg) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $msg" | Out-File -FilePath $log -Append -Encoding utf8 }
# git·node 는 진행 메시지를 stderr 로 내보내므로 종료 코드로만 성공 여부를 본다
function Run([string]$label, [scriptblock]$cmd) {
    & $cmd 2>&1 | ForEach-Object { Log "  $_" }
    if ($LASTEXITCODE -ne 0) { Log "실패: $label (종료 코드 $LASTEXITCODE)"; node progress.mjs 100 "실패: $label" error 2>&1 | Out-Null; Remove-Item $lock -Force -ErrorAction SilentlyContinue; exit 1 }
}

# 이미 수집 중이면 (매일 실행과 관리자 버튼이 겹칠 때) 두 번 돌리지 않는다. 1시간 넘은 잠금은 끊긴 것으로 본다.
if ((Test-Path $lock) -and ((Get-Date) - (Get-Item $lock).LastWriteTime).TotalMinutes -lt 60) { Log "이미 수집 중이라 건너뜀"; exit 0 }
Set-Content -Path $lock -Value $PID

Log "시작$(if ($All) { ' (전국)' })"
# 관리자 페이지 게이지용 진행률 (progress.mjs 가 GitHub status 브랜치에 올림)
$env:MOA_STARTED_AT = (Get-Date).ToUniversalTime().ToString("o")
node progress.mjs 1 "$(if ($All) { '전국' } else { '서울·경기' }) 수집 시작 — 최신 목록 받는 중" 2>&1 | Out-Null
# 수집 결과 파일은 매번 새로 만든다. 지난번에 중간에 끊겨 남은 변경이 있으면 버리고 받는다.
# (예전엔 autostash 로 남겨 두었다가 충돌 표시가 파일에 섞여 위치 기록이 통째로 날아갔다)
git checkout -- data/campaigns.json data/first-seen.json data/geo-cache.json data/places.json 2>&1 | Out-Null
Run "pull" { git pull --rebase --autostash -X theirs origin main }
if ($All) { Run "수집" { node fetch-campaigns.mjs --all } }
else { Run "수집" { node fetch-campaigns.mjs } }
Run "add" { git add data/campaigns.json data/first-seen.json data/geo-cache.json data/places.json data/manual/reviewnote.json }
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
    $msg = "캠페인 목록 갱신 $(Get-Date -Format 'yyyy-MM-dd') (PC 수집$(if ($All) { ', 전국' }))"
    Run "commit" { git commit -m $msg }
    # 수집하는 사이에 Actions 가 먼저 올렸으면 push 가 거절되므로, 한 번 더 받아서 다시 올린다 (이 PC 결과가 이김)
    git push origin main 2>&1 | ForEach-Object { Log "  $_" }
    if ($LASTEXITCODE -ne 0) {
        Run "pull (재시도)" { git pull --rebase -X theirs origin main }
        Run "push" { git push origin main }
    }
}
Remove-Item $lock -Force -ErrorAction SilentlyContinue
node progress.mjs 100 "완료 — 사이트 반영까지 1~2분" done 2>&1 | Out-Null
Log "완료"
