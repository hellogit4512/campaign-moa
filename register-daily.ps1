# Windows 작업 스케줄러에 두 가지를 등록합니다.
#  1) 매일 오전 8시: 수집 후 GitHub에 올림 (sync-and-push.ps1)
#  2) 5분마다: 관리자 페이지에서 '수집' 버튼을 눌렀는지 보고, 눌렀으면 이 PC에서 바로 수집 (watch-request.ps1)
# 둘 다 창 없이 돌아요 (run-hidden.vbs). 사용법: PowerShell에서  .\register-daily.ps1   (해제: .\register-daily.ps1 -Remove)
param([switch]$Remove, [string]$At = "08:00")
$daily = "CampaignMoa-DailySync"
$watch = "CampaignMoa-AdminRequest"
if ($Remove) {
    foreach ($n in $daily, $watch) { Unregister-ScheduledTask -TaskName $n -Confirm:$false -ErrorAction SilentlyContinue }
    "해제했어요: $daily, $watch"; return
}
$dir = $PSScriptRoot
$vbs = "`"$dir\run-hidden.vbs`""

$a1 = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "$vbs sync-and-push.ps1" -WorkingDirectory $dir
$t1 = New-ScheduledTaskTrigger -Daily -At $At
# PC가 꺼져 있어 놓친 실행은 켜진 뒤 바로 실행
$s1 = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 50) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $daily -Action $a1 -Trigger $t1 -Settings $s1 -Description "체험모아 캠페인 목록 매일 수집" -Force | Out-Null

$a2 = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "$vbs watch-request.ps1" -WorkingDirectory $dir
$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$s2 = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 50) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $watch -Action $a2 -Trigger $t2 -Settings $s2 -Description "체험모아 관리자 '수집' 버튼 요청 받기" -Force | Out-Null

"등록했어요: 매일 $At 수집 + 5분마다 관리자 요청 확인 ($dir)"
