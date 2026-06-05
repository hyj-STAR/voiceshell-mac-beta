const noop = () => {};

function ok(extra = {}) {
  return { success: true, ...extra };
}

function asyncOk(extra = {}) {
  return Promise.resolve(ok(extra));
}

const previewDefaults = {
  getPlatform: () => "win32",
  getUiLanguage: () => Promise.resolve("zh-CN"),
  setUiLanguage: () => asyncOk({ language: "zh-CN" }),
  getAppVersion: () => Promise.resolve("VoiceShell preview"),
  checkForUpdates: () =>
    Promise.resolve({ updateAvailable: false, updateDownloaded: false, isDevelopment: true }),
  downloadUpdate: () => asyncOk({ skipped: true, reason: "browser-preview" }),
  installUpdate: () => Promise.resolve(),
  getUpdateStatus: () =>
    Promise.resolve({ updateAvailable: false, updateDownloaded: false, isDevelopment: true }),
  getUpdateInfo: () => Promise.resolve(null),
  getLogLevel: () => Promise.resolve("info"),
  log: () => Promise.resolve(),

  checkWhisperInstallation: () =>
    Promise.resolve({ installed: false, working: false, version: null, error: null }),
  getSttConfig: () =>
    Promise.resolve({
      success: true,
      dictation: { mode: "local" },
      notes: { mode: "local" },
      streamingProvider: "local",
    }),
  voiceshellVoxcpmConfig: () =>
    Promise.resolve({
      enabled: true,
      remoteAsrEnabled: true,
      baseUrl: "http://127.0.0.1:6008",
      hasToken: true,
      play: false,
      bridgeMode: "http",
      outputs: "",
      timeoutMs: 120000,
    }),
  voiceshellVoxcpmHealth: () =>
    Promise.resolve({
      success: false,
      error: "浏览器预览无法验证 Electron 侧服务，请以桌面应用日志为准。",
    }),
  voiceshellVoxcpmSynthesize: () =>
    Promise.resolve({
      success: true,
      mode: "browser-preview",
      elapsedMs: 0,
      skipped: true,
    }),
  getNoteRecordingConfig: () => Promise.resolve({ success: true, providers: [] }),
  getCudaWhisperStatus: () => Promise.resolve({ supported: false, downloaded: false }),
  detectVulkanGpu: () => Promise.resolve({ available: false }),
  getLlamaVulkanStatus: () => Promise.resolve({ supported: false, downloaded: false }),
  llamaServerStatus: () => Promise.resolve({ available: false, running: false }),

  getFolders: () => Promise.resolve([]),
  getNotes: () => Promise.resolve([]),
  searchNotes: () => Promise.resolve([]),
  semanticSearchNotes: () => Promise.resolve([]),
  getTranscriptions: () => Promise.resolve([]),
  getAgentConversations: () => Promise.resolve([]),
  getAgentConversationsWithPreview: () => Promise.resolve({ conversations: [] }),
  getAgentMessages: () => Promise.resolve([]),
  modelGetAll: () => Promise.resolve([]),

  getOpenAIKey: () => Promise.resolve(""),
  getAnthropicKey: () => Promise.resolve(""),
  getGeminiKey: () => Promise.resolve(""),
  getGroqKey: () => Promise.resolve(""),
  getMistralKey: () => Promise.resolve(""),
  getCustomTranscriptionKey: () => Promise.resolve(""),
  getCleanupCustomKey: () => Promise.resolve(""),
  getDictationKey: () => Promise.resolve("F8"),
  getActiveDictationKey: () => Promise.resolve("F8"),
  getAgentKey: () => Promise.resolve(""),
  getActivationMode: () => Promise.resolve("tap"),
  getDictionary: () => Promise.resolve([]),

  getPostMigrationState: () => Promise.resolve({ needed: false, completed: true }),
  getPendingMeetingNoteNavigation: () => Promise.resolve(null),
  checkSystemAudioAccess: () => Promise.resolve({ granted: false, canRequest: false }),

  openExternal: (url) => {
    if (url) window.open(url, "_blank", "noopener,noreferrer");
    return Promise.resolve();
  },
};

function genericPreviewValue(name) {
  if (name.startsWith("on")) return noop;
  if (name.startsWith("get")) return null;
  if (name.startsWith("is")) return false;
  if (name.startsWith("has")) return false;
  if (name.includes("Status")) return { available: false, running: false };
  if (name.includes("List") || name.includes("Search")) return [];
  if (name.startsWith("save") || name.startsWith("set") || name.startsWith("update")) return ok();
  return ok();
}

export function installVoiceShellBrowserPreviewMock() {
  if (typeof window === "undefined" || window.electronAPI) return;

  window.electronAPI = new Proxy(previewDefaults, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== "string") return undefined;
      if (prop.startsWith("on")) return noop;
      return (..._args) => Promise.resolve(genericPreviewValue(prop));
    },
  });
}
