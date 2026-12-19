Rem Starts run-bridge.cmd without a console window.
Set shell = CreateObject("WScript.Shell")
folder = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
shell.Run """" & folder & "\run-bridge.cmd""", 0, False
