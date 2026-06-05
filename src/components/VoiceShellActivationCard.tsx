import React, { useEffect, useMemo, useState } from "react";
import { Loader2, PlugZap, ShieldCheck, Waves, Wifi, Bluetooth, Mic2 } from "lucide-react";
import { Button } from "./ui/button";

const DEFAULT_VOICESHELL_GATEWAY_URL = "http://43.155.169.66:8788";

type ActivationState = {
  checked: boolean;
  hasToken: boolean;
  tokenPreview: string;
  serverUrl: string;
  health: "checking" | "online" | "offline";
  message: string;
};

function maskToken(token: string | null | undefined) {
  if (!token) return "";
  if (token.length <= 12) return token;
  return `${token.slice(0, 8)}...${token.slice(-6)}`;
}

function normalizeServerUrl(url: string) {
  return String(url || "").replace(/\/+$/, "");
}

export default function VoiceShellActivationCard({
  onOpenSettings,
}: {
  onOpenSettings?: (section?: string) => void;
}) {
  const [inviteCode, setInviteCode] = useState("");
  const [email, setEmail] = useState("");
  const [showContact, setShowContact] = useState(false);
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [error, setError] = useState("");
  const [state, setState] = useState<ActivationState>({
    checked: false,
    hasToken: false,
    tokenPreview: "",
    serverUrl: "",
    health: "checking",
    message: "正在检查 VoiceShell 服务",
  });

  const canSubmit = useMemo(
    () => {
      const contact = email.trim();
      const contactOk =
        contact.length === 0 || contact.includes("@") || /^[+\d\s-]{6,}$/.test(contact);
      return inviteCode.trim().length >= 8 && contactOk;
    },
    [inviteCode, email]
  );

  async function refresh() {
    setError("");
    const config = await window.electronAPI?.voiceshellVoxcpmConfig?.();
    const token = await window.electronAPI?.authGetToken?.();
    const serverUrl = normalizeServerUrl(config?.baseUrl || DEFAULT_VOICESHELL_GATEWAY_URL);
    let health: ActivationState["health"] = "offline";
    let message = "VoiceShell 服务维护中";

    try {
      const res = await window.electronAPI?.voiceshellVoxcpmHealth?.();
      if (res?.success || res?.ok || res?.db_ok) {
        health = "online";
        message = "VoiceShell 服务在线";
      }
    } catch {
      health = "offline";
    }

    setState({
      checked: true,
      hasToken: !!token,
      tokenPreview: maskToken(token),
      serverUrl,
      health,
      message,
    });
  }

  useEffect(() => {
    refresh();
  }, []);

  async function redeemInvite() {
    const serverUrl = state.serverUrl;
    const code = inviteCode.trim();
    const userEmail = email.trim();
    if (!serverUrl) {
      setError("VoiceShell 服务暂时不可用，请稍后重试。");
      return;
    }
    if (!code) {
      setError("请输入邀请码。");
      return;
    }

    setIsRedeeming(true);
    setError("");
    try {
      const response = await fetch(`${serverUrl}/invite/redeem`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invite_code: code,
          email: userEmail || undefined,
          display_name: userEmail || "VoiceShell Beta",
          days: 30,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.token) {
        throw new Error(payload?.detail || payload?.error || `激活失败 (${response.status})`);
      }
      await window.electronAPI?.authSetToken?.(payload.token);
      setInviteCode("");
      setEmail("");
      setShowContact(false);
      setError("");
      await refresh();
    } catch (err: any) {
      setError(err?.message || "激活失败，请检查邀请码。");
    } finally {
      setIsRedeeming(false);
    }
  }

  if (!state.checked || state.hasToken) {
    return null;
  }

  return (
    <section className="mx-auto mb-3 w-full max-w-3xl px-3">
      <div className="overflow-hidden rounded-lg border border-[#f28c28]/25 bg-[#0b0b1d] text-white shadow-[0_18px_45px_rgba(0,0,0,0.28)]">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06]">
            <PlugZap size={22} className="text-[#ff9432]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">VoiceShell 内测激活</h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                  state.health === "online"
                    ? "bg-emerald-400/12 text-emerald-200"
                    : state.health === "checking"
                      ? "bg-white/10 text-white/65"
                      : "bg-red-400/12 text-red-200"
                }`}
              >
                {state.message}
              </span>
            </div>
            <p className="mt-1 text-xs leading-5 text-white/58">
              输入内测码后会自动开通权限。语音识别、VoxCPM 和用量统计会自动接入 VoiceShell 服务。
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
              <input
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="只需要填内测码：vsi_..."
                className="h-9 rounded-md border border-white/10 bg-white/[0.06] px-3 text-xs text-white outline-none placeholder:text-white/35 focus:border-[#ff9432]/60"
              />
              <Button
                size="sm"
                className="h-9 bg-[#ff9432] px-4 text-xs text-[#10101f] hover:bg-[#ffae5f]"
                disabled={!canSubmit || isRedeeming}
                onClick={redeemInvite}
              >
                {isRedeeming ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <ShieldCheck size={14} className="mr-1.5" />}
                激活
              </Button>
            </div>
            {!showContact ? (
              <button
                type="button"
                className="mt-2 text-[11px] text-white/45 hover:text-white/70"
                onClick={() => setShowContact(true)}
              >
                添加邮箱或手机号（可选）
              </button>
            ) : (
              <div className="mt-2">
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="邮箱或手机号，可选"
                  className="h-8 w-full rounded-md border border-white/10 bg-white/[0.05] px-3 text-xs text-white outline-none placeholder:text-white/30 focus:border-[#ff9432]/60"
                />
              </div>
            )}
            {error && <p className="mt-2 text-xs text-red-200">{error}</p>}
            <div className="mt-3 grid gap-2 text-[11px] text-white/58 sm:grid-cols-4">
              <div className="flex items-center gap-1.5 rounded-md bg-white/[0.05] px-2 py-1.5">
                <Wifi size={12} className="text-emerald-300" />
                {state.health === "online" ? "服务在线" : "服务检查中"}
              </div>
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-md bg-white/[0.05] px-2 py-1.5 text-left hover:bg-white/[0.09]"
                onClick={() => onOpenSettings?.("transcription")}
              >
                <Mic2 size={12} className="text-[#ff9432]" />
                麦克风/蓝牙输入
              </button>
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-md bg-white/[0.05] px-2 py-1.5 text-left hover:bg-white/[0.09]"
                onClick={() => onOpenSettings?.("transcription")}
              >
                <Bluetooth size={12} className="text-sky-300" />
                蓝牙优先
              </button>
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-md bg-white/[0.05] px-2 py-1.5 text-left hover:bg-white/[0.09]"
                onClick={() => onOpenSettings?.("developer")}
              >
                <Waves size={12} className="text-violet-200" />
                Vox/直输模式
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
