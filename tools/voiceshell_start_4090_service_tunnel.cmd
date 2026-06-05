@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0voiceshell_start_4090_tunnel.ps1" -StartRemote %*
