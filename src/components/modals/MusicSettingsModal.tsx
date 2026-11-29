import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useMusic } from '../../context/MusicContext';
import { formatBytesCompact, testMusicServiceConnection } from '../../utils/music';
import { BottomSheet, ConfirmDialog } from '../ui/CommonUI';

export const MusicSettingsModal: React.FC = () => {
  const { settings, updateSettings, showToast } = useApp();
  const {
    musicSettings,
    updateMusicSettings,
    settingsModalOpen,
    setSettingsModalOpen,
    localAudioTotalBytes,
    clearAllMusicData,
  } = useMusic();

  const [urlInput, setUrlInput] = useState(musicSettings.serviceUrl);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  useEffect(() => {
    if (settingsModalOpen) {
      setUrlInput(musicSettings.serviceUrl);
      setTestResult(null);
    }
  }, [settingsModalOpen, musicSettings.serviceUrl]);

  const readerShowMusic = settings.readerShowMusicCapsule !== false;

  const handleSaveUrl = () => {
    const cleaned = urlInput.trim().replace(/\/+$/, '');
    updateMusicSettings({ serviceUrl: cleaned });
    setUrlInput(cleaned);
    showToast('已保存音乐服务地址');
  };

  const handleTest = async () => {
    const cleaned = urlInput.trim().replace(/\/+$/, '');
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testMusicServiceConnection(cleaned);
      setTestResult(res);
      if (res.ok) {
        updateMusicSettings({ serviceUrl: cleaned });
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <BottomSheet
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        title="音乐设置"
        maxHeightClass="max-h-[85vh]"
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-[12px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text-3)] leading-relaxed">
            Mielle 不内置在线音乐服务器，您可连接自建的开源音乐 API 服务（如 NeteaseCloudMusicApi）扫码同步歌单，也可直接导入本地音频文件播放。
          </div>

          <div className="space-y-2">
            <label className="block text-[13px] font-medium text-[var(--text-1)]">
              音乐服务地址
            </label>
            <input
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="例如 https://music-api.example.com"
              className="w-full h-[42px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)] focus:border-[var(--ink)]"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={handleTest}
                className="h-[36px] px-4 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] font-medium text-[var(--text-2)] inline-flex items-center gap-1.5 pressable disabled:opacity-50"
              >
                {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{testing ? '测试中…' : '测试连接'}</span>
              </button>
              <button
                type="button"
                onClick={handleSaveUrl}
                className="h-[36px] px-4 rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-semibold pressable"
              >
                保存地址
              </button>
            </div>
            {testResult && (
              <div
                className={`text-[12px] pt-0.5 ${
                  testResult.ok ? 'text-[var(--text-1)] font-medium' : 'text-[var(--text-3)]'
                }`}
              >
                {testResult.message}
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-[var(--divider)] space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-medium text-[var(--text-1)]">阅读页显示播放器</div>
                <div className="text-[12px] text-[var(--text-3)]">
                  在阅读界面右下角显示极简迷你胶囊，不影响沉浸阅读
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={readerShowMusic}
                onClick={() => updateSettings({ readerShowMusicCapsule: !readerShowMusic })}
                className={`w-[44px] h-[24px] rounded-full p-0.5 transition-colors shrink-0 ${
                  readerShowMusic ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                }`}
              >
                <div
                  className={`w-[20px] h-[20px] rounded-full bg-white transition-transform ${
                    readerShowMusic ? 'translate-x-[20px]' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-medium text-[var(--text-1)]">
                  缓存音频（上限 500MB FIFO）
                </div>
                <div className="text-[12px] text-[var(--text-3)] tabular-nums">
                  自动缓存已播放的在线歌曲以便离线续听；当前本地音频约 {formatBytesCompact(localAudioTotalBytes)}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={musicSettings.cacheAudio}
                onClick={() => updateMusicSettings({ cacheAudio: !musicSettings.cacheAudio })}
                className={`w-[44px] h-[24px] rounded-full p-0.5 transition-colors shrink-0 ${
                  musicSettings.cacheAudio ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                }`}
              >
                <div
                  className={`w-[20px] h-[20px] rounded-full bg-white transition-transform ${
                    musicSettings.cacheAudio ? 'translate-x-[20px]' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--divider)]">
            <button
              type="button"
              onClick={() => setClearConfirmOpen(true)}
              className="w-full h-[42px] rounded-full border border-[var(--border-deep)] text-[13px] font-medium text-[var(--text-3)] hover:bg-[var(--surface-hover)] pressable"
            >
              清空全部音乐数据
            </button>
          </div>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={clearConfirmOpen}
        title="清空全部音乐数据"
        description="将移除全部已绑定的歌单、导入的本地音频、歌词、登录凭证与播放缓存，此操作不可撤销。"
        confirmLabel="确认清空"
        onCancel={() => setClearConfirmOpen(false)}
        onConfirm={async () => {
          await clearAllMusicData();
          setClearConfirmOpen(false);
          setSettingsModalOpen(false);
          showToast('已清空音乐数据');
        }}
      />
    </>
  );
};
