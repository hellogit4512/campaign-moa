' Runs a PowerShell script from this folder with no window (used by Task Scheduler).
' Usage: wscript.exe run-hidden.vbs script.ps1 [args...]
Dim sh, fso, dir, cmd, i
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & dir & "\" & WScript.Arguments(0) & """"
For i = 1 To WScript.Arguments.Count - 1
  cmd = cmd & " " & WScript.Arguments(i)
Next
sh.CurrentDirectory = dir
WScript.Quit sh.Run(cmd, 0, True)
