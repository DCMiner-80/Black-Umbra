' Runs scripts\tunnel-watch.ps1 with no visible window.
' The Windows task "Black Umbra Tunnel" starts this file with wscript.exe.
Option Explicit
Dim shell, fso, scriptDir, watchScript, command, code
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
watchScript = fso.BuildPath(scriptDir, "tunnel-watch.ps1")
command = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & watchScript & """"
code = shell.Run(command, 0, True)
WScript.Quit code
