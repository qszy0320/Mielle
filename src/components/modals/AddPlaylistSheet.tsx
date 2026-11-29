import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Music2, RefreshCw, Upload } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useMusic } from '../../context/MusicContext';
import {
  checkMusicQrStatus,
  createMusicQrSession,
  fetchUserRemotePlaylists,
  RemotePlaylistPreview,
  saveMusicCookie,
} from '../../utils/music';
import { BottomSheet } from '../ui/CommonUI';

type SourceTab = 'netease' | 'qq' | 'local';

export const AddPlaylistSheet: React.FC = () => {
  const { showToast } = useApp();
  const {
    addPlaylistOpen,
    setAddPlaylistOpen,
    setSettingsModalOpen,
    musicSettings,
    addLocalTracks,
    bindRemotePlaylists,
  } = useMusic();

  const [sourceTab, setSourceTab] = useState<SourceTab>('netease');

  // 二维码登录与远端歌单选择状态
  const [qrKey, setQrKey] = useState('');
  const [qrImg, setQrImg] = useState('');
  const [qrStatusText, setQrStatusText] = useState('');
  const [qrExpired, setQrExpired] = useState(false);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState('');

  const [remotePlaylists, setRemotePlaylists] = useState<RemotePlaylistPreview[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [binding, setBinding] = useState(false);
  const [localImporting, setLocalImporting] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const pollStartRef = useRef<number>(0);
  const localFileRef = useRef<HTMLInputElement | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const resetRemoteState = () => {
    stopPolling();
    setQrKey('');
    setQrImg('');
    setQrStatusText('');
    setQrExpired(false);
    setQrLoading(false);
    setQrError('');
    setRemotePlaylists([]);
    setSelectedIds(new Set());
    setLoadingPlaylists(false);
    setBinding(false);
  };

  useEffect(() => {
    if (!addPlaylistOpen) {
      stopPolling();
      return;
    }
    return () => stopPolling();
  }, [addPlaylistOpen]);

  const startQrFlow = async (platform: 'netease' | 'qq') => {
    resetRemoteState();
    if (!musicSettings.serviceUrl.trim()) return;
    setQrLoading(true);
    try {
      const session = await createMusicQrSession(musicSettings.serviceUrl, platform);
      setQrKey(session.key);
      setQrImg(session.qrImageUrl);
      setQrStatusText('请使用对应客户端扫描二维码登录');
      pollStartRef.current = Date.now();

      pollTimerRef.current = window.setInterval(async () => {
        if (Date.now() - pollStartRef.current > 3 * 60 * 1000) {
          stopPolling();
          setQrExpired(true);
          setQrStatusText('二维码已超时，请点击刷新');
          return;
        }
        try {
          const st = await checkMusicQrStatus(musicSettings.serviceUrl, platform, session.key);
          if (st.code === 801) {
            setQrStatusText('等待扫码…');
          } else if (st.code === 802) {
            setQrStatusText(`已扫码${st.nickname ? `（${st.nickname}）` : ''}，请在手机上确认`);
          } else if (st.code === 800) {
            stopPolling();
            setQrExpired(true);
            setQrStatusText('二维码已过期，请点击刷新');
          } else if (st.code === 803) {
            stopPolling();
            const cookie = st.cookie || '';
            if (cookie) saveMusicCookie(platform, cookie);
            setQrStatusText('登录成功，正在获取歌单…');
            setLoadingPlaylists(true);
            try {
              const list = await fetchUserRemotePlaylists(
                musicSettings.serviceUrl,
                platform,
                cookie
              );
              setRemotePlaylists(list);
              if (list.length === 0) {
                setQrError('未获取到可用歌单');
              }
            } catch (err) {
              setQrError(err instanceof Error ? err.message : '获取歌单失败');
            } finally {
              setLoadingPlaylists(false);
            }
          }
        } catch {
          // 忽略单次轮询抖动
        }
      }, 2000);
    } catch (err) {
      setQrError(err instanceof Error ? err.message : '生成登录二维码失败');
    } finally {
      setQrLoading(false);
    }
  };

  useEffect(() => {
    if (!addPlaylistOpen) return;
    if (sourceTab === 'netease' || sourceTab === 'qq') {
      if (musicSettings.serviceUrl.trim()) {
        void startQrFlow(sourceTab);
      } else {
        resetRemoteState();
      }
    } else {
      resetRemoteState();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addPlaylistOpen, sourceTab, musicSettings.serviceUrl]);

  const toggleSelectPlaylist = (remoteId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(remoteId)) next.delete(remoteId);
      else next.add(remoteId);
      return next;
    });
  };

  const handleBindSelected = async () => {
    if (sourceTab === 'local' || selectedIds.size === 0) return;
    const picks = remotePlaylists.filter((p) => selectedIds.has(p.remoteId));
    setBinding(true);
    try {
      const n = await bindRemotePlaylists(picks, sourceTab);
      showToast(`已绑定 ${n} 个歌单`);
      setAddPlaylistOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '绑定歌单失败');
    } finally {
      setBinding(false);
    }
  };

  const handleLocalFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setLocalImporting(true);
    try {
      const res = await addLocalTracks(files);
      if (res.added > 0) {
        showToast(
          res.matchedLrc > 0
            ? `已导入 ${res.added} 首曲目，自动匹配 ${res.matchedLrc} 份歌词`
            : `已导入 ${res.added} 首本地音频`
        );
        setAddPlaylistOpen(false);
      } else if (res.matchedLrc > 0) {
        showToast(`已为 ${res.matchedLrc} 首曲目匹配歌词`);
        setAddPlaylistOpen(false);
      } else {
        showToast('未检测到支持的音频或 .lrc 歌词文件');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入本地音频失败');
    } finally {
      setLocalImporting(false);
      if (localFileRef.current) localFileRef.current.value = '';
    }
  };

  const hasServiceUrl = Boolean(musicSettings.serviceUrl.trim());

  return (
    <BottomSheet
      open={addPlaylistOpen}
      onClose={() => setAddPlaylistOpen(false)}
      title="添加歌单与音乐"
      maxHeightClass="max-h-[86vh]"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-[12px] bg-[var(--surface-2)]">
          {(
            [
              { id: 'netease', label: '网易云音乐' },
              { id: 'qq', label: 'QQ 音乐' },
              { id: 'local', label: '本地音乐' },
            ] as { id: SourceTab; label: string }[]
          ).map((t) => {
            const active = sourceTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSourceTab(t.id)}
                className={`h-[34px] rounded-[9px] text-[13px] transition-colors ${
                  active
                    ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold border border-[var(--border)]'
                    : 'text-[var(--text-3)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {sourceTab === 'local' ? (
          <div className="space-y-3">
            <input
              ref={localFileRef}
              type="file"
              multiple
              accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg,.lrc"
              onChange={handleLocalFilesSelected}
              className="hidden"
            />
            <div className="p-4 rounded-[14px] bg-[var(--surface-2)] border border-[var(--border)] space-y-2">
              <div className="text-[14px] font-medium text-[var(--text-1)]">
                批量选择音频与同名 .lrc 歌词
              </div>
              <p className="text-[12px] text-[var(--text-3)] leading-relaxed">
                支持 MP3、FLAC、M4A、WAV、OGG 等格式（单文件上限 30MB）。同时选中同名的 .lrc 文件将自动绑定同步歌词；音频仅存储在当前浏览器本地，不计入云端同步。
              </p>
            </div>
            <button
              type="button"
              disabled={localImporting}
              onClick={() => localFileRef.current?.click()}
              className="w-full h-[46px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold inline-flex items-center justify-center gap-2 pressable disabled:opacity-50"
            >
              {localImporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4 stroke-[1.75]" />
              )}
              <span>{localImporting ? '正在导入…' : '选择本地音频 / .lrc 文件'}</span>
            </button>
          </div>
        ) : !hasServiceUrl ? (
          <div className="p-4 rounded-[14px] bg-[var(--surface-2)] border border-[var(--border)] space-y-3">
            <div className="text-[14px] font-semibold text-[var(--text-1)]">
              需要先配置音乐服务地址
            </div>
            <p className="text-[12px] text-[var(--text-3)] leading-relaxed">
              Mielle 不内置在线音乐服务器，请先在「音乐设置」中填写自建开源音乐 API 服务地址（如 NeteaseCloudMusicApi），即可扫码导入您的个人歌单。
            </p>
            <button
              type="button"
              onClick={() => {
                setAddPlaylistOpen(false);
                setSettingsModalOpen(true);
              }}
              className="w-full h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold pressable"
            >
              打开音乐设置
            </button>
          </div>
        ) : remotePlaylists.length > 0 ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[12px] text-[var(--text-3)]">
              <span>选择要绑定的歌单（已选 {selectedIds.size}）</span>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.size === remotePlaylists.length
                      ? new Set()
                      : new Set(remotePlaylists.map((p) => p.remoteId))
                  )
                }
                className="text-[var(--text-2)] underline underline-offset-2"
              >
                {selectedIds.size === remotePlaylists.length ? '取消全选' : '全选'}
              </button>
            </div>
            <div className="max-h-[42vh] overflow-y-auto divide-y divide-[var(--divider)] border border-[var(--border)] rounded-[12px]">
              {remotePlaylists.map((pl) => {
                const checked = selectedIds.has(pl.remoteId);
                return (
                  <button
                    key={pl.remoteId}
                    type="button"
                    onClick={() => toggleSelectPlaylist(pl.remoteId)}
                    className="w-full px-3 py-2.5 flex items-center gap-3 text-left hover:bg-[var(--surface-hover)]"
                  >
                    <div className="w-[42px] h-[42px] rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] overflow-hidden shrink-0 flex items-center justify-center">
                      {pl.coverUrl ? (
                        <img
                          src={pl.coverUrl}
                          alt={pl.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Music2 className="w-4 h-4 text-[var(--text-3)]" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-medium text-[var(--text-1)] truncate">
                        {pl.name}
                      </div>
                      <div className="text-[12px] text-[var(--text-3)] tabular-nums">
                        {pl.trackCount} 首
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--on-ink)]'
                          : 'border-[var(--border-deep)]'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[2.2]" />}
                    </div>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={selectedIds.size === 0 || binding}
              onClick={handleBindSelected}
              className="w-full h-[46px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold inline-flex items-center justify-center gap-2 pressable disabled:opacity-40"
            >
              {binding && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{binding ? '正在同步曲目…' : `绑定（${selectedIds.size}）`}</span>
            </button>
          </div>
        ) : (
          <div className="py-3 flex flex-col items-center text-center space-y-3">
            {qrLoading || loadingPlaylists ? (
              <div className="w-[200px] h-[200px] rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] flex flex-col items-center justify-center gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-[var(--text-3)]" />
                <span className="text-[12px] text-[var(--text-3)]">
                  {loadingPlaylists ? '正在加载歌单…' : '正在生成二维码…'}
                </span>
              </div>
            ) : qrError ? (
              <div className="w-full p-4 rounded-[14px] bg-[var(--surface-2)] border border-[var(--border)] space-y-2.5">
                <div className="text-[13px] font-medium text-[var(--text-1)]">{qrError}</div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void startQrFlow(sourceTab)}
                    className="h-[34px] px-4 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-2)] inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>重试</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddPlaylistOpen(false);
                      setSettingsModalOpen(true);
                    }}
                    className="h-[34px] px-4 rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-medium"
                  >
                    检查服务地址
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="relative w-[200px] h-[200px] rounded-[14px] border border-[var(--border)] bg-white p-2 flex items-center justify-center overflow-hidden">
                  {qrImg ? (
                    <img
                      src={qrImg}
                      alt="扫码登录二维码"
                      className={`w-full h-full object-contain ${qrExpired ? 'opacity-25' : ''}`}
                    />
                  ) : (
                    <span className="text-[12px] text-[var(--text-3)]">暂无二维码</span>
                  )}
                  {qrExpired && (
                    <button
                      type="button"
                      onClick={() => void startQrFlow(sourceTab)}
                      className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-white/80 text-[var(--text-1)] text-[13px] font-semibold"
                    >
                      <RefreshCw className="w-5 h-5" />
                      <span>点击刷新二维码</span>
                    </button>
                  )}
                </div>
                <div className="text-[13px] text-[var(--text-2)]">{qrStatusText}</div>
                <div className="text-[11px] text-[var(--text-4)]">
                  扫码凭证仅保存在本地浏览器，不上传至任何第三方服务器
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
