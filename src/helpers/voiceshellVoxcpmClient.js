const { app } = require("electron");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const debugLogger = require("./debugLogger");
const tokenStore = require("./tokenStore");

const DEFAULT_TIMEOUT_MS = 120000;
const DEFAULT_ASR_FALLBACK_MODEL = "gpt-4o-mini-transcribe";
const DEFAULT_VOICESHELL_GATEWAY_URL = "http://43.155.169.66:8788";
let iconv = null;

function getIconv() {
  if (!iconv) {
    iconv = require("iconv-lite");
  }
  return iconv;
}

function envFlag(name, fallback = false) {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(raw).trim().toLowerCase());
}

function envNumber(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bufferFromAudio(audioBlob) {
  if (Buffer.isBuffer(audioBlob)) return audioBlob;
  if (ArrayBuffer.isView(audioBlob)) {
    return Buffer.from(audioBlob.buffer, audioBlob.byteOffset, audioBlob.byteLength);
  }
  if (audioBlob instanceof ArrayBuffer) return Buffer.from(audioBlob);
  if (typeof audioBlob === "string") return Buffer.from(audioBlob, "base64");
  if (audioBlob && audioBlob.buffer && typeof audioBlob.byteLength === "number") {
    return Buffer.from(audioBlob.buffer, audioBlob.byteOffset || 0, audioBlob.byteLength);
  }
  throw new Error(`Unsupported audio data type: ${typeof audioBlob}`);
}

function timestampForFile() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function trimSlashes(value) {
  return String(value || "").replace(/\/+$/, "");
}

function joinUrl(baseUrl, routePath) {
  const base = trimSlashes(baseUrl);
  const route = String(routePath || "").trim();
  if (!route) return base;
  return `${base}/${route.replace(/^\/+/, "")}`;
}

function stripHtml(text) {
  return String(text || "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeHtml(body) {
  return /^\s*(<!doctype\s+html|<html|<head|<body)\b/i.test(String(body || ""));
}

function bodyPreview(body, maxLength = 240) {
  const raw = String(body || "");
  if (!raw.trim()) return "";

  if (looksLikeHtml(raw)) {
    const title = raw.match(/<title[^>]*>(.*?)<\/title>/is)?.[1];
    const h1 = raw.match(/<h1[^>]*>(.*?)<\/h1>/is)?.[1];
    const htmlSummary = stripHtml(h1 || title || raw);
    return htmlSummary.length > maxLength ? `${htmlSummary.slice(0, maxLength)}...` : htmlSummary;
  }

  const compact = raw.replace(/\s+/g, " ").trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}...` : compact;
}

function describeHttpFailure(response, body, endpoint) {
  void endpoint;
  const status = response?.status || "unknown";
  const preview = bodyPreview(body);

  if (looksLikeHtml(body) && Number(status) === 404) {
    return "VoiceShell 语音服务暂时不可用，请稍后重试。";
  }

  if (Number(status) === 401 || Number(status) === 403) {
    return "请先输入内测码激活 VoiceShell。";
  }

  if (looksLikeHtml(body)) {
    return `VoiceShell 语音服务暂时不可用 (${status})：${preview || "HTML response"}`;
  }

  return `VoiceShell 语音服务请求失败 (${status})${preview ? `：${preview}` : ""}`;
}

function describeJsonFailure(body, endpoint) {
  const preview = bodyPreview(body);
  if (looksLikeHtml(body)) {
    return `VoiceShell 语音服务返回格式异常：${preview || endpoint || "HTML response"}`;
  }
  return `VoiceShell 语音服务返回格式异常${preview ? `：${preview}` : ""}`;
}

function describeNetworkFailure(error, endpoint) {
  if (error?.name === "AbortError") {
    return "VoiceShell 语音服务超时，请稍后重试。";
  }
  return error?.message || "VoiceShell remote request failed";
}

function openAiCompatibleTranscriptionEndpoint(baseUrl, routePath) {
  const base = trimSlashes(baseUrl);
  const route = String(routePath || "").trim();
  if (route) return joinUrl(base, route);
  if (/\/audio\/transcriptions\/?$/i.test(base)) return base;
  return `${base}/audio/transcriptions`;
}

function normalizeAsrFallbackProvider(value) {
  const normalized = String(value || "openai-compatible").trim().toLowerCase();
  if (["voiceshell", "voiceshell-gateway", "voiceshell-compatible", "gateway"].includes(normalized)) {
    return "voiceshell-compatible";
  }
  return "openai-compatible";
}

const MOJIBAKE_MARKER_RE =
  /浣|鏈|鍚|鐒|跺|悗|瀛|緭|鍑|璇|鏂|囧|瓧|鏄|槸|鍦|庐|€|兘|垪|倠|畝|撲|腑/g;
const COMMON_SIMPLIFIED_RE =
  /[的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题程展五果料象员位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别手角期根论运指几区强放决被干做必先回则任取据处队南给光门即保治北百热领海口东导器压志世金增阶思术极受联认六权收证改清美再采转更单风切打白速带安身车例真务具万每目至达走积示议声完类华名确才科张信节话整空况集传许步群石记需界越装影算低持音众书复容儿商非验连断深难近周素技备半办列习响约支般史感便团市克消构府称太准精值号率维划选标写存候查型眼按格易置派层片始专状识适圆住调局照参红细引听该价龙]/g;

function textQualityScore(text) {
  const replacementCount = (text.match(/�/g) || []).length;
  const markerCount = (text.match(MOJIBAKE_MARKER_RE) || []).length;
  const commonCount = (text.match(COMMON_SIMPLIFIED_RE) || []).length;
  return commonCount - markerCount * 3 - replacementCount * 6;
}

function repairUtf8DecodedAsGbk(text) {
  if (typeof text !== "string" || !text) return text;
  if (!MOJIBAKE_MARKER_RE.test(text) && !text.includes("�")) return text;
  MOJIBAKE_MARKER_RE.lastIndex = 0;

  try {
    const codec = getIconv();
    const repaired = codec
      .decode(codec.encode(text, "gb18030"), "utf8")
      .replace(/�+/g, "")
      .replace(/\?+$/g, "")
      .trim();
    if (repaired && textQualityScore(repaired) > textQualityScore(text) + 2) {
      return repaired;
    }
  } catch (error) {
    debugLogger.warn("VoiceShell ASR mojibake repair failed", { error: error.message });
  }
  return text;
}

class VoiceShellVoxcpmClient {
  constructor(options = {}) {
    this.options = options;
  }

  getConfig() {
    const baseUrl =
      process.env.VOICESHELL_VOXCPM_SERVER ||
      process.env.VOICESHELL_GPU_SERVER ||
      DEFAULT_VOICESHELL_GATEWAY_URL;
    const token = tokenStore.get() || process.env.VOICESHELL_VOXCPM_TOKEN || process.env.VOICESHELL_API_TOKEN || "";
    const fallbackBaseUrl =
      process.env.VOICESHELL_REMOTE_ASR_FALLBACK_SERVER ||
      process.env.VOICESHELL_ASR_API_FALLBACK_SERVER ||
      "";
    const fallbackToken =
      process.env.VOICESHELL_REMOTE_ASR_FALLBACK_TOKEN ||
      process.env.VOICESHELL_ASR_API_FALLBACK_TOKEN ||
      process.env.VOICESHELL_REMOTE_ASR_API_TOKEN ||
      "";
    const bridgeScript =
      process.env.VOICESHELL_VOXCPM_BRIDGE ||
      path.join(this.options.appRoot || process.cwd(), "tools", "voiceshell_voxcpm_bridge.py");
    const play = envFlag("VOICESHELL_VOXCPM_PLAY", false);
    return {
      enabled: envFlag("VOICESHELL_VOXCPM_ENABLED", true),
      remoteAsrEnabled: envFlag("VOICESHELL_REMOTE_ASR_ENABLED", true),
      remoteAsrStreamingEnabled: envFlag("VOICESHELL_REMOTE_ASR_STREAMING", true),
      baseUrl: trimSlashes(baseUrl),
      hasToken: !!token,
      token,
      remoteAsrFallbackEnabled:
        envFlag("VOICESHELL_REMOTE_ASR_FALLBACK_ENABLED", false) ||
        envFlag("VOICESHELL_ASR_API_FALLBACK_ENABLED", false),
      asrFallbackProvider: normalizeAsrFallbackProvider(
        process.env.VOICESHELL_REMOTE_ASR_FALLBACK_PROVIDER ||
          process.env.VOICESHELL_ASR_API_FALLBACK_PROVIDER
      ),
      asrFallbackBaseUrl: trimSlashes(fallbackBaseUrl),
      asrFallbackPath:
        process.env.VOICESHELL_REMOTE_ASR_FALLBACK_PATH ||
        process.env.VOICESHELL_ASR_API_FALLBACK_PATH ||
        "",
      asrFallbackToken: fallbackToken,
      asrFallbackModel:
        process.env.VOICESHELL_REMOTE_ASR_FALLBACK_MODEL ||
        process.env.VOICESHELL_ASR_API_FALLBACK_MODEL ||
        DEFAULT_ASR_FALLBACK_MODEL,
      play,
      bridgeMode: process.env.VOICESHELL_VOXCPM_BRIDGE_MODE || (play ? "python" : "http"),
      python: process.env.VOICESHELL_VOXCPM_PYTHON || "python",
      bridgeScript,
      outputs: process.env.VOICESHELL_VOXCPM_OUTPUTS || "",
      timeoutMs: envNumber("VOICESHELL_VOXCPM_TIMEOUT_MS", DEFAULT_TIMEOUT_MS),
      referenceWavPath: process.env.VOICESHELL_VOXCPM_REFERENCE_WAV_PATH || "",
      promptWavPath: process.env.VOICESHELL_VOXCPM_PROMPT_WAV_PATH || "",
      promptText: process.env.VOICESHELL_VOXCPM_PROMPT_TEXT || "",
      cfgValue: envNumber("VOICESHELL_VOXCPM_CFG_VALUE", 2.0),
      inferenceTimesteps: envNumber("VOICESHELL_VOXCPM_INFERENCE_TIMESTEPS", 10),
      normalize: envFlag("VOICESHELL_VOXCPM_NORMALIZE", false),
      retryBadcase: envFlag("VOICESHELL_VOXCPM_RETRY_BADCASE", false),
      asrLanguage: process.env.VOICESHELL_REMOTE_ASR_LANGUAGE || "zh",
      asrVadFilter: envFlag("VOICESHELL_REMOTE_ASR_VAD_FILTER", true),
      asrBeamSize: envNumber("VOICESHELL_REMOTE_ASR_BEAM_SIZE", 5),
    };
  }

  getPublicConfig() {
    const config = this.getConfig();
    return {
      enabled: config.enabled,
      remoteAsrEnabled: config.remoteAsrEnabled,
      remoteAsrStreamingEnabled: config.remoteAsrStreamingEnabled,
      remoteAsrFallbackEnabled: config.remoteAsrFallbackEnabled,
      asrFallbackProvider: config.asrFallbackProvider,
      hasAsrFallbackBaseUrl: !!config.asrFallbackBaseUrl,
      hasAsrFallbackToken: !!config.asrFallbackToken,
      asrFallbackModel: config.asrFallbackModel,
      baseUrl: config.baseUrl,
      hasToken: config.hasToken,
      play: config.play,
      bridgeMode: config.bridgeMode,
      outputs: config.outputs,
      timeoutMs: config.timeoutMs,
      hasReferenceWavPath: !!config.referenceWavPath,
      hasPrompt: !!(config.promptWavPath && config.promptText),
    };
  }

  outputDir() {
    return ensureDir(path.join(app.getPath("userData"), "voiceshell", "voxcpm"));
  }

  buildPayload(text, overrides = {}) {
    const config = this.getConfig();
    const payload = {
      text,
      cfg_value: overrides.cfgValue ?? config.cfgValue,
      inference_timesteps: overrides.inferenceTimesteps ?? config.inferenceTimesteps,
      normalize: overrides.normalize ?? config.normalize,
      retry_badcase: overrides.retryBadcase ?? config.retryBadcase,
    };
    const referenceWavPath = overrides.referenceWavPath ?? config.referenceWavPath;
    const promptWavPath = overrides.promptWavPath ?? config.promptWavPath;
    const promptText = overrides.promptText ?? config.promptText;
    if (referenceWavPath) payload.reference_wav_path = referenceWavPath;
    if (promptWavPath && promptText) {
      payload.prompt_wav_path = promptWavPath;
      payload.prompt_text = promptText;
    }
    return payload;
  }

  requestHeaders(config) {
    const headers = { "Content-Type": "application/json" };
    if (config.token) headers.Authorization = `Bearer ${config.token}`;
    return headers;
  }

  authHeaders(config) {
    return config.token ? { Authorization: `Bearer ${config.token}` } : {};
  }

  fallbackAuthHeaders(config) {
    return config.asrFallbackToken ? { Authorization: `Bearer ${config.asrFallbackToken}` } : {};
  }

  isFallbackAsrConfigured(config = this.getConfig()) {
    return !!(
      config.remoteAsrFallbackEnabled &&
      config.asrFallbackBaseUrl &&
      (config.asrFallbackToken || config.asrFallbackProvider === "voiceshell-compatible")
    );
  }

  canTranscribe(config = this.getConfig()) {
    return !!(config.remoteAsrEnabled && (config.baseUrl || this.isFallbackAsrConfigured(config)));
  }

  async health() {
    const config = this.getConfig();
    if (!config.baseUrl) return { success: false, error: "VoiceShell 服务暂时不可用" };
    const endpoint = `${config.baseUrl}/health`;
    const response = await fetch(endpoint, {
      method: "GET",
      headers: this.requestHeaders(config),
    });
    const body = await response.text();
    if (!response.ok) {
      return {
        success: false,
        status: response.status,
        error: describeHttpFailure(response, body, endpoint),
        body,
        bodyPreview: bodyPreview(body),
      };
    }
    try {
      return { success: true, status: response.status, data: JSON.parse(body) };
    } catch {
      return { success: true, status: response.status, body, bodyPreview: bodyPreview(body) };
    }
  }

  async synthesize(payload = {}) {
    const text = String(payload.text || "").trim();
    const config = this.getConfig();
    if (!text) return { success: false, error: "No text to synthesize" };
    if (!config.enabled) return { success: true, skipped: true, reason: "disabled" };
    if (!config.baseUrl) return { success: false, error: "VoiceShell 服务暂时不可用" };

    if (config.bridgeMode === "python") {
      return this.synthesizeViaPython(text, payload, config);
    }
    return this.synthesizeViaHttp(text, payload, config);
  }

  async transcribe(audioBlob, options = {}) {
    const config = this.getConfig();
    if (!config.remoteAsrEnabled) return { success: true, skipped: true, reason: "disabled" };
    if (config.baseUrl && !config.hasToken) {
      return {
        success: false,
        error: "请先输入内测码激活 VoiceShell。",
        code: "VOICESHELL_NOT_ACTIVATED",
      };
    }
    if (!this.canTranscribe(config)) {
      return { success: false, error: "VoiceShell 语音服务暂时不可用" };
    }

    const audioBuffer = bufferFromAudio(audioBlob);
    if (!audioBuffer.length) return { success: false, message: "No audio detected" };

    if (config.baseUrl) {
      const primaryResult = await this.transcribeViaVoiceShellGateway(audioBuffer, options, config);
      if (primaryResult.success || primaryResult.skipped || primaryResult.message === "No audio detected") {
        return primaryResult;
      }
      if (!this.isFallbackAsrConfigured(config)) {
        return primaryResult;
      }
      debugLogger.warn("VoiceShell primary ASR failed; trying fallback API", {
        error: primaryResult.error || primaryResult.message || primaryResult.body,
        status: primaryResult.status,
        provider: config.asrFallbackProvider,
      });
      const fallbackResult = await this.transcribeViaAsrFallback(audioBuffer, options, config);
      return {
        ...fallbackResult,
        primaryError: primaryResult.error || primaryResult.message || primaryResult.body,
        primaryStatus: primaryResult.status,
      };
    }

    return this.transcribeViaAsrFallback(audioBuffer, options, config);
  }

  async transcribeViaVoiceShellGateway(audioBuffer, options = {}, config = this.getConfig(), overrides = {}) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    const language = options.language || config.asrLanguage;
    const initialPrompt = options.initialPrompt || "";
    const audioFormat = String(options.audioFormat || "audio/webm");
    const extension = audioFormat.includes("wav")
      ? "wav"
      : audioFormat.includes("mp3")
        ? "mp3"
        : audioFormat.includes("ogg")
          ? "ogg"
          : "webm";

    try {
      const formData = new FormData();
      formData.append("audio", new Blob([audioBuffer], { type: audioFormat }), `audio.${extension}`);
      if (language) formData.append("language", language);
      if (initialPrompt) formData.append("initial_prompt", initialPrompt);
      formData.append("vad_filter", String(options.vadFilter ?? config.asrVadFilter));
      formData.append("beam_size", String(options.beamSize ?? config.asrBeamSize));

      const baseUrl = overrides.baseUrl || config.baseUrl;
      const routePath = overrides.routePath || "/asr";
      const endpoint = joinUrl(baseUrl, routePath);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: overrides.headers || this.authHeaders(config),
        body: formData,
        signal: controller.signal,
      });
      const body = await response.text();
      if (!response.ok) {
        return {
          success: false,
          status: response.status,
          error: describeHttpFailure(response, body, endpoint),
          body,
          bodyPreview: bodyPreview(body),
        };
      }

      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return {
          success: false,
          status: response.status,
          error: describeJsonFailure(body, endpoint),
          body,
          bodyPreview: bodyPreview(body),
        };
      }
      const text = repairUtf8DecodedAsGbk(String(data.text || "").trim());
      if (!text) return { success: false, message: "No audio detected", data };
      return {
        success: true,
        source: overrides.source || "voiceshell-asr",
        text,
        language: data.language,
        duration: data.duration,
        segments: data.segments,
        elapsedMs: Date.now() - started,
        serverElapsedSec: data.elapsed_sec,
      };
    } catch (error) {
      const endpoint = joinUrl(overrides.baseUrl || config.baseUrl, overrides.routePath || "/asr");
      const message = describeNetworkFailure(error, endpoint);
      debugLogger.warn("VoiceShell remote ASR failed", { error: message });
      return { success: false, error: message };
    } finally {
      clearTimeout(timer);
    }
  }

  async transcribeViaAsrFallback(audioBuffer, options = {}, config = this.getConfig()) {
    if (!this.isFallbackAsrConfigured(config)) {
      return { success: false, error: "VoiceShell ASR fallback API is not configured" };
    }

    if (config.asrFallbackProvider === "voiceshell-compatible") {
      return this.transcribeViaVoiceShellGateway(audioBuffer, options, config, {
        baseUrl: config.asrFallbackBaseUrl,
        routePath: config.asrFallbackPath || "/asr",
        headers: config.asrFallbackToken
          ? { Authorization: `Bearer ${config.asrFallbackToken}` }
          : {},
        source: "voiceshell-asr-fallback",
      });
    }

    return this.transcribeViaOpenAiCompatibleFallback(audioBuffer, options, config);
  }

  async transcribeViaOpenAiCompatibleFallback(audioBuffer, options = {}, config = this.getConfig()) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    const language = options.language || config.asrLanguage;
    const initialPrompt = options.initialPrompt || "";
    const audioFormat = String(options.audioFormat || "audio/webm");
    const extension = audioFormat.includes("wav")
      ? "wav"
      : audioFormat.includes("mp3")
        ? "mp3"
        : audioFormat.includes("ogg")
          ? "ogg"
          : "webm";

    try {
      const formData = new FormData();
      formData.append("file", new Blob([audioBuffer], { type: audioFormat }), `audio.${extension}`);
      formData.append("model", options.fallbackModel || config.asrFallbackModel);
      if (language) formData.append("language", language);
      if (initialPrompt) formData.append("prompt", initialPrompt);
      formData.append("response_format", "json");

      const endpoint = openAiCompatibleTranscriptionEndpoint(
        config.asrFallbackBaseUrl,
        config.asrFallbackPath
      );
      const response = await fetch(endpoint, {
        method: "POST",
        headers: this.fallbackAuthHeaders(config),
        body: formData,
        signal: controller.signal,
      });
      const body = await response.text();
      if (!response.ok) {
        return {
          success: false,
          status: response.status,
          error: describeHttpFailure(response, body, endpoint),
          body,
          bodyPreview: bodyPreview(body),
        };
      }

      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return {
          success: false,
          status: response.status,
          error: describeJsonFailure(body, endpoint),
          body,
          bodyPreview: bodyPreview(body),
        };
      }
      const text = repairUtf8DecodedAsGbk(String(data.text || "").trim());
      if (!text) return { success: false, message: "No audio detected", data };
      return {
        success: true,
        source: "voiceshell-asr-api-fallback",
        provider: "openai-compatible",
        model: config.asrFallbackModel,
        text,
        language: data.language || language,
        duration: data.duration,
        elapsedMs: Date.now() - started,
      };
    } catch (error) {
      const endpoint = openAiCompatibleTranscriptionEndpoint(
        config.asrFallbackBaseUrl,
        config.asrFallbackPath
      );
      const message = describeNetworkFailure(error, endpoint);
      debugLogger.warn("VoiceShell ASR fallback API failed", { error: message });
      return { success: false, error: message };
    } finally {
      clearTimeout(timer);
    }
  }

  async synthesizeViaHttp(text, overrides, config) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetch(`${config.baseUrl}/tts`, {
        method: "POST",
        headers: this.requestHeaders(config),
        body: JSON.stringify(this.buildPayload(text, overrides)),
        signal: controller.signal,
      });
      const arrayBuffer = await response.arrayBuffer();
      if (!response.ok) {
        const body = Buffer.from(arrayBuffer).toString("utf8");
        return { success: false, status: response.status, body };
      }
      const wavPath = path.join(this.outputDir(), `voxcpm_${timestampForFile()}.wav`);
      fs.writeFileSync(wavPath, Buffer.from(arrayBuffer));
      return {
        success: true,
        mode: "http",
        text,
        wavPath,
        elapsedMs: Date.now() - started,
        serverElapsedSec: response.headers.get("x-voiceshell-elapsed-sec"),
        sampleRate: response.headers.get("x-voiceshell-sample-rate"),
      };
    } catch (error) {
      debugLogger.warn("VoiceShell VoxCPM HTTP synthesis failed", { error: error.message });
      return { success: false, error: error.message };
    } finally {
      clearTimeout(timer);
    }
  }

  async synthesizeViaPython(text, overrides, config) {
    const wavPath = path.join(this.outputDir(), `voxcpm_${timestampForFile()}.wav`);
    const args = [
      config.bridgeScript,
      "speak",
      "--server",
      config.baseUrl,
      "--text",
      text,
      "--wav-out",
      wavPath,
      "--timeout",
      String(Math.ceil(config.timeoutMs / 1000)),
      "--cfg-value",
      String(overrides.cfgValue ?? config.cfgValue),
      "--inference-timesteps",
      String(overrides.inferenceTimesteps ?? config.inferenceTimesteps),
    ];
    if (config.token) args.push("--api-token", config.token);
    if (config.outputs) args.push("--outputs", config.outputs);
    if (overrides.referenceWavPath || config.referenceWavPath) {
      args.push("--reference-wav-path", overrides.referenceWavPath || config.referenceWavPath);
    }
    if ((overrides.promptWavPath || config.promptWavPath) && (overrides.promptText || config.promptText)) {
      args.push("--prompt-wav-path", overrides.promptWavPath || config.promptWavPath);
      args.push("--prompt-text", overrides.promptText || config.promptText);
    }
    if (overrides.normalize ?? config.normalize) args.push("--normalize");
    if (overrides.retryBadcase ?? config.retryBadcase) args.push("--retry-badcase");
    if (!config.play) args.push("--no-play");

    return new Promise((resolve) => {
      const started = Date.now();
      const child = spawn(config.python, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill();
      }, config.timeoutMs + 5000);
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ success: false, mode: "python", error: error.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          resolve({ success: false, mode: "python", code, error: stderr.trim() || stdout.trim() });
          return;
        }
        try {
          const data = JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).pop() || "{}");
          resolve({ success: true, mode: "python", elapsedMs: Date.now() - started, ...data });
        } catch {
          resolve({ success: true, mode: "python", text, wavPath, elapsedMs: Date.now() - started });
        }
      });
    });
  }
}

module.exports = VoiceShellVoxcpmClient;
module.exports.repairUtf8DecodedAsGbk = repairUtf8DecodedAsGbk;
