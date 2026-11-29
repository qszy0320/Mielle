import React, { useState } from 'react';
import { Bell, ChevronDown, ChevronUp, Download, Smartphone } from 'lucide-react';
import { Switch } from '../components/ui/Switch';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import {
  getNotificationPermission,
  requestNotificationPermission,
  sendGenerationNotification,
  usePWAInstall,
} from '../utils/pwa';
import { BackgroundGenSettings } from '../types/models';
import { DEFAULT_BG_GEN_SETTINGS } from '../utils/storage';

interface BackgroundGenSettingsViewProps {
  onBack: () => void;
}

export const BackgroundGenSettingsView: React.FC<BackgroundGenSettingsViewProps> = ({ onBack }) => {
  const { settings, updateSettings, showToast } = useApp();
  const bgSettings = settings.backgroundGen || DEFAULT_BG_GEN_SETTINGS;

  const [permState, setPermState] = useState(getNotificationPermission());
  const [pushExplainOpen, setPushExplainOpen] = useState(false);
  const { canInstall, isInstalled, isIos, promptInstall } = usePWAInstall();

  const updateBg = (patch: Partial<BackgroundGenSettings>) => {
    updateSettings({
      backgroundGen: {
        ...bgSettings,
        ...patch,
      },
    });
  };

  const handleRequestPerm = async () => {
    const res = await requestNotificationPermission();
    setPermState(res);
    if (res === 'granted') {
      showToast('已授权系统通知权限');
    } else if (res === 'denied') {
      showToast('通知权限已被浏览器拦截，请在站点设置中允许通知');
    } else {
      showToast('当前环境不支持系统通知');
    }
  };

  const handleTestNotify = async () => {
    const res = await sendGenerationNotification({
      bookId: '',
      title: '《示例作品》第 1 章已生成',
      body: '2,480 字 · 用时 00:18',
      tag: 'mielle-test-notification',
    });
    if (res === 'shown') {
      showToast('已发送测试通知');
    } else {
      showToast('请先开启浏览器通知权限');
    }
  };

  const permLabel =
    permState === 'granted'
      ? '已授权'
      : permState === 'denied'
      ? '已拒绝'
      : permState === 'default'
      ? '未请求'
      : '不支持';

  return (
    <div className="min-h-screen bg-[var(--bg)] flex flex-col">
      <SubPageTopBar title="后台生成" onBack={onBack} />

      <main className="flex-1 px-4 py-4 max-w-2xl mx-auto w-full pb-12 space-y-4">
        {/* 后台继续生成开关 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px] font-semibold text-[var(--text-1)]">
              后台继续生成（实验性）
            </span>
            <Switch
              checked={bgSettings.enabled}
              onChange={(val) => updateBg({ enabled: val })}
              ariaLabel="后台继续生成"
            />
          </div>
          <p className="text-[12px] text-[#8C8C94] leading-relaxed">
            切到其他应用或锁屏时保持当前流式连接并持续落盘草稿，搭配 Web Worker 解析避免主线程卡顿。
          </p>
        </section>

        {/* 保活方式 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4 space-y-3">
          <div className="text-[14px] font-semibold text-[var(--text-1)]">保活方式</div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: 'silent-audio', label: '静音音频（推荐）' },
                { value: 'off', label: '关闭' },
              ] as const
            ).map((opt) => {
              const active = bgSettings.keepAliveMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateBg({ keepAliveMode: opt.value })}
                  className={`h-[40px] rounded-[10px] border text-[13px] transition-colors ${
                    active
                      ? 'bg-[#111114] border-[#111114] text-white font-semibold'
                      : 'bg-[var(--surface-2)] border-[#ECECEF] text-[#55555E]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <p className="text-[12px] text-[#8C8C94] leading-relaxed">
            生成开始时以极低音量（0.1%）循环播放 1 秒静音音频，以减少移动端浏览器切后台后立即挂起网络线程的概率；生成结束或停止时自动释放。
          </p>
        </section>

        {/* 生成完成通知 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 stroke-[1.5] text-[#55555E]" />
              <span className="text-[14px] font-semibold text-[var(--text-1)]">生成完成通知</span>
            </div>
            <Switch
              checked={bgSettings.notifyOnComplete}
              onChange={(val) => updateBg({ notifyOnComplete: val })}
              ariaLabel="生成完成通知"
            />
          </div>

          <div className="flex items-center justify-between pt-1 border-t border-[#ECECEF]">
            <div className="text-[12px] text-[#8C8C94]">
              系统通知权限：<span className="text-[var(--text-1)] font-medium">{permLabel}</span>
            </div>
            <div className="flex items-center gap-2">
              {permState !== 'granted' && permState !== 'unsupported' && (
                <button
                  type="button"
                  onClick={() => void handleRequestPerm()}
                  className="h-[32px] px-3 rounded-full bg-[#111114] text-white text-[12px] font-medium"
                >
                  申请权限
                </button>
              )}
              {permState === 'granted' && (
                <button
                  type="button"
                  onClick={() => void handleTestNotify()}
                  className="h-[32px] px-3 rounded-full border border-[#ECECEF] bg-[var(--surface-2)] text-[12px] text-[var(--text-1)]"
                >
                  发送测试通知
                </button>
              )}
            </div>
          </div>
        </section>

        {/* PWA 安装到桌面 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 stroke-[1.5] text-[#55555E]" />
            <span className="text-[14px] font-semibold text-[var(--text-1)]">安装到桌面（PWA）</span>
          </div>
          {isInstalled ? (
            <p className="text-[12px] text-[#55555E]">
              当前已以独立桌面应用模式运行，拥有更稳定的后台存活表现与通知跳转体验。
            </p>
          ) : canInstall ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[12px] text-[#8C8C94] leading-relaxed">
                安装为桌面应用后，可脱离浏览器标签栏独立运行并接收后台完成提醒。
              </p>
              <button
                type="button"
                onClick={async () => {
                  const res = await promptInstall();
                  if (res === 'accepted') showToast('已安装到桌面');
                }}
                className="h-[36px] px-4 rounded-full bg-[#111114] text-white text-[12px] font-semibold flex items-center gap-1.5 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>安装</span>
              </button>
            </div>
          ) : isIos ? (
            <p className="text-[12px] text-[#8C8C94] leading-relaxed">
              在 iOS Safari 中，点击底部「分享」按钮后选择「添加到主屏幕」，即可作为独立应用使用。
            </p>
          ) : (
            <p className="text-[12px] text-[#8C8C94] leading-relaxed">
              可通过浏览器地址栏右侧或菜单中的「安装应用 / 添加到主屏幕」将 Mielle 安装到桌面。
            </p>
          )}
        </section>

        {/* 可折叠 Web Push 诚实说明 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] overflow-hidden">
          <button
            type="button"
            onClick={() => setPushExplainOpen((v) => !v)}
            className="w-full px-4 py-3.5 flex items-center justify-between text-left"
          >
            <span className="text-[13px] font-medium text-[var(--text-2)]">
              关于系统级离线推送（Web Push）的说明
            </span>
            {pushExplainOpen ? (
              <ChevronUp className="w-4 h-4 text-[#8C8C94]" />
            ) : (
              <ChevronDown className="w-4 h-4 text-[#8C8C94]" />
            )}
          </button>
          {pushExplainOpen && (
            <div className="px-4 pb-4 text-[12px] text-[#8C8C94] leading-relaxed border-t border-[#ECECEF] pt-3">
              Mielle 采用纯本地隐私架构，所有书稿与第三方 API Key 均仅保存在你的设备本地，不经由官方服务器中转托管。因此暂不提供需将密钥托管在云端的服务端 Web Push 推送；若页签在后台完成生成，将优先通过浏览器本地 Service Worker 触发系统通知。
            </div>
          )}
        </section>

        {/* 诚实说明脚注 */}
        <p className="text-[11px] text-[#B4B4BA] leading-relaxed px-1">
          说明：受移动端操作系统与浏览器后台省电策略影响，若长时间切出应用或系统强行冻结网页进程，仍可能导致流式连接中断。Mielle 会每秒保存心跳与草稿进度，切回前台时自动检测并弹出「断点续写 / 保存草稿」恢复窗口，确保已生成文字不丢失。
        </p>
      </main>
    </div>
  );
};
