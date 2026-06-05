/**
 * Utility functions for audio device detection and management.
 * Shared between renderer components and audio manager.
 */

/**
 * Determines if a microphone device is a built-in device based on its label.
 * Works across macOS, Windows, and Linux platforms.
 */
export function isBuiltInMicrophone(label: string): boolean {
  const lowerLabel = label.toLowerCase();

  // Direct built-in indicators
  if (
    lowerLabel.includes("built-in") ||
    lowerLabel.includes("internal") ||
    lowerLabel.includes("macbook") ||
    lowerLabel.includes("integrated")
  ) {
    return true;
  }

  // Generic "microphone" without external device indicators
  if (lowerLabel.includes("microphone")) {
    const externalIndicators = [
      "bluetooth",
      "airpods",
      "wireless",
      "usb",
      "external",
      "headset",
      "webcam",
      "iphone",
      "ipad",
    ];
    return !externalIndicators.some((indicator) => lowerLabel.includes(indicator));
  }

  return false;
}

/**
 * Detects external headset/Bluetooth microphones that are better matches for
 * VoiceShell hardware input than the laptop's built-in mic array.
 */
export function isPreferredExternalMicrophone(label: string): boolean {
  const lowerLabel = label.toLowerCase();
  if (!lowerLabel.trim()) return false;

  const externalIndicators = [
    "bluetooth",
    "hands-free",
    "hands free",
    "headset",
    "earbuds",
    "twins",
    "skyted",
    "qcy",
    "hfp",
    "hsp",
    "voiceshell",
    "耳机",
    "免提",
    "蓝牙",
  ];

  const virtualOrBuiltInIndicators = [
    "built-in",
    "internal",
    "integrated",
    "intel",
    "英特尔",
    "realtek",
    "vb-audio",
    "cable output",
    "virtual",
    "虚拟",
    "网易",
    "麦克风阵列",
  ];

  if (!externalIndicators.some((indicator) => lowerLabel.includes(indicator))) {
    return false;
  }

  return !virtualOrBuiltInIndicators.some((indicator) => lowerLabel.includes(indicator));
}
