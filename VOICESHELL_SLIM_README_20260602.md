# VoiceShell OpenWhispr Slim

日期：2026-06-02

这个副本用于复刻 OpenWhispr 的成熟链路，并接入 VoiceShell 的 VoxCPM 输出。

## 当前目标

先跑通：

1. 热键按住说话
2. 本地 Whisper 转文字
3. 自动粘贴到当前输入框
4. 转写完成后把文字发给 VoxCPM
5. VoxCPM 生成 WAV
6. 可选播放到 VB-Cable 和耳机回听

## 已做的保护

自动启动钩子已经改为安全预检：

- `prestart`
- `predev`
- `predev:main`
- `prebuild`
- `prebuild:win`
- `prebuild:mac`
- `prebuild:linux`
- `prepack`
- `predist`

这些命令现在不会自动下载 whisper.cpp、qdrant、VAD、diarization 等大文件。

运行时自动下载也默认关掉了：

```env
VOICESHELL_ALLOW_RUNTIME_DOWNLOADS=false
```

只有你明确把它改成 `true`，才会允许 OpenWhispr 自动下载 local embeddings / diarization 之类的运行时模型。

真正需要下载 Windows 最小运行组件时，再手动运行：

```powershell
npm run voiceshell:download:minimal-win
```

## VoxCPM 开关

`.env.example` 里已经加了 VoiceShell 配置。先复制成 `.env`，再按需要修改：

```env
VOICESHELL_VOXCPM_ENABLED=true
VOICESHELL_VOXCPM_SERVER=https://your-server
VOICESHELL_VOXCPM_TOKEN=your-token
```

只生成 WAV、不播放：

```env
VOICESHELL_VOXCPM_PLAY=false
VOICESHELL_VOXCPM_BRIDGE_MODE=http
```

生成 WAV 并播放到设备：

```env
VOICESHELL_VOXCPM_PLAY=true
VOICESHELL_VOXCPM_BRIDGE_MODE=python
VOICESHELL_VOXCPM_OUTPUTS=CABLE Input;你的蓝牙耳机名字
VOICESHELL_VOXCPM_PYTHON=E:\voiceshell\Code\vesion_20260407\voiceshell_train\.venv_cpu_pack\Scripts\python.exe
```

当前机器已验证这个 venv 可以列出输出设备：

```powershell
cmd /c "E:\voiceshell\Code\202406-6-1\voiceshell-openwhispr-slim\tools\voiceshell_list_outputs.cmd"
```

VB-Cable 可用输出名包括 `CABLE Input (VB-Audio Virtual Cable)`。蓝牙耳机当前显示为多个匿名 `耳机 ()`，如果按名字匹配不稳定，可以在 `VOICESHELL_VOXCPM_OUTPUTS` 里直接写设备索引，例如：

```env
VOICESHELL_VOXCPM_OUTPUTS=CABLE Input;39
```

当前设备列表里，VB-Cable 推荐先试 `23`，耳机推荐先试 `39`：

```env
VOICESHELL_VOXCPM_OUTPUTS=23;39
```

手动测试 VoxCPM 一句话：

```powershell
cmd /c "E:\voiceshell\Code\202406-6-1\voiceshell-openwhispr-slim\tools\voiceshell_test_voxcpm_speak.cmd" -Server "https://your-server" -ApiToken "your-token" -Outputs "23;39"
```

## 新增文件

- `scripts/voiceshell-preflight.js`
- `src/helpers/voiceshellVoxcpmClient.js`
- `tools/voiceshell_voxcpm_bridge.py`
- `tools/voiceshell_list_outputs.cmd`
- `tools/voiceshell_test_voxcpm_speak.cmd`

## 修改位置

- `package.json`：阻止自动大下载，新增 VoiceShell 手动脚本。
- `preload.js`：暴露 VoxCPM IPC。
- `src/helpers/ipcHandlers.js`：新增 VoxCPM config/health/synthesize IPC。
- `src/hooks/useAudioRecording.js`：转写完成后后台调用 VoxCPM。
- `src/types/electron.ts`：补充前端类型。

## 当前限制

- 本机当前 Node 是 20.20.2，OpenWhispr 上游要求 Node >=24。完整跑 Electron 前需要切到 Node 24。
- Python 播放桥只有在 `VOICESHELL_VOXCPM_PLAY=true` 时才需要 `sounddevice`、`soundfile`、`numpy`。
- 4090 服务器如果没开，`/health` 和 `/tts` 会失败；本地链路仍会继续粘贴文本。
