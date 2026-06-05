param(
  [string]$Server = "",

  [string]$ApiToken = "",
  [string]$Text = "VoiceShell VoxCPM test.",
  [string]$Outputs = "CABLE Input",
  [string]$PythonPath = "E:\voiceshell\Code\vesion_20260407\voiceshell_train\.venv_cpu_pack\Scripts\python.exe",
  [switch]$NoPlay
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir = Split-Path -Parent $ScriptDir
$EnvFile = Join-Path $ProjectDir ".env"

if (Test-Path $EnvFile) {
  Get-Content -Path $EnvFile -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#") -or -not $line.Contains("=")) { return }
    $name, $value = $line.Split("=", 2)
    $name = $name.Trim()
    $value = $value.Trim().Trim('"').Trim("'")
    if ($name -and -not [Environment]::GetEnvironmentVariable($name, "Process")) {
      [Environment]::SetEnvironmentVariable($name, $value, "Process")
    }
  }
}

if (-not $Server) {
  $Server = $env:VOICESHELL_VOXCPM_SERVER
}
if (-not $Server) {
  $Server = $env:VOICESHELL_GPU_SERVER
}
if (-not $Server) {
  throw "Missing server. Set VOICESHELL_VOXCPM_SERVER in .env or pass -Server."
}
if (-not $ApiToken) {
  $ApiToken = $env:VOICESHELL_VOXCPM_TOKEN
}
if (-not $ApiToken) {
  $ApiToken = $env:VOICESHELL_API_TOKEN
}
if ($env:VOICESHELL_VOXCPM_OUTPUTS) {
  $Outputs = $env:VOICESHELL_VOXCPM_OUTPUTS
}

$Bridge = Join-Path $ScriptDir "voiceshell_voxcpm_bridge.py"
$OutDir = Join-Path $ProjectDir "captures"
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$WavOut = Join-Path $OutDir ("voxcpm_test_{0}.wav" -f (Get-Date -Format "yyyyMMdd_HHmmss"))

$BridgeArgs = @(
  $Bridge,
  "speak",
  "--server", $Server,
  "--text", $Text,
  "--wav-out", $WavOut,
  "--outputs", $Outputs
)

if ($ApiToken) {
  $BridgeArgs += @("--api-token", $ApiToken)
}

if ($NoPlay) {
  $BridgeArgs += "--no-play"
}

& $PythonPath @BridgeArgs
