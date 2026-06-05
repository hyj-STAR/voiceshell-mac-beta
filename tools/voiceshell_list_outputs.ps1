param(
  [string]$PythonPath = "E:\voiceshell\Code\vesion_20260407\voiceshell_train\.venv_cpu_pack\Scripts\python.exe"
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Bridge = Join-Path $ScriptDir "voiceshell_voxcpm_bridge.py"

& $PythonPath $Bridge list-outputs
