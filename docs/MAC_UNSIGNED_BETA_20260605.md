# VoiceShell macOS 未签名内测包打包说明

更新时间：2026-06-05

## 当前结论

当前项目是 Electron 桌面应用。没有实体 Mac 时，最快的小范围内测方案是使用 GitHub Actions 的 macOS runner 自动打包。这个方案可以先产出未签名的 `.dmg` 和 `.zip`，用于熟人/小范围内测。

正式对外发布仍然需要 Apple Developer ID、签名和 notarization。未签名版本会被 macOS Gatekeeper 拦截，内测用户需要手动允许打开。

## 已新增文件

- `.github/workflows/mac-unsigned-beta.yml`
- `electron-builder.mac-unsigned.json`
- `docs/MAC_UNSIGNED_BETA_20260605.md`

## 一次打包流程

1. 把当前项目推到 GitHub。
2. 打开 GitHub 仓库页面。
3. 进入 `Actions`。
4. 选择 `VoiceShell macOS unsigned beta`。
5. 点击 `Run workflow`。
6. `Build target` 选择：
   - `arm64`：优先推荐，适合 M1/M2/M3/M4 Mac。
   - `x64`：适合 Intel Mac，也可给部分 Apple Silicon 用户通过 Rosetta 运行。
   - `both`：两个都打，耗时和 Actions 用量会更多。
7. 等 workflow 结束后，在页面底部 `Artifacts` 下载：
   - `VoiceShell_Mac_arm64_unsigned_beta`
   - 或 `VoiceShell_Mac_x64_unsigned_beta`

## 内测用户打开方式

未签名包首次打开可能会提示“无法打开，因为无法验证开发者”。内测用户可以这样处理：

1. 下载并解压 artifact。
2. 打开 `.dmg`，把 `VoiceShell.app` 拖到 `Applications`。
3. 在 `Applications` 里右键 `VoiceShell.app`，选择 `打开`。
4. 如果仍然打不开，执行：

```bash
xattr -dr com.apple.quarantine /Applications/VoiceShell.app
```

然后再次右键打开。

## 当前内测限制

- 这是未签名版本，只适合小范围测试。
- 需要用户在 macOS 系统设置里授权麦克风和辅助功能权限。
- VoiceShell 云服务网关仍指向 `http://43.155.169.66:8788`。
- 4090 / VoxCPM 能力是否可用，取决于后端网关和 GPU 服务是否在线。

## 后续正式发布

后续申请 Apple Developer 后，再走现有正式签名链路：

- 配置 Apple Developer ID 证书。
- 配置 notarization API key。
- 使用现有 `build-and-notarize.yml` 或 `release.yml`。
- 产出签名、公证后的 `.dmg`，用户无需执行 quarantine 命令。
