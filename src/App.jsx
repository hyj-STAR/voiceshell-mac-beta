import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import "./index.css";
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  MessageSquare,
  Mic2,
  PlugZap,
  Power,
  Volume2,
  X,
} from "lucide-react";
import { useToast } from "./components/ui/useToast";
import { LoadingDots } from "./components/ui/LoadingDots";
import { useHotkey } from "./hooks/useHotkey";
import { formatHotkeyLabel } from "./utils/hotkeys";
import { useWindowDrag } from "./hooks/useWindowDrag";
import { useAudioRecording } from "./hooks/useAudioRecording";
import { useSettingsStore } from "./stores/settingsStore";
import voiceShellMark from "./assets/voiceshell_mark_tight.png";

const VOICESHELL_HARDWARE_RE = /(ts\s*one\s*tip|twins?\s*1\s*tip|one\s*tip)/i;
const BLUETOOTH_INPUT_RE =
  /(ts\s*one|twins?|one\s*tip|bluetooth|hands-free|headset|earbuds|qcy|skyted|蓝牙|耳机)/i;

function displayInputName(label) {
  const value = String(label || "")
    .replace(/\uFFFD+/g, "")
    .replace(/[^\x20-\x7E\u4e00-\u9fa5（）()：:\-_\s]/g, "")
    .trim();
  if (VOICESHELL_HARDWARE_RE.test(value)) return "TS One Tip";
  return value;
}

// Voice Wave Animation Component (for processing state)
const VoiceWaveIndicator = ({ isListening }) => {
  return (
    <div className="flex items-center justify-center gap-0.5">
      {[...Array(4)].map((_, i) => (
        <div
          key={i}
          className={`w-0.5 bg-white rounded-full transition-[height] duration-150 ${
            isListening ? "animate-pulse h-4" : "h-2"
          }`}
          style={{
            animationDelay: isListening ? `${i * 0.1}s` : "0s",
            animationDuration: isListening ? `${0.6 + i * 0.1}s` : "0s",
          }}
        />
      ))}
    </div>
  );
};

// Tooltip Component
const Tooltip = ({ children, content, emoji, align = "center" }) => {
  const [isVisible, setIsVisible] = useState(false);

  const alignClass =
    align === "right" ? "right-0" : align === "left" ? "left-0" : "left-1/2 -translate-x-1/2";

  const arrowClass =
    align === "right" ? "right-3" : align === "left" ? "left-3" : "left-1/2 -translate-x-1/2";

  return (
    <div className="relative inline-block">
      <div onMouseEnter={() => setIsVisible(true)} onMouseLeave={() => setIsVisible(false)}>
        {children}
      </div>
      {isVisible && content && (
        <div
          className={`absolute bottom-full ${alignClass} mb-2 px-1.5 py-1 text-[10px] text-popover-foreground bg-popover border border-border rounded-md z-10 shadow-lg transition-opacity duration-150 whitespace-nowrap`}
        >
          {emoji && <span className="mr-1">{emoji}</span>}
          {content}
          <div
            className={`absolute top-full ${arrowClass} w-0 h-0 border-l-2 border-r-2 border-t-2 border-transparent border-t-popover`}
          ></div>
        </div>
      )}
    </div>
  );
};

export default function App() {
  const [isHovered, setIsHovered] = useState(false);
  const [isCommandMenuOpen, setIsCommandMenuOpen] = useState(false);
  const commandMenuRef = useRef(null);
  const buttonRef = useRef(null);
  const hoverOpenTimerRef = useRef(null);
  const hoverCloseTimerRef = useRef(null);
  const { toast, dismiss, toastCount } = useToast();
  const { t } = useTranslation();
  const { hotkey } = useHotkey();
  const { isDragging, handleMouseDown, handleMouseUp } = useWindowDrag();

  const [dragStartPos, setDragStartPos] = useState(null);
  const [hasDragged, setHasDragged] = useState(false);
  const [voiceShellService, setVoiceShellService] = useState({
    hasToken: false,
    online: false,
    gpuOnline: false,
    streamingEnabled: false,
    serverUrl: "",
  });
  const [inputDeviceStatus, setInputDeviceStatus] = useState({
    hasVoiceShellHardware: false,
    hasBluetoothInput: false,
    hardwarePaired: false,
    hardwareInputReady: false,
    label: "检测输入",
    detail: "",
  });
  const voiceShellServiceLabel = !voiceShellService.hasToken
    ? "未激活"
    : voiceShellService.online
      ? "服务在线"
      : "服务检查中";

  // Floating icon auto-hide setting (read from store, synced via IPC)
  const floatingIconAutoHide = useSettingsStore((s) => s.floatingIconAutoHide);
  const panelStartPosition = useSettingsStore((s) => s.panelStartPosition);
  const voiceShellInteractionMode = useSettingsStore((s) => s.voiceShellInteractionMode);
  const setVoiceShellInteractionMode = useSettingsStore((s) => s.setVoiceShellInteractionMode);
  const prevAutoHideRef = useRef(floatingIconAutoHide);

  useEffect(() => {
    let cancelled = false;
    async function refreshVoiceShellService() {
      if (!isCommandMenuOpen) return;
      try {
        const [config, token, health] = await Promise.all([
          window.electronAPI?.voiceshellVoxcpmConfig?.(),
          window.electronAPI?.authGetToken?.(),
          window.electronAPI?.voiceshellVoxcpmHealth?.().catch(() => null),
        ]);
        if (cancelled) return;
        const healthData = health?.data || health || {};
        setVoiceShellService({
          hasToken: !!token,
          online: !!(health?.success || healthData.ok || healthData.db_ok),
          gpuOnline: !!healthData.upstream_ok,
          streamingEnabled: !!config?.remoteAsrStreamingEnabled,
          serverUrl: config?.baseUrl || "",
        });
      } catch {
        if (!cancelled) {
          setVoiceShellService((current) => ({ ...current, online: false }));
        }
      }
    }
    refreshVoiceShellService();
    return () => {
      cancelled = true;
    };
  }, [isCommandMenuOpen]);

  useEffect(() => {
    let cancelled = false;
    async function refreshInputDeviceStatus() {
      if (!isCommandMenuOpen) return;
      try {
        const systemHardware = await window.electronAPI?.voiceshellHardwareStatus?.().catch(() => null);
        if (!navigator.mediaDevices?.enumerateDevices) {
          if (!cancelled) {
            setInputDeviceStatus({
              hasVoiceShellHardware: !!systemHardware?.paired,
              hasBluetoothInput: !!systemHardware?.paired,
              hardwarePaired: !!systemHardware?.paired,
              hardwareInputReady: !!systemHardware?.audioInputReady,
              label: systemHardware?.label || "检测不可用",
              detail: systemHardware?.detail || "当前环境没有暴露麦克风列表",
            });
          }
          return;
        }
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        const inputs = devices.filter((device) => device.kind === "audioinput");
        const namedInputs = inputs.filter((device) => device.label);
        const hardware = namedInputs.find((device) => VOICESHELL_HARDWARE_RE.test(device.label));
        const bluetooth =
          hardware || namedInputs.find((device) => BLUETOOTH_INPUT_RE.test(device.label));
        const fallback = namedInputs[0];
        const systemLabel =
          systemHardware?.paired || systemHardware?.audioEndpointPresent ? systemHardware.label : "";
        const systemDetail =
          systemHardware?.paired || systemHardware?.audioEndpointPresent ? systemHardware.detail : "";
        setInputDeviceStatus({
          hasVoiceShellHardware: !!hardware || !!systemHardware?.paired,
          hasBluetoothInput: !!bluetooth || !!systemHardware?.paired,
          hardwarePaired: !!systemHardware?.paired,
          hardwareInputReady: !!hardware || !!systemHardware?.audioInputReady,
          label: hardware
            ? "TS One Tip"
            : systemLabel
              ? systemLabel
              : bluetooth
              ? "蓝牙输入"
              : inputs.length
                ? "系统麦克风"
                : "无麦克风",
          detail:
            hardware
              ? "TS One Tip 麦克风输入"
              : systemDetail ||
                displayInputName(bluetooth?.label) ||
                displayInputName(fallback?.label) ||
                (inputs.length ? `${inputs.length} 个输入设备` : "请先连接设备"),
        });
      } catch {
        if (!cancelled) {
          setInputDeviceStatus({
            hasVoiceShellHardware: false,
            hasBluetoothInput: false,
            hardwarePaired: false,
            hardwareInputReady: false,
            label: "检测失败",
            detail: "检查麦克风权限",
          });
        }
      }
    }
    refreshInputDeviceStatus();
    return () => {
      cancelled = true;
    };
  }, [isCommandMenuOpen]);

  const setWindowInteractivity = React.useCallback((shouldCapture) => {
    window.electronAPI?.setMainWindowInteractivity?.(shouldCapture);
  }, []);

  useEffect(() => {
    setWindowInteractivity(false);
    return () => setWindowInteractivity(false);
  }, [setWindowInteractivity]);

  const clearHoverTimers = React.useCallback(() => {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearHoverTimers, [clearHoverTimers]);

  const handleShellMouseEnter = React.useCallback(() => {
    setIsHovered(true);
    setWindowInteractivity(true);
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, [setWindowInteractivity]);

  const handleShellMouseLeave = React.useCallback(() => {
    setIsHovered(false);
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (!isCommandMenuOpen && toastCount === 0) {
      setWindowInteractivity(false);
    }
  }, [isCommandMenuOpen, toastCount, setWindowInteractivity]);

  useEffect(() => {
    const unsubscribeFallback = window.electronAPI?.onHotkeyFallbackUsed?.((data) => {
      toast({
        title: t("app.toasts.hotkeyChanged.title"),
        description: t("app.toasts.hotkeyChanged.description", {
          original: data.original,
          fallback: data.fallback,
        }),
        duration: 8000,
      });
    });

    const unsubscribeFailed = window.electronAPI?.onHotkeyRegistrationFailed?.((_data) => {
      toast({
        title: t("app.toasts.hotkeyUnavailable.title"),
        description: t("app.toasts.hotkeyUnavailable.description"),
        duration: 10000,
      });
    });

    const unsubscribeCorrections = window.electronAPI?.onCorrectionsLearned?.((words) => {
      if (words && words.length > 0) {
        const wordList = words.map((w) => `\u201c${w}\u201d`).join(", ");
        let toastId;
        toastId = toast({
          title: t("app.toasts.addedToDict", { words: wordList }),
          variant: "success",
          duration: 6000,
          action: (
            <button
              onClick={async () => {
                try {
                  const result = await window.electronAPI?.undoLearnedCorrections?.(words);
                  if (result?.success) {
                    dismiss(toastId);
                  }
                } catch {
                  // silently fail — word stays in dictionary
                }
              }}
              className="text-[10px] font-medium px-2.5 py-1 rounded-sm whitespace-nowrap
                text-emerald-100/90 hover:text-white
                bg-emerald-500/15 hover:bg-emerald-500/25
                border border-emerald-400/20 hover:border-emerald-400/35
                transition-all duration-150"
            >
              {t("app.toasts.undo")}
            </button>
          ),
        });
      }
    });

    return () => {
      unsubscribeFallback?.();
      unsubscribeFailed?.();
      unsubscribeCorrections?.();
    };
  }, [toast, dismiss, t]);

  useEffect(() => {
    if (isCommandMenuOpen || toastCount > 0) {
      setWindowInteractivity(true);
    } else if (!isHovered) {
      setWindowInteractivity(false);
    }
  }, [isCommandMenuOpen, isHovered, toastCount, setWindowInteractivity]);

  useEffect(() => {
    const resizeWindow = () => {
      if (isCommandMenuOpen && toastCount > 0) {
        window.electronAPI?.resizeMainWindow?.("EXPANDED");
      } else if (isCommandMenuOpen) {
        window.electronAPI?.resizeMainWindow?.("WITH_MENU");
      } else if (toastCount > 0) {
        window.electronAPI?.resizeMainWindow?.("WITH_TOAST");
      } else {
        window.electronAPI?.resizeMainWindow?.("BASE");
      }
    };
    resizeWindow();
  }, [isCommandMenuOpen, toastCount]);

  const handleDictationToggle = React.useCallback(() => {
    setIsCommandMenuOpen(false);
    setWindowInteractivity(false);
  }, [setWindowInteractivity]);

  const { isRecording, isProcessing, toggleListening, cancelRecording, cancelProcessing } =
    useAudioRecording(toast, {
      onToggle: handleDictationToggle,
    });

  // Sync auto-hide from main process — setState directly to avoid IPC echo
  useEffect(() => {
    const unsubscribe = window.electronAPI?.onFloatingIconAutoHideChanged?.((enabled) => {
      localStorage.setItem("floatingIconAutoHide", String(enabled));
      useSettingsStore.setState({ floatingIconAutoHide: enabled });
    });
    return () => unsubscribe?.();
  }, []);

  const isRecordingRef = useRef(isRecording);

  useLayoutEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onCancelHotkeyPressed?.(() => {
      if (isRecordingRef.current) cancelRecording();
    });
    return () => unsubscribe?.();
  }, [cancelRecording]);

  // Auto-hide the floating icon when idle (setting enabled or dictation cycle completed)
  useEffect(() => {
    let hideTimeout;

    if (
      floatingIconAutoHide &&
      !isRecording &&
      !isProcessing &&
      !isHovered &&
      !isCommandMenuOpen &&
      toastCount === 0
    ) {
      // Delay briefly so processing can start after recording stops without a flash
      hideTimeout = setTimeout(() => {
        window.electronAPI?.hideWindow?.();
      }, 500);
    } else if (!floatingIconAutoHide && prevAutoHideRef.current) {
      window.electronAPI?.showDictationPanel?.();
    }

    prevAutoHideRef.current = floatingIconAutoHide;
    return () => clearTimeout(hideTimeout);
  }, [isRecording, isProcessing, isHovered, isCommandMenuOpen, floatingIconAutoHide, toastCount]);

  const handleClose = () => {
    window.electronAPI.hideWindow();
  };

  const handleQuit = async () => {
    setIsCommandMenuOpen(false);
    setWindowInteractivity(false);

    try {
      if (isRecording) {
        await cancelRecording();
      } else if (isProcessing) {
        cancelProcessing();
      }
      await window.electronAPI?.hideDictationPreview?.();
    } catch {
      // Quit must remain available even if audio cleanup is already wedged.
    }

    await window.electronAPI?.appQuit?.();
  };

  useEffect(() => {
    if (!isCommandMenuOpen) {
      return;
    }

    const handleClickOutside = (event) => {
      if (
        commandMenuRef.current &&
        !commandMenuRef.current.contains(event.target) &&
        buttonRef.current &&
        !buttonRef.current.contains(event.target)
      ) {
        setIsCommandMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isCommandMenuOpen]);

  useEffect(() => {
    const handleKeyPress = (e) => {
      if (e.key === "Escape") {
        if (isCommandMenuOpen) {
          setIsCommandMenuOpen(false);
        } else {
          handleClose();
        }
      }
    };

    document.addEventListener("keydown", handleKeyPress);
    return () => document.removeEventListener("keydown", handleKeyPress);
  }, [isCommandMenuOpen]);

  // Determine current mic state
  const getMicState = () => {
    if (isRecording) return "recording";
    if (isProcessing) return "processing";
    if (isHovered && !isRecording && !isProcessing) return "hover";
    return "idle";
  };

  const micState = getMicState();
  const modeOptions = [
    {
      id: "dictation",
      label: t("app.commandMenu.dictationMode"),
      description: t("app.commandMenu.dictationModeDescription"),
      icon: MessageSquare,
    },
    {
      id: "voice-clone",
      label: t("app.commandMenu.voiceCloneMode"),
      description: t("app.commandMenu.voiceCloneModeDescription"),
      icon: Volume2,
    },
  ];

  const getMicButtonProps = () => {
    const baseClasses =
      "rounded-full w-16 h-16 flex items-center justify-center relative overflow-visible border cursor-pointer";

    switch (micState) {
      case "idle":
      case "hover":
        return {
          className: `${baseClasses} border-white/35 bg-[#0d0d1f]/72 hover:border-[#ff922e]/90 cursor-pointer shadow-[0_10px_28px_rgba(13,13,31,0.28)] backdrop-blur-md`,
          tooltip: formatHotkeyLabel(hotkey),
        };
      case "recording":
        return {
          className: `${baseClasses} border-[#ffb067]/80 bg-[#ff922e] cursor-pointer shadow-lg shadow-[#ff922e]/30`,
          tooltip: t("app.mic.recording"),
        };
      case "processing":
        return {
          className: `${baseClasses} border-white/20 bg-[#1e2440]/90 cursor-not-allowed shadow-lg shadow-black/25`,
          tooltip: t("app.mic.processing"),
        };
      default:
        return {
          className: `${baseClasses} border-white/20 bg-[#0d0d1f]/72 cursor-pointer`,
          style: { transform: "scale(0.8)" },
          tooltip: t("app.mic.clickToSpeak"),
        };
    }
  };

  const micProps = getMicButtonProps();
  const activeMode = modeOptions.find((option) => option.id === voiceShellInteractionMode) || modeOptions[0];
  const shellPositionClass =
    panelStartPosition === "bottom-left"
      ? "left-3"
      : panelStartPosition === "center"
        ? "left-1/2 -translate-x-1/2"
        : "right-3";
  const commandMenuPositionClass =
    panelStartPosition === "bottom-left"
      ? "left-0"
      : panelStartPosition === "center"
        ? "left-1/2 -translate-x-1/2"
        : "right-0";

  return (
    <div className="dictation-window">
      {/* Voice button - position determined by panelStartPosition setting */}
      <div className={`fixed bottom-3 z-50 ${shellPositionClass}`}>
        <div
          className="relative flex items-center gap-2"
          onMouseEnter={handleShellMouseEnter}
          onMouseLeave={handleShellMouseLeave}
        >
          {(isRecording || isProcessing) && isHovered && (
            <button
              aria-label={
                isRecording ? t("app.buttons.cancelRecording") : t("app.buttons.cancelProcessing")
              }
              onClick={(e) => {
                e.stopPropagation();
                isRecording ? cancelRecording() : cancelProcessing();
              }}
              className="group/cancel w-5 h-5 rounded-full bg-surface-2/90 hover:bg-destructive border border-border hover:border-destructive/70 flex items-center justify-center transition-colors duration-150 shadow-sm backdrop-blur-sm"
            >
              <X
                size={10}
                strokeWidth={2.5}
                className="text-foreground group-hover/cancel:text-destructive-foreground transition-colors duration-150"
              />
            </button>
          )}
          {!isRecording && !isProcessing && isHovered && (
            <button
              aria-label="退出 VoiceShell"
              title="退出 VoiceShell"
              onClick={(e) => {
                e.stopPropagation();
                void handleQuit();
              }}
              className="group/quit w-6 h-6 rounded-full bg-[#1c1b2b]/95 hover:bg-red-500 border border-white/15 hover:border-red-300/70 flex items-center justify-center transition-colors duration-150 shadow-md backdrop-blur-sm"
            >
              <Power
                size={12}
                strokeWidth={2.4}
                className="text-white/80 group-hover/quit:text-white transition-colors duration-150"
              />
            </button>
          )}
          <Tooltip
            content={micProps.tooltip}
            align={
              panelStartPosition === "bottom-left"
                ? "left"
                : panelStartPosition === "center"
                  ? "center"
                  : "right"
            }
          >
            <button
              ref={buttonRef}
              onMouseDown={(e) => {
                if (hoverOpenTimerRef.current) {
                  clearTimeout(hoverOpenTimerRef.current);
                  hoverOpenTimerRef.current = null;
                }
                setDragStartPos({ x: e.clientX, y: e.clientY });
                setHasDragged(false);
                handleMouseDown(e);
              }}
              onMouseMove={(e) => {
                if (dragStartPos && !hasDragged) {
                  const distance = Math.sqrt(
                    Math.pow(e.clientX - dragStartPos.x, 2) +
                      Math.pow(e.clientY - dragStartPos.y, 2)
                  );
                  if (distance > 5) {
                    // 5px threshold for drag
                    setHasDragged(true);
                  }
                }
              }}
              onMouseUp={(e) => {
                handleMouseUp(e);
                setDragStartPos(null);
              }}
              onClick={(e) => {
                if (!hasDragged) {
                  setIsCommandMenuOpen(false);
                  toggleListening();
                }
                e.preventDefault();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!hasDragged) {
                  if (isCommandMenuOpen) {
                    setIsCommandMenuOpen(false);
                    return;
                  }
                  setWindowInteractivity(true);
                  void window.electronAPI?.resizeMainWindow?.(
                    toastCount > 0 ? "EXPANDED" : "WITH_MENU"
                  );
                  requestAnimationFrame(() => {
                    setIsCommandMenuOpen(true);
                  });
                }
              }}
              onFocus={() => setIsHovered(true)}
              onBlur={() => setIsHovered(false)}
              className={micProps.className}
              style={{
                ...micProps.style,
                cursor:
                  micState === "processing"
                    ? "not-allowed !important"
                    : isDragging
                      ? "grabbing !important"
                      : "pointer !important",
                transition:
                  "transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.25s ease-out",
              }}
            >
              {/* Background effects */}
              <div
                className="absolute inset-0 rounded-full bg-gradient-to-br from-white/18 via-white/4 to-transparent transition-opacity duration-150"
                style={{ opacity: micState === "hover" ? 0.8 : 0 }}
              ></div>
              <div
                className="absolute inset-[2px] rounded-full border border-white/10 transition-colors duration-150"
                style={{
                  backgroundColor: micState === "hover" ? "rgba(255,146,46,0.08)" : "rgba(255,255,255,0.03)",
                }}
              ></div>

              {/* Dynamic content based on state */}
              {micState === "idle" || micState === "hover" ? (
                <img
                  src={voiceShellMark}
                  alt="VoiceShell"
                  className="relative z-[1] h-16 w-16 object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.38)] transition-transform duration-150"
                  style={{ transform: micState === "hover" ? "scale(1.05)" : "scale(1)" }}
                  draggable={false}
                />
              ) : micState === "recording" ? (
                <LoadingDots />
              ) : micState === "processing" ? (
                <VoiceWaveIndicator isListening={true} />
              ) : null}

              {/* State indicator ring for recording */}
              {micState === "recording" && (
                <div className="absolute inset-0 rounded-full border-2 border-primary/50 animate-pulse"></div>
              )}

              {/* State indicator ring for processing */}
              {micState === "processing" && (
                <div className="absolute inset-0 rounded-full border-2 border-primary/30 opacity-50"></div>
              )}
            </button>
          </Tooltip>
          {isCommandMenuOpen && (
            <div
              ref={commandMenuRef}
              className={`absolute bottom-full ${commandMenuPositionClass} mb-3 max-h-[420px] w-80 overflow-y-auto rounded-lg border border-white/10 bg-[#0d0d1f]/95 text-white shadow-2xl shadow-black/35 backdrop-blur-md`}
              onMouseEnter={() => {
                if (hoverCloseTimerRef.current) {
                  clearTimeout(hoverCloseTimerRef.current);
                  hoverCloseTimerRef.current = null;
                }
                setWindowInteractivity(true);
              }}
            >
              <div className="flex items-center gap-2.5 px-3 py-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.06]">
                  <img src={voiceShellMark} alt="" className="h-8 w-8 object-contain" draggable={false} />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold leading-tight">VoiceShell</div>
                  <div className="truncate text-[11px] leading-tight text-white/55">
                    {activeMode.description}
                  </div>
                </div>
              </div>
              <div className="h-px bg-white/10" />
              <div className="px-2.5 py-2">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-white/55">
                  <span>服务状态</span>
                  <span
                    className={
                      voiceShellService.hasToken && voiceShellService.online
                        ? "text-emerald-300"
                        : voiceShellService.hasToken
                          ? "text-amber-200"
                          : "text-white/45"
                    }
                  >
                    {voiceShellServiceLabel}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <div className="flex items-center gap-1.5 rounded bg-white/[0.06] px-2 py-1.5 text-[11px] text-white/70">
                    <PlugZap size={12} className="text-[#ff9432]" />
                    {voiceShellService.hasToken ? "已激活" : "未激活"}
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5 rounded bg-white/[0.06] px-2 py-1.5 text-[11px] text-white/70">
                    <Mic2 size={12} className="text-[#ff9432]" />
                    <span className="truncate">{inputDeviceStatus.label}</span>
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5 rounded bg-white/[0.06] px-2 py-1.5 text-[11px] text-white/70">
                    <Bluetooth
                      size={12}
                      className={
                        inputDeviceStatus.hasBluetoothInput ? "text-sky-300" : "text-white/35"
                      }
                    />
                    <span className="truncate">
                      {inputDeviceStatus.hardwareInputReady
                        ? "输入在线"
                        : inputDeviceStatus.hardwarePaired
                          ? "硬件已配对"
                      : inputDeviceStatus.hasBluetoothInput
                        ? "蓝牙可用"
                          : "未见蓝牙"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded bg-white/[0.06] px-2 py-1.5 text-[11px] text-white/70">
                    {voiceShellService.gpuOnline ? (
                      <CheckCircle2 size={12} className="text-emerald-300" />
                    ) : (
                      <AlertTriangle size={12} className="text-amber-300" />
                    )}
                    {voiceShellService.gpuOnline ? "克隆可用" : "克隆待 GPU"}
                  </div>
                </div>
                {inputDeviceStatus.detail && (
                  <div className="mt-1.5 truncate text-[10px] text-white/35">
                    输入：{inputDeviceStatus.detail}
                  </div>
                )}
                <div className="mt-1.5 truncate text-[10px] text-white/35">
                  {voiceShellService.hasToken
                    ? voiceShellService.streamingEnabled
                      ? "已启用流式转写"
                      : "使用整段识别"
                    : "激活后可开始录音"}
                </div>
              </div>
              <div className="h-px bg-white/10" />
              <div className="px-2.5 py-2">
                <div className="mb-1.5 text-[11px] font-medium text-white/55">
                  {t("app.commandMenu.modeTitle")}
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-md bg-white/[0.06] p-1">
                  {modeOptions.map((option) => {
                    const Icon = option.icon;
                    const isActive = voiceShellInteractionMode === option.id;
                    const isCloneUnavailable =
                      option.id === "voice-clone" && !voiceShellService.gpuOnline;
                    return (
                      <Tooltip key={option.id} content={option.description} align="center">
                        <button
                          type="button"
                          aria-disabled={isCloneUnavailable}
                          className={`flex h-9 items-center justify-center gap-1.5 rounded px-2 text-[12px] font-medium transition-colors ${
                            isActive
                              ? "bg-white text-[#10101f] shadow-sm"
                              : isCloneUnavailable
                                ? "cursor-not-allowed text-white/35"
                                : "text-white/70 hover:bg-white/10 hover:text-white"
                          }`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isCloneUnavailable) {
                              toast({
                                title: "声音克隆暂未开放",
                                description: "需要 4090 / VoxCPM 服务在线后才能启用。",
                                duration: 5000,
                              });
                              return;
                            }
                            setVoiceShellInteractionMode(option.id);
                          }}
                        >
                          <Icon size={13} strokeWidth={2.1} />
                          <span className="truncate">{option.label}</span>
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
              <div className="h-px bg-white/10" />
              <button
                className="w-full px-3 py-2 text-left text-sm font-medium text-white hover:bg-white/10 focus:bg-white/10 focus:outline-none"
                onClick={() => {
                  setIsCommandMenuOpen(false);
                  toggleListening();
                }}
              >
                {isRecording
                  ? t("app.commandMenu.stopListening")
                  : t("app.commandMenu.startListening")}
              </button>
              <div className="h-px bg-white/10" />
              <button
                className="w-full px-3 py-2 text-left text-sm text-white/70 hover:bg-white/10 hover:text-white focus:bg-white/10 focus:outline-none"
                onClick={() => {
                  setIsCommandMenuOpen(false);
                  setWindowInteractivity(false);
                  handleClose();
                }}
              >
                {t("app.commandMenu.hideForNow")}
              </button>
              <div className="h-px bg-white/10" />
              <button
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-red-200 hover:bg-red-500/15 hover:text-red-100 focus:bg-red-500/15 focus:outline-none"
                onClick={handleQuit}
              >
                <Power size={14} strokeWidth={2.2} />
                <span>退出 VoiceShell</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
