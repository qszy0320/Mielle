import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Disc3,
  FileText,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { BlobImage } from '../components/ui/BlobImage';
import { BottomSheet, Card, ConfirmDialog, SegmentedControl } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { useMusic } from '../context/MusicContext';
import { MusicPlaylist, MusicTrack } from '../types/models';
import { formatAudioTime, formatBytesCompact } from '../utils/music';

type MusicFilterTab = 'all' | 'playlists' | 'local';

interface MusicViewProps {
  onBack: () => void;
}

export const MusicView: React.FC<MusicViewProps> = ({ onBack }) => {
  const { showToast } = useApp();
  const {
    tracks,
    playlists,
    currentTrack,
    hasSession,
    isPlaying,
    localAudioTotalBytes,
    storageWarning,
    setFullPlayerOpen,
    setAddPlaylistOpen,
    setSettingsModalOpen,
    playTrack,
    playPlaylist,
    togglePlay,
    addLocalTracks,
    updateTrackLrc,
    renameTrack,
    deleteTrack,
    refreshPlaylist,
    deletePlaylist,
  } = useMusic();

  const [tab, setTab] = useState<MusicFilterTab>('all');
  const [expandedPlaylistId, setExpandedPlaylistId] = useState<string | null>(null);
  const [refreshingPlaylistId, setRefreshingPlaylistId] = useState<string | null>(null);

  const [playlistMenuTarget, setPlaylistMenuTarget] = useState<MusicPlaylist | null>(null);
  const [unbindConfirmTarget, setUnbindConfirmTarget] = useState<MusicPlaylist | null>(null);

  const [trackMenuTarget, setTrackMenuTarget] = useState<MusicTrack | null>(null);
  const [lrcEditorTarget, setLrcEditorTarget] = useState<MusicTrack | null>(null);
  const [lrcDraft, setLrcDraft] = useState('');
  const [renameTarget, setRenameTarget] = useState<MusicTrack | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTrackTarget, setDeleteTrackTarget] = useState<MusicTrack | null>(null);

  const localImportRef = useRef<HTMLInputElement | null>(null);
  const singleLrcRef = useRef<HTMLInputElement | null>(null);
  const pendingLrcTrackIdRef = useRef<string | null>(null);

  const trackById = useMemo(() => {
    const map = new Map<string, MusicTrack>();
    tracks.forEach((t) => map.set(t.id, t));
    return map;
  }, [tracks]);

  const localTracks = useMemo(() => tracks.filter((t) => t.source === 'local'), [tracks]);

  const handleImportLocal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const res = await addLocalTracks(files);
      if (res.added > 0) {
        showToast(
          res.matchedLrc > 0
            ? `已导入 ${res.added} 首曲目，自动匹配 ${res.matchedLrc} 份歌词`
            : `已导入 ${res.added} 首本地音频`
        );
      } else if (res.matchedLrc > 0) {
        showToast(`已为 ${res.matchedLrc} 首曲目匹配歌词`);
      } else {
        showToast('未检测到支持的音频或 .lrc 歌词文件');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败');
    } finally {
      if (localImportRef.current) localImportRef.current.value = '';
    }
  };

  const handleSingleLrcFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = pendingLrcTrackIdRef.current;
    pendingLrcTrackIdRef.current = null;
    if (!file || !targetId) return;
    try {
      const text = await file.text();
      await updateTrackLrc(targetId, text);
      showToast('已更新 .lrc 歌词');
    } catch {
      showToast('读取 .lrc 文件失败');
    } finally {
      if (singleLrcRef.current) singleLrcRef.current.value = '';
    }
  };

  return (
    <div className="min-h-full pb-[calc(110px+env(safe-area-inset-bottom))] lg:pb-12">
      <SubPageTopBar
        title="音乐"
        onBack={onBack}
        rightAction="custom"
        rightNode={
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setAddPlaylistOpen(true)}
              aria-label="添加歌单或本地音乐"
              className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] pressable"
            >
              <Plus className="w-[21px] h-[21px] stroke-[1.5]" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsModalOpen(true)}
              aria-label="音乐设置"
              className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] pressable"
            >
              <Settings className="w-[19px] h-[19px] stroke-[1.5]" />
            </button>
          </div>
        }
      />

      <input
        ref={localImportRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.flac,.m4a,.wav,.ogg,.lrc"
        onChange={handleImportLocal}
        className="hidden"
      />
      <input
        ref={singleLrcRef}
        type="file"
        accept=".lrc,text/plain"
        onChange={handleSingleLrcFile}
        className="hidden"
      />

      <div className="max-w-[720px] mx-auto px-[16px] pt-3 space-y-4">
        {storageWarning && (
          <div className="px-3.5 py-2.5 rounded-[12px] bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text-2)] leading-relaxed">
            本地音频占用已超过 300MB（当前 {formatBytesCompact(localAudioTotalBytes)}），建议适时清理不再收听的文件。
          </div>
        )}

        {hasSession && currentTrack && (
          <Card className="p-3 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setFullPlayerOpen(true)}
              className="flex items-center gap-3 flex-1 min-w-0 text-left"
            >
              <div
                className={`w-[44px] h-[44px] rounded-full border border-[var(--border)] bg-[var(--surface-2)] overflow-hidden shrink-0 flex items-center justify-center animate-music-spin ${
                  !isPlaying ? '[animation-play-state:paused]' : ''
                }`}
              >
                {currentTrack.coverImageId || currentTrack.coverUrl ? (
                  <BlobImage
                    imageId={currentTrack.coverImageId}
                    srcFallback={currentTrack.coverUrl}
                    variant="thumb"
                    lazy={false}
                    alt={currentTrack.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Disc3 className="w-5 h-5 stroke-[1.5] text-[var(--text-2)]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-[var(--text-1)] truncate">
                  {currentTrack.title}
                </div>
                <div className="text-[12px] text-[var(--text-3)] truncate">
                  {isPlaying ? '正在播放' : '已暂停'} · {currentTrack.artist}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? '暂停' : '播放'}
              className="w-[36px] h-[36px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] flex items-center justify-center shrink-0 pressable"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 stroke-[2]" />
              ) : (
                <Play className="w-4 h-4 stroke-[2] translate-x-[0.5px]" />
              )}
            </button>
          </Card>
        )}

        <SegmentedControl<MusicFilterTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'all', label: '全部' },
            { value: 'playlists', label: '歌单' },
            { value: 'local', label: '本地' },
          ]}
        />

        {/* 歌单区块 */}
        {(tab === 'all' || tab === 'playlists') && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-[13px] font-medium text-[var(--text-3)]">
                我的歌单（{playlists.length}）
              </h3>
              <button
                type="button"
                onClick={() => setAddPlaylistOpen(true)}
                className="text-[12px] text-[var(--text-2)] inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>添加歌单</span>
              </button>
            </div>

            {playlists.length === 0 ? (
              <button
                type="button"
                onClick={() => setAddPlaylistOpen(true)}
                className="w-full py-7 rounded-[16px] border border-dashed border-[var(--border-deep)] bg-[var(--surface)] flex flex-col items-center justify-center gap-2 text-[var(--text-3)] hover:bg-[var(--surface-hover)] pressable"
              >
                <Plus className="w-5 h-5 stroke-[1.5]" />
                <span className="text-[13px]">添加在线歌单（网易云 / QQ）</span>
              </button>
            ) : (
              <div className="space-y-2.5">
                {playlists.map((pl) => {
                  const isExpanded = expandedPlaylistId === pl.id;
                  const plTracks = pl.trackIds
                    .map((id) => trackById.get(id))
                    .filter((t): t is MusicTrack => !!t);
                  const platformLabel =
                    pl.platform === 'netease'
                      ? '网易云'
                      : pl.platform === 'qq'
                      ? 'QQ 音乐'
                      : '本地';

                  return (
                    <Card key={pl.id} className="p-0 overflow-hidden">
                      <div className="p-3.5 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPlaylistId(isExpanded ? null : pl.id)
                          }
                          className="flex items-center gap-3 flex-1 min-w-0 text-left"
                        >
                          <div className="w-[52px] h-[52px] rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] overflow-hidden shrink-0 flex items-center justify-center">
                            {pl.coverUrl ? (
                              <img
                                src={pl.coverUrl}
                                alt={pl.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Music2 className="w-5 h-5 text-[var(--text-3)]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[15px] font-semibold text-[var(--text-1)] truncate">
                              {pl.name}
                            </div>
                            <div className="mt-0.5 text-[12px] text-[var(--text-3)] tabular-nums flex items-center gap-1.5">
                              <span>{platformLabel}</span>
                              <span>·</span>
                              <span>{pl.trackIds.length} 首</span>
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => void playPlaylist(pl.id)}
                          aria-label={`播放歌单 ${pl.name}`}
                          className="w-[34px] h-[34px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] flex items-center justify-center shrink-0 pressable"
                        >
                          <Play className="w-3.5 h-3.5 stroke-[2] translate-x-[0.5px]" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setPlaylistMenuTarget(pl)}
                          aria-label="歌单操作"
                          className="w-[32px] h-[32px] rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] shrink-0"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-[var(--divider)] divide-y divide-[var(--divider)] max-h-[280px] overflow-y-auto">
                          {plTracks.length === 0 ? (
                            <div className="py-5 text-center text-[12px] text-[var(--text-3)]">
                              暂无曲目，请尝试刷新歌单
                            </div>
                          ) : (
                            plTracks.map((trk, idx) => {
                              const active = currentTrack?.id === trk.id;
                              return (
                                <button
                                  key={trk.id}
                                  type="button"
                                  onClick={() => void playTrack(trk, plTracks)}
                                  className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[var(--surface-hover)] ${
                                    active ? 'bg-[var(--surface-2)]/60' : ''
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <span className="text-[11px] text-[var(--text-4)] tabular-nums w-5 shrink-0">
                                      {idx + 1}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div
                                        className={`text-[13px] truncate ${
                                          active
                                            ? 'font-semibold text-[var(--text-1)]'
                                            : 'text-[var(--text-2)]'
                                        }`}
                                      >
                                        {trk.title}
                                      </div>
                                      <div className="text-[11px] text-[var(--text-3)] truncate">
                                        {trk.artist}
                                      </div>
                                    </div>
                                  </div>
                                  {trk.duration && (
                                    <span className="text-[11px] text-[var(--text-4)] tabular-nums ml-2 shrink-0">
                                      {formatAudioTime(trk.duration)}
                                    </span>
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* 本地音频区块 */}
        {(tab === 'all' || tab === 'local') && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-[13px] font-medium text-[var(--text-3)] tabular-nums">
                本地音乐（{localTracks.length}）
                {localAudioTotalBytes > 0 ? ` · ${formatBytesCompact(localAudioTotalBytes)}` : ''}
              </h3>
              <button
                type="button"
                onClick={() => localImportRef.current?.click()}
                className="text-[12px] text-[var(--text-2)] inline-flex items-center gap-1"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>导入音频 / .lrc</span>
              </button>
            </div>

            {localTracks.length === 0 ? (
              <button
                type="button"
                onClick={() => localImportRef.current?.click()}
                className="w-full py-7 rounded-[16px] border border-dashed border-[var(--border-deep)] bg-[var(--surface)] flex flex-col items-center justify-center gap-2 text-[var(--text-3)] hover:bg-[var(--surface-hover)] pressable"
              >
                <Upload className="w-5 h-5 stroke-[1.5]" />
                <span className="text-[13px]">导入本地 MP3 / FLAC / M4A 与同名 .lrc 歌词</span>
              </button>
            ) : (
              <Card className="p-0 overflow-hidden divide-y divide-[var(--divider)]">
                {localTracks.map((trk) => {
                  const active = currentTrack?.id === trk.id;
                  return (
                    <div
                      key={trk.id}
                      className={`px-3.5 py-2.5 flex items-center gap-3 ${
                        active ? 'bg-[var(--surface-2)]/60' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void playTrack(trk, localTracks)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left"
                      >
                        <div className="w-[38px] h-[38px] rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] flex items-center justify-center shrink-0">
                          {active && isPlaying ? (
                            <div className="flex items-end gap-[2px] h-3.5">
                              <span className="w-[2px] h-full bg-[var(--text-1)] animate-music-bar-1" />
                              <span className="w-[2px] h-full bg-[var(--text-1)] animate-music-bar-2" />
                            </div>
                          ) : (
                            <Music2 className="w-4 h-4 text-[var(--text-3)]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div
                            className={`text-[14px] truncate ${
                              active
                                ? 'font-semibold text-[var(--text-1)]'
                                : 'font-medium text-[var(--text-1)]'
                            }`}
                          >
                            {trk.title}
                          </div>
                          <div className="text-[11px] text-[var(--text-3)] truncate tabular-nums">
                            {trk.artist}
                            {trk.bytes ? ` · ${formatBytesCompact(trk.bytes)}` : ''}
                            {trk.lyrics ? ' · 含歌词' : ''}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTrackMenuTarget(trk)}
                        aria-label="曲目选项"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] shrink-0"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </Card>
            )}
          </section>
        )}
      </div>

      {/* 歌单操作面板 */}
      <BottomSheet
        open={!!playlistMenuTarget}
        onClose={() => setPlaylistMenuTarget(null)}
        title={playlistMenuTarget?.name || '歌单操作'}
      >
        {playlistMenuTarget && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const id = playlistMenuTarget.id;
                setPlaylistMenuTarget(null);
                void playPlaylist(id);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center gap-2.5 text-[14px] text-[var(--text-1)]"
            >
              <Play className="w-4 h-4 stroke-[1.75]" />
              <span>播放歌单</span>
            </button>
            {playlistMenuTarget.platform !== 'local' && (
              <button
                type="button"
                disabled={refreshingPlaylistId === playlistMenuTarget.id}
                onClick={async () => {
                  const pl = playlistMenuTarget;
                  setPlaylistMenuTarget(null);
                  setRefreshingPlaylistId(pl.id);
                  try {
                    await refreshPlaylist(pl.id);
                    showToast('已刷新歌单曲目');
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : '刷新失败');
                  } finally {
                    setRefreshingPlaylistId(null);
                  }
                }}
                className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center gap-2.5 text-[14px] text-[var(--text-1)]"
              >
                <RefreshCw className="w-4 h-4 stroke-[1.75]" />
                <span>刷新曲目列表</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const pl = playlistMenuTarget;
                setPlaylistMenuTarget(null);
                setUnbindConfirmTarget(pl);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center gap-2.5 text-[14px] text-[var(--text-3)]"
            >
              <Trash2 className="w-4 h-4 stroke-[1.75]" />
              <span>解绑歌单</span>
            </button>
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!unbindConfirmTarget}
        title="解绑歌单"
        description={`确定将「${unbindConfirmTarget?.name || ''}」从当前列表移除吗？`}
        confirmLabel="移除"
        onCancel={() => setUnbindConfirmTarget(null)}
        onConfirm={async () => {
          if (unbindConfirmTarget) {
            await deletePlaylist(unbindConfirmTarget.id);
            showToast('已解绑歌单');
          }
          setUnbindConfirmTarget(null);
        }}
      />

      {/* 本地曲目操作面板 */}
      <BottomSheet
        open={!!trackMenuTarget}
        onClose={() => setTrackMenuTarget(null)}
        title={trackMenuTarget?.title || '曲目操作'}
      >
        {trackMenuTarget && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                pendingLrcTrackIdRef.current = trackMenuTarget.id;
                setTrackMenuTarget(null);
                singleLrcRef.current?.click();
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center gap-2.5 text-[14px] text-[var(--text-1)]"
            >
              <Upload className="w-4 h-4 stroke-[1.75]" />
              <span>导入 / 替换 .lrc 歌词文件</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setLrcEditorTarget(trackMenuTarget);
                setLrcDraft(trackMenuTarget.lyrics || '');
                setTrackMenuTarget(null);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center gap-2.5 text-[14px] text-[var(--text-1)]"
            >
              <FileText className="w-4 h-4 stroke-[1.75]" />
              <span>编辑 / 粘贴歌词文本</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setRenameTarget(trackMenuTarget);
                setRenameDraft(trackMenuTarget.title);
                setTrackMenuTarget(null);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center gap-2.5 text-[14px] text-[var(--text-1)]"
            >
              <span>重命名曲目</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const tr = trackMenuTarget;
                setTrackMenuTarget(null);
                setDeleteTrackTarget(tr);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center gap-2.5 text-[14px] text-[var(--text-3)]"
            >
              <Trash2 className="w-4 h-4 stroke-[1.75]" />
              <span>删除曲目</span>
            </button>
          </div>
        )}
      </BottomSheet>

      {/* 粘贴 / 编辑歌词弹窗 */}
      <BottomSheet
        open={!!lrcEditorTarget}
        onClose={() => setLrcEditorTarget(null)}
        title={`歌词 · ${lrcEditorTarget?.title || ''}`}
      >
        <div className="space-y-3">
          <textarea
            rows={8}
            value={lrcDraft}
            onChange={(e) => setLrcDraft(e.target.value)}
            placeholder="[00:12.34] 粘贴 .lrc 时间轴歌词或纯文本歌词..."
            className="w-full p-3 rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface-2)] text-[13px] text-[var(--text-1)] leading-relaxed resize-none"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setLrcEditorTarget(null)}
              className="flex-1 h-[42px] rounded-full border border-[var(--border-deep)] text-[13px] text-[var(--text-2)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={async () => {
                if (lrcEditorTarget) {
                  await updateTrackLrc(lrcEditorTarget.id, lrcDraft);
                  showToast('已保存歌词');
                }
                setLrcEditorTarget(null);
              }}
              className="flex-1 h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
            >
              保存歌词
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* 重命名曲目弹窗 */}
      <BottomSheet
        open={!!renameTarget}
        onClose={() => setRenameTarget(null)}
        title="重命名曲目"
      >
        <div className="space-y-3">
          <input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            placeholder="输入曲目名称"
            className="w-full h-[42px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
          />
          <button
            type="button"
            disabled={!renameDraft.trim()}
            onClick={async () => {
              if (renameTarget && renameDraft.trim()) {
                await renameTrack(renameTarget.id, renameDraft.trim());
                showToast('已重命名');
              }
              setRenameTarget(null);
            }}
            className="w-full h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold disabled:opacity-40"
          >
            确定
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={!!deleteTrackTarget}
        title="删除曲目"
        description={`确定从本地库中删除「${deleteTrackTarget?.title || ''}」吗？`}
        confirmLabel="删除"
        onCancel={() => setDeleteTrackTarget(null)}
        onConfirm={async () => {
          if (deleteTrackTarget) {
            await deleteTrack(deleteTrackTarget.id);
            showToast('已删除曲目');
          }
          setDeleteTrackTarget(null);
        }}
      />
    </div>
  );
};
