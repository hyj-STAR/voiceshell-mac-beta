param(
  [Parameter(Mandatory = $true)]
  [string]$RepoUrl
)

$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

if (-not (Test-Path ".git")) {
  throw "This folder is not a Git repository. Run this script from voiceshell-openwhispr-slim."
}

$existing = git remote 2>$null
if ($existing -contains "origin") {
  git remote set-url origin $RepoUrl
} else {
  git remote add origin $RepoUrl
}

git branch -M main
git push -u origin main

Write-Host ""
Write-Host "Done. Open the GitHub repository, then run:"
Write-Host "Actions -> VoiceShell macOS unsigned beta -> Run workflow -> arm64"
