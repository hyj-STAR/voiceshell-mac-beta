const debugLogger = require("./debugLogger");

const CONNECT_TIMEOUT_MS = 15000;
const FINAL_TIMEOUT_MS = 60000;
const COLD_START_BUFFER_MAX = 3 * 16000 * 2;
let WebSocketCtor = null;

function getWebSocketCtor() {
  if (!WebSocketCtor) {
    WebSocketCtor = require("ws");
  }
  return WebSocketCtor;
}

function repairUtf8DecodedAsGbk(text) {
  // Keep streaming startup independent from the heavier VoxCPM HTTP client.
  // The batch client still applies full mojibake repair; streaming can safely
  // pass through normal Chinese/English text here.
  return text;
}

function buildWsUrl(baseUrl, token) {
  const normalized = String(baseUrl || "").replace(/\/+$/, "");
  if (!normalized) throw new Error("VoiceShell 服务暂时不可用");
  const wsBase = normalized.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
  const url = new URL(`${wsBase}/asr/ws`);
  if (token) {
    url.searchParams.set("token", token);
  }
  return url.toString();
}

function readableWebSocketError(error) {
  const message = error?.message || "VoiceShell ASR WebSocket error";
  if (/missing authorization|invalid token|authorization/i.test(message)) {
    const err = new Error("请先重新激活 VoiceShell 内测权限。");
    err.code = "VOICESHELL_NOT_ACTIVATED";
    return err;
  }
  const responseMatch = message.match(/Unexpected server response:\s*(\d+)/i);
  if (responseMatch) {
    const status = Number(responseMatch[1]);
    if (status === 404) {
      return new Error("VoiceShell 流式语音服务暂时不可用，请稍后重试。");
    }
    if (status === 403) {
      const err = new Error("请先重新激活 VoiceShell 内测权限。");
      err.code = "VOICESHELL_NOT_ACTIVATED";
      return err;
    }
    return new Error(`VoiceShell 流式语音服务连接失败：HTTP ${status}`);
  }
  return error instanceof Error ? error : new Error(message);
}

function readableCloseError(code, reason) {
  const reasonText = reason?.toString?.().trim();
  if (code === 1006) {
    return new Error("VoiceShell 流式语音服务连接中断，请稍后重试。");
  }
  return new Error(
    `VoiceShell ASR WebSocket closed before ready (code: ${code}${reasonText ? `, reason: ${reasonText}` : ""})`
  );
}

class VoiceShellStreamingAsr {
  constructor() {
    this.ws = null;
    this.isConnected = false;
    this.isConnecting = false;
    this.isDisconnecting = false;
    this.audioBytesSent = 0;
    this.finalText = "";
    this.language = "zh";
    this.currentModel = "voiceshell-faster-whisper";
    this.onPartialTranscript = null;
    this.onFinalTranscript = null;
    this.onError = null;
    this.onSessionEnd = null;
    this.pendingResolve = null;
    this.pendingReject = null;
    this.finalResolve = null;
    this.finalReject = null;
    this.connectionTimeout = null;
    this.finalTimeout = null;
    this.finalizeSent = false;
    this.coldStartBuffer = [];
    this.coldStartBufferSize = 0;
  }

  async connect(options = {}) {
    const {
      baseUrl,
      token,
      sampleRate = 16000,
      language = "zh",
      initialPrompt = "",
      vadFilter = true,
      beamSize = 5,
    } = options;

    if (this.isConnected || this.isConnecting) return;

    this.isConnecting = true;
    this.isDisconnecting = false;
    this.finalizeSent = false;
    this.audioBytesSent = 0;
    this.finalText = "";
    this.language = language || "zh";
    this.coldStartBuffer = [];
    this.coldStartBufferSize = 0;

    const url = buildWsUrl(baseUrl, token);
    debugLogger.debug("VoiceShell ASR WebSocket connecting", {
      url: url.replace(/token=[^&]+/g, "token=***"),
      language: this.language,
    });

    return new Promise((resolve, reject) => {
      this.pendingResolve = resolve;
      this.pendingReject = reject;

      this.connectionTimeout = setTimeout(() => {
        this.isConnecting = false;
        this.cleanup();
        reject(new Error("VoiceShell ASR WebSocket connection timeout"));
      }, CONNECT_TIMEOUT_MS);

      const WebSocket = getWebSocketCtor();
      this.ws = new WebSocket(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });

      this.ws.on("open", () => {
        this.sendJson({
          type: "start",
          sample_rate: sampleRate,
          language: this.language,
          initial_prompt: initialPrompt,
          vad_filter: vadFilter,
          beam_size: beamSize,
        });
        this.flushColdStartBuffer();
      });

      this.ws.on("message", (data) => this.handleMessage(data));
      this.ws.on("error", (error) => this.handleError(error));
      this.ws.on("close", (code, reason) => {
        const wasConnected = this.isConnected;
        debugLogger.debug("VoiceShell ASR WebSocket closed", {
          code,
          reason: reason?.toString(),
          wasConnected,
          textLength: this.finalText.length,
        });
        if (this.pendingReject) {
          this.pendingReject(readableCloseError(code, reason));
        }
        if (this.finalResolve) this.finalResolve({ text: this.finalText });
        this.cleanup();
        if (wasConnected && !this.isDisconnecting) {
          this.onSessionEnd?.({ text: this.finalText });
        }
      });
    });
  }

  handleMessage(data) {
    try {
      const event = JSON.parse(data.toString("utf8"));
      if (event.type === "ready") {
        this.isConnected = true;
        this.isConnecting = false;
        clearTimeout(this.connectionTimeout);
        this.pendingResolve?.();
        this.pendingResolve = null;
        this.pendingReject = null;
        this.flushColdStartBuffer();
        return;
      }

      if (event.type === "partial") {
        const text = repairUtf8DecodedAsGbk(String(event.text || "").trim());
        if (text) {
          this.onPartialTranscript?.(text, {
            ...event,
            text,
            stableText: repairUtf8DecodedAsGbk(String(event.stable_text || event.stableText || "").trim()),
            unstableText: repairUtf8DecodedAsGbk(String(event.unstable_text || event.unstableText || "").trim()),
          });
        }
        return;
      }

      if (event.type === "final") {
        const text = repairUtf8DecodedAsGbk(String(event.text || "").trim());
        this.finalText = text;
        if (text) this.onFinalTranscript?.(text);
        this.finalResolve?.({
          text,
          language: event.language,
          duration: event.duration,
          elapsedSec: event.elapsed_sec,
          audioBytesSent: this.audioBytesSent,
          model: this.currentModel,
        });
        this.finalResolve = null;
        this.finalReject = null;
        clearTimeout(this.finalTimeout);
        return;
      }

      if (event.type === "error") {
        const error = new Error(event.message || event.error || "VoiceShell ASR WebSocket error");
        this.handleError(error);
      }
    } catch (error) {
      debugLogger.error("VoiceShell ASR WebSocket message parse error", { error: error.message });
    }
  }

  handleError(error) {
    const readableError = readableWebSocketError(error);
    debugLogger.error("VoiceShell ASR WebSocket error", { error: readableError.message });
    this.pendingReject?.(readableError);
    this.finalReject?.(readableError);
    this.pendingResolve = null;
    this.pendingReject = null;
    this.finalResolve = null;
    this.finalReject = null;
    this.onError?.(readableError);
  }

  sendJson(payload) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  flushColdStartBuffer() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.coldStartBuffer.length === 0) {
      return;
    }
    for (const chunk of this.coldStartBuffer) {
      this.ws.send(chunk);
      this.audioBytesSent += chunk.length;
    }
    debugLogger.debug("VoiceShell ASR flushed cold-start buffer", {
      chunks: this.coldStartBuffer.length,
      bytes: this.coldStartBufferSize,
    });
    this.coldStartBuffer = [];
    this.coldStartBufferSize = 0;
  }

  sendAudio(pcmBuffer) {
    const buffer = Buffer.from(pcmBuffer);
    if (!buffer.length) return false;

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      if (this.coldStartBufferSize < COLD_START_BUFFER_MAX) {
        this.coldStartBuffer.push(buffer);
        this.coldStartBufferSize += buffer.length;
      }
      return false;
    }

    this.flushColdStartBuffer();
    this.ws.send(buffer);
    this.audioBytesSent += buffer.length;
    return true;
  }

  finalize() {
    if (this.finalizeSent) return;
    this.finalizeSent = true;
    this.sendJson({ type: "end" });
  }

  async disconnect(closeStream = true) {
    this.isDisconnecting = true;
    if (!this.ws) return { text: this.finalText, audioBytesSent: this.audioBytesSent };

    const result = await new Promise((resolve, reject) => {
      this.finalResolve = resolve;
      this.finalReject = reject;
      this.finalTimeout = setTimeout(() => {
        debugLogger.debug("VoiceShell ASR final timeout, using accumulated text", {
          textLength: this.finalText.length,
          audioBytesSent: this.audioBytesSent,
        });
        resolve({ text: this.finalText, audioBytesSent: this.audioBytesSent });
      }, FINAL_TIMEOUT_MS);
      this.finalize();
    }).catch((error) => {
      this.onError?.(error);
      return { text: this.finalText, error: error.message, audioBytesSent: this.audioBytesSent };
    });

    if (closeStream && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
    this.cleanup();
    return {
      text: result?.text || this.finalText,
      audioBytesSent: this.audioBytesSent,
      model: this.currentModel,
      language: result?.language || this.language,
      duration: result?.duration,
      elapsedSec: result?.elapsedSec,
    };
  }

  getStatus() {
    return {
      isConnected: this.isConnected,
      isConnecting: this.isConnecting,
      audioBytesSent: this.audioBytesSent,
      textLength: this.finalText.length,
      readyState: this.ws?.readyState ?? null,
    };
  }

  cleanup() {
    clearTimeout(this.connectionTimeout);
    clearTimeout(this.finalTimeout);
    this.isConnected = false;
    this.isConnecting = false;
    this.isDisconnecting = false;
    this.pendingResolve = null;
    this.pendingReject = null;
    this.finalResolve = null;
    this.finalReject = null;
    this.ws = null;
  }
}

module.exports = VoiceShellStreamingAsr;
