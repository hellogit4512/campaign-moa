# 관리자 페이지의 '수집' 버튼을 이 PC가 받아서 돌립니다 (작업 스케줄러가 5분마다 실행).
# 버튼은 GitHub Actions 를 실행시키는데, Actions 는 강남맛집·레뷰·미블에 접속할 수 없어서
# 새 '관리자 요청' 실행이 보이면 이 PC에서 전체 수집(sync-and-push.ps1)을 이어서 돌린다.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$seenPath = Join-Path $PSScriptRoot "data\request-seen.txt"
$api = "https://api.github.com/repos/hellogit4512/campaign-moa/actions/workflows/daily-sync.yml/runs?event=workflow_dispatch&per_page=1"
try {
    $run = (Invoke-RestMethod -Uri $api -Headers @{ "User-Agent" = "campaign-moa-pc" } -TimeoutSec 20).workflow_runs | Select-Object -First 1
} catch { exit 0 } # 인터넷이 안 되면 다음 차례에
if (-not $run) { exit 0 }
$seen = if (Test-Path $seenPath) { (Get-Content $seenPath -Raw).Trim() } else { "" }
if ($seen -eq "$($run.id)") { exit 0 }
Set-Content -Path $seenPath -Value $run.id
# 처음 등록할 때나 30분 넘게 지난 요청은 기록만 하고 넘어간다
if (-not $seen -or ([datetime]::UtcNow - ([datetimeoffset]$run.created_at).UtcDateTime).TotalMinutes -gt 30) { exit 0 }
$log = Join-Path $PSScriptRoot "data\sync.log"
"$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 관리자 요청 받음: $($run.display_title)" | Out-File -FilePath $log -Append -Encoding utf8
if ($run.display_title -like "*전국*") { & "$PSScriptRoot\sync-and-push.ps1" -All } else { & "$PSScriptRoot\sync-and-push.ps1" }
