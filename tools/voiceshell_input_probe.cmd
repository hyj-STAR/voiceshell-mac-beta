@echo off
setlocal
set PYTHONIOENCODING=utf-8

set "VS_PY=E:\voiceshell\Code\vesion_20260407\voiceshell_train\.venv_cpu_pack\Scripts\python.exe"
if exist "%VS_PY%" (
  "%VS_PY%" "%~dp0voiceshell_input_probe.py" %*
) else (
  python "%~dp0voiceshell_input_probe.py" %*
)
