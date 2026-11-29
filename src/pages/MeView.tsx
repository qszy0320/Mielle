import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronRight,
  Cloud,
  Database,
  Feather,
  FolderKanban,
  Gift,
  HelpCircle,
  History,
  Image as ImageIcon,
  Layers,
  ListChecks,
  MessageSquare,
  Moon,
  Music2,
  Palette,
  Server,
  Sparkles,
  Tag,
  Trash2,
  User,
} from 'lucide-react';
import { MeToolModalId, MeToolModals } from '../components/modals/MeToolModals';
import { BlobImage } from '../components/ui/BlobImage';
import { BottomSheet, Card, IconGridGroup } from '../components/ui/CommonUI';
import { MainTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { useMusic } from '../context/MusicContext';
import { DEFAULT_GITHUB_SYNC } from '../utils/storage';
import { formatRelativeSyncTime, formatWordCount } from '../utils/format';

interface MeViewProps {
  onOpenApiConfig: () => void;
  onOpenUsageStats: () => void;
  onOpenCharacters: () => void;
  onOpenWorldBooks: () => void;
  onOpenAiPersona: () => void;
  onOpenBgGenSettings: () => void;
  onOpenStyles: () => void;
  onOpenAppearanceSchemes: () => void;
  onOpenThemeColors: () => void;
  onOpenCoverGallery: () => void;
  onOpenDataSync: () => void;
  onOpenBackupRestore: () => void;
  onOpenAboutHelp: () => void;
  onOpenMusic: () => void;
  onOpenBookDetail: (bookId: string) => void;
  onOpenReader: (bookId: string) => void;
  scrolled?: boolean;
}

export const MeView: React.FC<MeViewProps> = ({
  onOpenApiConfig,
  onOpenUsageStats,
  onOpenCharacters,
  onOpenWorldBooks,
  onOpenAiPersona,
  onOpenBgGenSettings,
  onOpenStyles,
  onOpenAppearanceSchemes,
  onOpenThemeColors,
  onOpenCoverGallery,
  onOpenDataSync,
  onOpenBackupRestore,
  onOpenAboutHelp,
  onOpenMusic,
  onOpenBookDetail,
  onOpenReader,
  scrolled = false,
}) => {
  const {
    books,
    characters,
    aiPersona,
    sessions,
    readingSpeedInfo,
    settings,
    logs,
    clearAllData,
    updateSettings,
    showToast,
  } = useApp();
  const {
    tracks: musicTracks,
    playlists: musicPlaylists,
    hasSession: hasMusicSession,
    isPlaying: musicPlaying,
    currentTrack: musicTrack,
  } = useMusic();

  const [activeModal, setActiveModal] = useState<MeToolModalId>(null);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [clearConfirmInput, setClearConfirmInput] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);

  const monthGeneratedWords = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return logs
      .filter((l) => l.createdAt >= monthStart)
      .reduce((acc, l) => acc + (l.wordsGenerated || 0), 0);
  }, [logs]);

  const monthFmt = formatWordCount(monthGeneratedWords);
  const initialChar = (settings.nickname || 'M').slice(0, 1);

  const syncLabel =
    settings.githubSync.lastStatus === 'syncing'
      ? '同步中…'
      : settings.githubSync.lastStatus === 'error'
      ? '同步失败'
      : formatRelativeSyncTime(settings.githubSync.lastSyncedAt || settings.lastSyncAt);

  return (
    <div className="pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-12">
      <MainTopBar
        title="我的"
        rightMode="me"
        scrolled={scrolled}
        onFilterOrSearchClick={() => setActiveModal('search')}
        onMoreClick={() => setMoreOpen(true)}
      />

      <div className="px-[16px] pt-2 space-y-[14px]">
        <button
          type="button"
          onClick={() => setActiveModal('profile')}
          className="w-full py-2 flex items-center gap-3.5 text-left hover:opacity-80 transition-opacity"
        >
          <div className="w-[64px] h-[64px] rounded-full bg-[var(--surface-2)] border border-[var(--border)] overflow-hidden flex items-center justify-center shrink-0">
            {settings.avatarImageId || settings.avatarDataUrl ? (
              <BlobImage
                imageId={settings.avatarImageId}
                srcFallback={settings.avatarDataUrl}
                variant="thumb"
                alt={settings.nickname}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-[22px] font-bold text-[var(--text-2)] select-none">
                {initialChar}
              </span>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[17px] font-semibold text-[var(--text-1)] truncate">
              {settings.nickname}
            </div>
            <div className="mt-0.5 text-[12px] text-[var(--text-3)] tabular-nums">
              {readingSpeedInfo.source === 'manual'
                ? `阅读速度 ${readingSpeedInfo.value} 字/分（手动）`
                : readingSpeedInfo.source === '30d'
                ? `阅读速度 ${readingSpeedInfo.value} 字/分 · 近30天测算`
                : readingSpeedInfo.source === 'history'
                ? `阅读速度 ${readingSpeedInfo.value} 字/分 · 历史测算`
                : '阅读速度样本不足（约按 400 字/分估算）'}
            </div>
          </div>
          <ChevronRight className="w-5 h-5 stroke-[1.5] text-[var(--text-3)] shrink-0" />
        </button>

        <Card
          onClick={() => setActiveModal('gen-history')}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <Gift className="w-[22px] h-[22px] stroke-[1.5] text-[var(--text-1)]" />
            <span className="text-[17px] font-semibold text-[var(--text-1)]">本月生成</span>
          </div>
          <div className="flex items-center gap-1 text-[13px] text-[var(--text-3)] tabular-nums">
            <span>
              {monthFmt.value} {monthFmt.unit}
            </span>
            <ChevronRight className="w-4 h-4 stroke-[1.5]" />
          </div>
        </Card>

        <div className="grid grid-cols-2 gap-[12px]">
          <button
            type="button"
            onClick={onOpenDataSync}
            className="h-[88px] rounded-[16px] bg-[var(--surface)] border border-[var(--border)] px-4 flex items-center gap-3 text-left hover:bg-[var(--surface-hover)] transition-colors"
          >
            <Cloud className="w-[22px] h-[22px] stroke-[1.5] text-[var(--text-2)] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[var(--text-1)]">同步</div>
              <div className="mt-0.5 text-[12px] text-[var(--text-3)] truncate">{syncLabel}</div>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenMusic}
            className="h-[88px] rounded-[16px] bg-[var(--surface)] border border-[var(--border)] px-4 flex items-center gap-3 text-left hover:bg-[var(--surface-hover)] transition-colors"
          >
            {musicPlaying ? (
              <div className="w-[22px] h-[22px] flex items-end justify-center gap-[3px] py-0.5 shrink-0">
                <span className="w-[2.5px] h-full bg-[var(--text-1)] animate-music-bar-1" />
                <span className="w-[2.5px] h-full bg-[var(--text-1)] animate-music-bar-2" />
              </div>
            ) : (
              <Music2 className="w-[22px] h-[22px] stroke-[1.5] text-[var(--text-2)] shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[var(--text-1)]">音乐</div>
              <div className="mt-0.5 text-[12px] text-[var(--text-3)] tabular-nums truncate">
                {hasMusicSession && musicTrack
                  ? `${musicPlaying ? '正在播放' : '已暂停'} · ${musicTrack.title}`
                  : musicTracks.length > 0 || musicPlaylists.length > 0
                  ? `${musicTracks.length} 首 · ${musicPlaylists.length} 个歌单`
                  : '未添加音乐'}
              </div>
            </div>
          </button>
        </div>

        {/* 数据管理：第 7 项角色管理，第 8 项已替换为「文风设定」 */}
        <IconGridGroup
          title="数据管理"
          items={[
            {
              id: 'worldbooks',
              label: '世界书',
              icon: (
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v7" />
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H11" />
                  <circle cx="17" cy="17" r="2.2" />
                  <path d="M17 12.8v1.3M17 19.9v1.3M12.8 17h1.3M19.9 17h1.3M14 14l.9.9M19.1 19.1l.9.9M20 14l-.9.9M14.9 19.1l-.9.9" />
                </svg>
              ),
              onClick: onOpenWorldBooks,
            },
            {
              id: 'tags',
              label: '标签管理',
              icon: <Tag className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('tags'),
            },
            {
              id: 'groups',
              label: '分类管理',
              icon: <FolderKanban className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('groups'),
            },
            {
              id: 'lists',
              label: '书单管理',
              icon: <ListChecks className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('lists'),
            },
            {
              id: 'my-reading',
              label: '我的阅读',
              icon: <BookOpen className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('my-reading'),
            },
            {
              id: 'my-reviews',
              label: '我的书评',
              icon: <MessageSquare className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('my-reviews'),
            },
            {
              id: 'characters',
              label: '角色管理',
              icon: <User className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenCharacters,
            },
            {
              id: 'styles',
              label: '文风设定',
              icon: <Feather className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenStyles,
            },
          ]}
        />

        <IconGridGroup
          title="工具"
          items={[
            {
              id: 'api-cfg',
              label: 'API 配置',
              icon: <Server className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenApiConfig,
            },
            {
              id: 'usage-stats',
              label: '用量统计',
              icon: <BarChart3 className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenUsageStats,
            },
            {
              id: 'templates',
              label: '提示词模板',
              icon: <Sparkles className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('templates'),
            },
            {
              id: 'gen-history',
              label: '生成历史',
              icon: <History className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('gen-history'),
            },
          ]}
        />

        <IconGridGroup
          title="外观"
          items={[
            {
              id: 'app-appearance',
              label: '应用外观',
              icon: <Layers className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenAppearanceSchemes,
            },
            {
              id: 'theme-shade',
              label: '主题配色',
              icon: <Palette className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenThemeColors,
            },
            {
              id: 'reader-theme',
              label: '阅读主题',
              icon: <Moon className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: () => setActiveModal('reader-theme'),
            },
            {
              id: 'cover-gallery',
              label: '封面图集',
              icon: <ImageIcon className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenCoverGallery,
            },
          ]}
        />

        <IconGridGroup
          title="资源"
          items={[
            {
              id: 'sync',
              label: '数据同步',
              icon: <Cloud className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenDataSync,
            },
            {
              id: 'backup',
              label: '备份与恢复',
              icon: <Database className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenBackupRestore,
            },
            {
              id: 'about',
              label: '帮助与关于',
              icon: <HelpCircle className="w-[24px] h-[24px] stroke-[1.5]" />,
              onClick: onOpenAboutHelp,
            },
            {
              id: 'clear',
              label: '清空数据',
              icon: <Trash2 className="w-[24px] h-[24px] stroke-[1.5]" />,
              mutedText: true,
              onClick: () => {
                setClearConfirmInput('');
                setClearDialogOpen(true);
              },
            },
          ]}
        />
      </div>

      <MeToolModals
        activeModal={activeModal}
        onClose={() => setActiveModal(null)}
        onOpenBookDetail={onOpenBookDetail}
        onOpenReader={onOpenReader}
        onOpenApiConfig={onOpenApiConfig}
      />

      <BottomSheet open={moreOpen} onClose={() => setMoreOpen(false)} title="更多设置">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              onOpenAiPersona();
            }}
            className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center justify-between text-left text-[14px] text-[var(--text-1)]"
          >
            <span className="inline-flex items-center gap-2">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="text-[var(--text-3)] shrink-0"
              >
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h10" />
                <path d="M20.2 3.8a2.3 2.3 0 0 1 0 3.2l-5.8 5.8-3.4.7.7-3.4 5.8-5.8a2.3 2.3 0 0 1 2.7-.5z" />
              </svg>
              <span>AI 基础设定</span>
            </span>
            <span className="text-[12px] text-[var(--text-3)]">
              {!aiPersona.enabled ? '已关闭' : aiPersona.isDefault ? '默认' : '自定义'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              onOpenBgGenSettings();
            }}
            className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center justify-between text-left text-[14px] text-[var(--text-1)]"
          >
            <span>后台生成</span>
            <span className="text-[12px] text-[var(--text-3)]">
              {settings.backgroundGen?.enabled !== false ? '已开启' : '已关闭'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              onOpenApiConfig();
            }}
            className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-left text-[14px] text-[var(--text-1)]"
          >
            管理 API 中转站配置
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              onOpenAppearanceSchemes();
            }}
            className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-left text-[14px] text-[var(--text-1)]"
          >
            自定义应用外观与配色
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              onOpenDataSync();
            }}
            className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-left text-[14px] text-[var(--text-1)]"
          >
            GitHub 数据同步
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              onOpenBackupRestore();
            }}
            className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-left text-[14px] text-[var(--text-1)]"
          >
            本地备份与恢复
          </button>
        </div>
      </BottomSheet>

      {clearDialogOpen && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/35" onClick={() => setClearDialogOpen(false)} />
          <div
            role="alertdialog"
            aria-modal="true"
            className="relative w-full max-w-[360px] bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-5 space-y-3"
          >
            <h3 className="text-[17px] font-bold text-[var(--text-1)]">清空全部本地数据</h3>
            <p className="text-[13px] text-[var(--text-3)] leading-relaxed">
              确认后将永久清除本机以下全部内容（此操作不可撤销）：
            </p>
            <div className="p-3 rounded-[10px] bg-[var(--surface-2)] text-[13px] text-[var(--text-2)] tabular-nums space-y-1">
              <div>• 书籍：{books.length} 本</div>
              <div>• 角色：{characters.length} 位</div>
              <div>• 阅读记录：{sessions.length} 条</div>
              <div>
                • 同步配置：{settings.githubSync.repo ? settings.githubSync.repo : '本地连接配置'}
              </div>
            </div>
            <p className="text-[12px] text-[var(--text-3)] leading-relaxed">
              注：本操作仅清除本机浏览器存储，不会删除 GitHub 仓库中的文件。
            </p>
            <div>
              <label className="block text-[12px] text-[var(--text-3)] mb-1.5">
                请输入「清空」二字以确认
              </label>
              <input
                value={clearConfirmInput}
                onChange={(e) => setClearConfirmInput(e.target.value)}
                placeholder="输入：清空"
                className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
            </div>
            <div className="pt-1 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setClearDialogOpen(false)}
                className="h-[42px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-2)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={clearConfirmInput.trim() !== '清空'}
                onClick={async () => {
                  await clearAllData();
                  updateSettings({ lastSyncAt: undefined, githubSync: DEFAULT_GITHUB_SYNC });
                  setClearDialogOpen(false);
                  showToast('已清空本机全部数据');
                }}
                className="h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold disabled:opacity-30"
              >
                确认清空
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
