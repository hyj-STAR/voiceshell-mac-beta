param(
  [string]$HostName = "connect.westb.seetacloud.com",
  [int]$SshPort = 30559,
  [int]$LocalPort = 6008,
  [int]$RemotePort = 6008,
  [switch]$StartRemote,
  [string]$RemoteStartScript = "/root/autodl-tmp/voiceshell_4090/start_voiceshell_gpu.sh"
)

$ErrorActionPreference = "Stop"

Write-Host "VoiceShell 4090 tunnel"
Write-Host "Local:  http://127.0.0.1:$LocalPort"
Write-Host "Remote: 127.0.0.1:$RemotePort via root@$HostName -p $SshPort"
Write-Host ""
Write-Host "If the tunnel is ready, this window will keep running. Closing it stops the tunnel."
Write-Host ""

if ($StartRemote) {
  Write-Host "Starting remote VoiceShell GPU service first..."
  Write-Host "Remote script: $RemoteStartScript"
  Write-Host ""
  ssh `
    -o ServerAliveInterval=30 `
    -o ServerAliveCountMax=3 `
    -p $SshPort `
    "root@$HostName" `
    "bash -lc '$RemoteStartScript'"
  Write-Host ""
  Write-Host "Remote start command finished. Opening tunnel..."
  Write-Host ""
}

ssh -CNgv `
  -L "${LocalPort}:127.0.0.1:${RemotePort}" `
  -o ExitOnForwardFailure=yes `
  -o ServerAliveInterval=30 `
  -o ServerAliveCountMax=3 `
  -p $SshPort `
  "root@$HostName"
