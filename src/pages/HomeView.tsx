import React, { useMemo, useState } from 'react';
import { ArrowRight, Calendar, ChevronRight, Clock, Edit3, Share2 } from 'lucide-react';
import { BookCover } from '../components/ui/BookCover';
import { BottomSheet, Card, SkeletonCard } from '../components/ui/CommonUI';
import { MainTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { Book } from '../types/models';
import {
  addDays,
  formatDurationChinese,
  formatTimerMMSS,
  formatWordCount,
  toDateKey,
} from '../utils/format';
import {
  buildMergedDailyMap,
  formatRemainingDuration,
  getEffectiveBookProgress,
} from '../utils/readingStats';

interface HomeViewProps {
  onOpenReader: (book: Book) => void;
  onOpenBookDetail: (book: Book) => void;
  onNavigateTab: (tab: 'bookshelf' | 'stats' | 'me') => void;
  onOpenApiConfig: () => void;
  onOpenNewBook: () => void;
  scrolled?: boolean;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onOpenReader,
  onOpenBookDetail,
  onNavigateTab,
  onOpenApiConfig,
  onOpenNewBook,
  scrolled = false,
}) => {
  const {
    loading,
    books,
    chapters,
    sessions,
    bookProgresses,
    dailyStats,
    readingSpeedInfo,
    settings,
    activeApiProfile,
    updateSettings,
    showToast,
  } = useApp();

  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [goalInput, setGoalInput] = useState(String(settings.dailyGoalMinutes || 10));
  const [shareOpen, setShareOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const currentBook = useMemo(() => {
    if (books.length === 0) return undefined;
    const sorted = [...books].sort(
      (a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt)
    );
    return sorted.find((b) => b.status === 'reading') || sorted[0];
  }, [books]);

  const currentBookStats = useMemo(() => {
    if (!currentBook) return null;
    const bookChaps = chapters.filter((c) => c.bookId === currentBook.id);
    const prog = getEffectiveBookProgress(currentBook, chapters, bookProgresses);
    const totalWords = prog.totalWords;
    const remainingWords = Math.max(0, totalWords - prog.wordsReadMax);
    return {
      totalWords,
      chapterCount: bookChaps.length,
      progressPct: prog.percent.toFixed(1),
      progressRatio: prog.ratio,
      remainingText: formatRemainingDuration(remainingWords, totalWords, readingSpeedInfo),
      readDurationText: formatDurationChinese(prog.totalSeconds),
    };
  }, [currentBook, chapters, bookProgresses, readingSpeedInfo]);

  const mergedDailyMap = useMemo(
    () => buildMergedDailyMap(sessions, dailyStats, 'all'),
    [sessions, dailyStats]
  );

  const todaySeconds = useMemo(() => {
    const todayKey = toDateKey(new Date());
    return mergedDailyMap.get(todayKey)?.seconds || 0;
  }, [mergedDailyMap]);

  const goalSeconds = Math.max(60, (settings.dailyGoalMinutes || 10) * 60);
  const goalProgress = Math.min(1, todaySeconds / goalSeconds);

  const last7Days = useMemo(() => {
    const today = new Date();
    const list: { dateKey: string; label: string; seconds: number; words: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(today, -i);
      const key = toDateKey(d);
      const day = mergedDailyMap.get(key);
      list.push({
        dateKey: key,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        seconds: day?.seconds || 0,
        words: day?.words || 0,
      });
    }
    const maxSec = Math.max(1, ...list.map((x) => x.seconds));
    const totalSec = list.reduce((acc, x) => acc + x.seconds, 0);
    const totalWords = list.reduce((acc, x) => acc + x.words, 0);
    return { list, maxSec, totalSec, totalWords };
  }, [mergedDailyMap]);

  const radius = 100;
  const cx = 110;
  const cy = 110;
  const arcStart = 145;
  const arcSweep = 250;
  const toPoint = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
  };
  const buildArcPath = (degStart: number, degSweep: number) => {
    if (degSweep <= 0.1) return '';
    const p1 = toPoint(degStart);
    const p2 = toPoint(degStart + degSweep);
    const large = degSweep > 180 ? 1 : 0;
    return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  };
  const fullArcPath = buildArcPath(arcStart, arcSweep);
  const activeArcPath =
    goalProgress > 0 ? buildArcPath(arcStart, Math.max(2, arcSweep * goalProgress)) : '';

  const handleSaveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const mins = Math.max(1, Math.min(600, parseInt(goalInput, 10) || 10));
    updateSettings({ dailyGoalMinutes: mins });
    setGoalModalOpen(false);
    showToast(`今日目标已更新为 ${mins} 分钟`);
  };

  const handleStartReading = () => {
    if (currentBook) {
      onOpenReader(currentBook);
    } else {
      onOpenNewBook();
    }
  };

  const wordSummary = formatWordCount(last7Days.totalWords);
  const total7DaysMinutes = Math.round(last7Days.totalSec / 60);

  return (
    <div className="pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-12">
      <MainTopBar
        title="首页"
        rightMode="single-more"
        scrolled={scrolled}
        onMoreClick={() => setMoreMenuOpen(true)}
      />

      <div className="px-[16px] pt-2 space-y-[14px]">
        {!activeApiProfile && (
          <button
            type="button"
            onClick={onOpenApiConfig}
            className="w-full flex items-center justify-between px-4 py-3 rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface)] text-left hover:bg-[var(--surface-hover)] transition-colors"
          >
            <span className="text-[13px] text-[var(--text-2)]">请先配置 API 才能使用 AI 生成</span>
            <span className="text-[12px] font-semibold text-[var(--text-1)] flex items-center gap-0.5 shrink-0 ml-2">
              去配置 <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </button>
        )}

        {loading ? (
          <>
            <SkeletonCard lines={3} />
            <SkeletonCard lines={4} />
          </>
        ) : (
          <>
            <div>
              {currentBook && currentBookStats ? (
                <div>
                  <Card className="relative z-10">
                    <div className="flex items-center justify-between mb-3.5">
                      <button
                        type="button"
                        onClick={() => onNavigateTab('bookshelf')}
                        className="text-[15px] font-semibold text-[var(--text-1)] flex items-center gap-0.5 hover:opacity-70"
                      >
                        <span>正在读</span>
                        <ChevronRight className="w-4 h-4 stroke-[1.75]" />
                      </button>
                    </div>

                    <div
                      onClick={() => onOpenBookDetail(currentBook)}
                      className="flex gap-3.5 cursor-pointer"
                    >
                      <BookCover book={currentBook} width={80} height={104} radius={8} />
                      <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                        <div>
                          <h2 className="text-[19px] font-bold text-[var(--text-1)] truncate leading-snug">
                            {currentBook.title}
                          </h2>
                          {currentBook.author && (
                            <p className="mt-1 text-[13px] text-[var(--text-3)] truncate">
                              {currentBook.author}
                            </p>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[12px] text-[var(--text-3)] tabular-nums">
                            <span>{currentBookStats.remainingText}</span>
                            <span>{currentBookStats.progressPct}%</span>
                          </div>
                          <div className="w-full h-[6px] rounded-full bg-[var(--surface-2)] overflow-hidden">
                            <div
                              className="h-full bg-[var(--ink)] rounded-full transition-all"
                              style={{
                                width: `${Math.max(
                                  currentBookStats.progressRatio > 0 ? 3 : 0,
                                  Math.min(100, currentBookStats.progressRatio * 100)
                                )}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 pt-3.5 border-t border-[var(--divider)] flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-[13px] text-[var(--text-3)] tabular-nums">
                        <Clock className="w-[15px] h-[15px] stroke-[1.5] text-[var(--text-3)]" />
                        <span>已读 {currentBookStats.readDurationText}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenReader(currentBook)}
                        className="text-[13px] font-semibold text-[var(--text-1)] flex items-center gap-1 hover:opacity-70"
                      >
                        <span>继续阅读</span>
                        <ArrowRight className="w-3.5 h-3.5 stroke-[2]" />
                      </button>
                    </div>
                  </Card>
                  <div className="mx-[10px] h-[5px] bg-[var(--surface)] border-x border-b border-[var(--border)] rounded-b-[14px]" />
                  <div className="mx-[20px] h-[4px] bg-[var(--surface)] border-x border-b border-[var(--divider)] rounded-b-[12px]" />
                </div>
              ) : (
                <Card className="py-8 text-center">
                  <div className="mx-auto w-[56px] h-[72px] rounded-[6px] border border-dashed border-[var(--border-deep)] flex items-center justify-center text-[var(--text-4)] text-[12px] mb-3">
                    空
                  </div>
                  <p className="text-[15px] font-semibold text-[var(--text-1)]">暂无正在阅读的书籍</p>
                  <p className="mt-1 text-[13px] text-[var(--text-3)]">
                    创建你的第一部小说或导入书稿开始创作与阅读
                  </p>
                  <button
                    type="button"
                    onClick={onOpenNewBook}
                    className="mt-4 px-5 h-[40px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold hover:opacity-90"
                  >
                    新建书籍
                  </button>
                </Card>
              )}
            </div>

            <Card>
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-[17px] font-bold text-[var(--text-1)]">今日目标</h2>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('stats')}
                    aria-label="阅读日历统计"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
                  >
                    <Calendar className="w-[18px] h-[18px] stroke-[1.5]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareOpen(true)}
                    aria-label="分享今日阅读"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
                  >
                    <Share2 className="w-[18px] h-[18px] stroke-[1.5]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGoalInput(String(settings.dailyGoalMinutes));
                      setGoalModalOpen(true);
                    }}
                    aria-label="修改今日目标"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
                  >
                    <Edit3 className="w-[18px] h-[18px] stroke-[1.5]" />
                  </button>
                </div>
              </div>

              <div className="relative mx-auto w-[220px] h-[196px] flex flex-col items-center justify-center">
                <svg
                  width="220"
                  height="220"
                  viewBox="0 0 220 220"
                  className="absolute inset-0 pointer-events-none"
                >
                  <path
                    d={fullArcPath}
                    fill="none"
                    stroke="var(--surface-2)"
                    strokeWidth="10"
                    strokeLinecap="round"
                  />
                  {activeArcPath && (
                    <path
                      d={activeArcPath}
                      fill="none"
                      stroke="var(--ink)"
                      strokeWidth="10"
                      strokeLinecap="round"
                    />
                  )}
                </svg>

                <div className="relative z-10 text-center pt-5">
                  <div className="text-[12px] text-[var(--text-3)]">今日阅读进度</div>
                  <div className="mt-0.5 text-[56px] font-extrabold text-[var(--text-1)] leading-[1.05] tracking-[-0.03em] tabular-nums">
                    {formatTimerMMSS(todaySeconds)}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setGoalInput(String(settings.dailyGoalMinutes));
                      setGoalModalOpen(true);
                    }}
                    className="mt-1.5 inline-flex items-center text-[13px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                  >
                    <span>（目标 {settings.dailyGoalMinutes} 分钟）</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-1 flex justify-center">
                <button
                  type="button"
                  onClick={handleStartReading}
                  className="w-[62%] h-[48px] rounded-[24px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold hover:opacity-90 active:scale-[0.98] transition-all"
                >
                  {currentBook ? '开始阅读' : '创建第一本书'}
                </button>
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between">
                <span className="text-[15px] text-[var(--text-3)]">近 7 日</span>
                <div className="flex items-end gap-[6px] h-[36px]">
                  {last7Days.list.map((d) => {
                    const hasData = d.seconds > 0;
                    const heightPx = hasData
                      ? Math.max(6, Math.round((d.seconds / last7Days.maxSec) * 32))
                      : 3;
                    return (
                      <div
                        key={d.dateKey}
                        title={`${d.label}：${formatDurationChinese(d.seconds)}`}
                        style={{ height: `${heightPx}px` }}
                        className={`w-[18px] rounded-[3px] transition-all ${
                          hasData ? 'bg-[var(--ink)]' : 'bg-[var(--border)]'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-4">
                <div>
                  <div className="flex items-baseline gap-1 tabular-nums">
                    <span className="text-[22px] font-bold text-[var(--text-1)]">
                      {total7DaysMinutes}
                    </span>
                    <span className="text-[12px] text-[var(--text-3)]">分钟</span>
                  </div>
                  <div className="mt-0.5 text-[12px] text-[var(--text-3)]">累计时长</div>
                </div>
                <div>
                  <div className="flex items-baseline gap-1 tabular-nums">
                    <span className="text-[22px] font-bold text-[var(--text-1)]">
                      {wordSummary.value}
                    </span>
                    <span className="text-[12px] text-[var(--text-3)]">{wordSummary.unit}</span>
                  </div>
                  <div className="mt-0.5 text-[12px] text-[var(--text-3)]">累计字数</div>
                </div>
              </div>
            </Card>
          </>
        )}
      </div>

      <BottomSheet
        open={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        title="设定今日阅读目标"
      >
        <form onSubmit={handleSaveGoal} className="space-y-4">
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">
              每日目标时长（分钟）
            </label>
            <input
              type="number"
              min={1}
              max={600}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[16px] text-[var(--text-1)] tabular-nums focus:border-[var(--ink)]"
            />
          </div>
          <div className="flex gap-2">
            {[10, 20, 30, 45, 60].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setGoalInput(String(m))}
                className={`flex-1 h-[36px] rounded-full text-[13px] border ${
                  Number(goalInput) === m
                    ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)]'
                    : 'bg-[var(--surface)] text-[var(--text-2)] border-[var(--border-deep)]'
                }`}
              >
                {m}分
              </button>
            ))}
          </div>
          <button
            type="submit"
            className="w-full h-[48px] rounded-[24px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold"
          >
            保存目标
          </button>
        </form>
      </BottomSheet>

      <BottomSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title="今日阅读摘要"
      >
        <div className="border border-[var(--border)] rounded-[16px] p-5 space-y-4 bg-[var(--surface)]">
          <div className="text-[12px] text-[var(--text-3)]">{toDateKey(new Date())} · Mielle</div>
          <div className="text-[28px] font-extrabold text-[var(--text-1)] tabular-nums">
            {formatTimerMMSS(todaySeconds)}
          </div>
          <p className="text-[13px] text-[var(--text-3)]">
            今日阅读进度已完成 {Math.round(goalProgress * 100)}%（目标 {settings.dailyGoalMinutes} 分钟）
            {currentBook ? `，正在阅读《${currentBook.title}》` : ''}。
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const text = `【Mielle 阅读记录 ${toDateKey(new Date())}】今日已阅读 ${formatDurationChinese(
              todaySeconds
            )}（目标 ${settings.dailyGoalMinutes} 分钟）${
              currentBook ? `，在读《${currentBook.title}》` : ''
            }。`;
            navigator.clipboard?.writeText(text);
            showToast('已复制阅读打卡文案');
            setShareOpen(false);
          }}
          className="mt-4 w-full h-[48px] rounded-[24px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold"
        >
          复制打卡文案
        </button>
      </BottomSheet>

      <BottomSheet open={moreMenuOpen} onClose={() => setMoreMenuOpen(false)} title="首页操作">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setMoreMenuOpen(false);
              onOpenNewBook();
            }}
            className="w-full h-[48px] px-4 rounded-[12px] border border-[var(--border)] text-left text-[15px] text-[var(--text-1)] hover:bg-[var(--surface-hover)]"
          >
            新建小说书稿
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreMenuOpen(false);
              onOpenApiConfig();
            }}
            className="w-full h-[48px] px-4 rounded-[12px] border border-[var(--border)] text-left text-[15px] text-[var(--text-1)] hover:bg-[var(--surface-hover)]"
          >
            API 接口配置
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreMenuOpen(false);
              onNavigateTab('bookshelf');
            }}
            className="w-full h-[48px] px-4 rounded-[12px] border border-[var(--border)] text-left text-[15px] text-[var(--text-1)] hover:bg-[var(--surface-hover)]"
          >
            进入书架管理
          </button>
        </div>
      </BottomSheet>
    </div>
  );
};
