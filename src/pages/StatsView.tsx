import React, { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart2,
  BookCheck,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Flame,
  Layers,
  TrendingUp,
} from 'lucide-react';
import { BottomSheet, Card, SegmentedControl, StatGridCell } from '../components/ui/CommonUI';
import { MainTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { downloadTextFile } from '../services/syncExport';
import { StatsRangeType } from '../types/models';
import {
  formatDeltaLabel,
  formatDurationChinese,
  formatWordCount,
  getPeriodRange,
  toDateKey,
} from '../utils/format';
import {
  buildMergedDailyMap,
  computeQuantileHeatmap,
  computeTrendBuckets,
  computeWindowReadingMetrics,
  getBreakdownForSelection,
  TrendBucketPoint,
} from '../utils/readingStats';

const RANGE_OPTIONS: { value: StatsRangeType; label: string }[] = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'year', label: '年' },
  { value: 'total', label: '总' },
];

const HEATMAP_OPACITIES = [0.06, 0.22, 0.45, 0.72, 1];

type BreakdownSelection =
  | { kind: 'day'; dateKey: string; title: string }
  | { kind: 'hour'; dateKey: string; hour: number; title: string }
  | { kind: 'month'; monthPrefix: string; title: string };

export const StatsView: React.FC<{ scrolled?: boolean }> = ({ scrolled = false }) => {
  const {
    books,
    sessions,
    bookProgresses,
    dailyStats,
    notes,
    settings,
    updateSettings,
    showToast,
  } = useApp();

  const [rangeType, setRangeType] = useState<StatsRangeType>('week');
  const [periodOffset, setPeriodOffset] = useState(0);
  const [chartMode, setChartMode] = useState<'bar' | 'line'>('bar');
  const [filterBookId, setFilterBookId] = useState<string>('all');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [selectedHeatmapDay, setSelectedHeatmapDay] = useState<{ date: string; seconds: number } | null>(null);
  const [breakdownSelection, setBreakdownSelection] = useState<BreakdownSelection | null>(null);

  const avgMode = settings.statsAvgMode === 'calendar' ? 'calendar' : 'active';
  const period = useMemo(() => getPeriodRange(rangeType, periodOffset), [rangeType, periodOffset]);

  const mergedDailyMap = useMemo(
    () => buildMergedDailyMap(sessions, dailyStats, filterBookId),
    [sessions, dailyStats, filterBookId]
  );

  const curr = useMemo(
    () =>
      computeWindowReadingMetrics({
        start: period.start,
        end: period.end,
        rangeType,
        mergedDailyMap,
        books,
        bookProgresses,
        notes,
        filterBookId,
        avgMode,
      }),
    [period.start, period.end, rangeType, mergedDailyMap, books, bookProgresses, notes, filterBookId, avgMode]
  );

  const prev = useMemo(
    () =>
      computeWindowReadingMetrics({
        start: period.prevStart,
        end: period.prevEnd,
        rangeType,
        mergedDailyMap,
        books,
        bookProgresses,
        notes,
        filterBookId,
        avgMode,
      }),
    [period.prevStart, period.prevEnd, rangeType, mergedDailyMap, books, bookProgresses, notes, filterBookId, avgMode]
  );

  const isTotal = rangeType === 'total';

  const trendPoints = useMemo(
    () =>
      computeTrendBuckets({
        rangeType,
        start: period.start,
        end: period.end,
        sessions,
        mergedDailyMap,
        filterBookId,
      }),
    [rangeType, period.start, period.end, sessions, mergedDailyMap, filterBookId]
  );

  const hasTrendData = trendPoints.some((p) => p.seconds > 0);
  const maxTrendMin = Math.max(1, ...trendPoints.map((p) => p.minutes));

  const heatmapYear = rangeType === 'year' ? period.start.getFullYear() : new Date().getFullYear();
  const heatmapResult = useMemo(
    () => computeQuantileHeatmap(mergedDailyMap, heatmapYear),
    [mergedDailyMap, heatmapYear]
  );

  const breakdownItems = useMemo(() => {
    if (!breakdownSelection) return [];
    return getBreakdownForSelection({
      selection: breakdownSelection,
      sessions,
      mergedDailyMap,
      books,
      filterBookId,
    });
  }, [breakdownSelection, sessions, mergedDailyMap, books, filterBookId]);

  const breakdownTotals = useMemo(
    () => ({
      seconds: breakdownItems.reduce((acc, item) => acc + item.seconds, 0),
      words: breakdownItems.reduce((acc, item) => acc + item.words, 0),
    }),
    [breakdownItems]
  );

  const handleSelectTrendPoint = (pt: TrendBucketPoint) => {
    if (pt.seconds <= 0) return;
    if (pt.kind === 'hour' && pt.dateKey && pt.hour !== undefined) {
      setBreakdownSelection({
        kind: 'hour',
        dateKey: pt.dateKey,
        hour: pt.hour,
        title: `${pt.dateKey} ${String(pt.hour).padStart(2, '0')}:00–${String(pt.hour).padStart(
          2,
          '0'
        )}:59 阅读明细`,
      });
    } else if (pt.kind === 'month' && pt.monthPrefix) {
      setBreakdownSelection({
        kind: 'month',
        monthPrefix: pt.monthPrefix,
        title: `${pt.fullLabel}阅读明细`,
      });
    } else if (pt.dateKey) {
      setBreakdownSelection({
        kind: 'day',
        dateKey: pt.dateKey,
        title: `${pt.dateKey} 阅读明细`,
      });
    }
  };

  const wordsFmt = formatWordCount(curr.totalWords);
  const [t1, t2, t3] = heatmapResult.thresholds;

  return (
    <div className="pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-12">
      <MainTopBar
        title="阅读统计"
        rightMode="stats"
        scrolled={scrolled}
        filterActive={filterBookId !== 'all'}
        onFilterOrSearchClick={() => setFilterSheetOpen(true)}
        onMoreClick={() => setMoreSheetOpen(true)}
      />

      <div className="px-[16px] pt-2 space-y-[14px]">
        <SegmentedControl
          options={RANGE_OPTIONS}
          value={rangeType}
          onChange={(val) => {
            setRangeType(val);
            setPeriodOffset(0);
          }}
        />

        <div className="flex items-center justify-between py-1">
          <button
            type="button"
            disabled={isTotal}
            onClick={() => setPeriodOffset((p) => p - 1)}
            aria-label="上一周期"
            className="w-[36px] h-[36px] rounded-full border border-[var(--border)] bg-[var(--surface)] flex items-center justify-center text-[var(--text-1)] disabled:opacity-30 hover:bg-[var(--surface-hover)]"
          >
            <ChevronLeft className="w-4 h-4 stroke-[1.75]" />
          </button>

          <span className="text-[15px] font-semibold text-[var(--text-1)] tabular-nums">
            {period.label}
          </span>

          <button
            type="button"
            disabled={isTotal || periodOffset >= 0}
            onClick={() => setPeriodOffset((p) => Math.min(0, p + 1))}
            aria-label="下一周期"
            className="w-[36px] h-[36px] rounded-full border border-[var(--border)] bg-[var(--surface)] flex items-center justify-center text-[var(--text-1)] disabled:opacity-30 hover:bg-[var(--surface-hover)]"
          >
            <ChevronRight className="w-4 h-4 stroke-[1.75]" />
          </button>
        </div>

        <Card className="p-[20px]">
          <div className="flex items-center justify-between pb-4 mb-4 border-b border-[var(--divider)]">
            <span className="text-[12px] text-[var(--text-3)]">
              {filterBookId === 'all'
                ? '全部书籍统计'
                : `筛选：《${books.find((b) => b.id === filterBookId)?.title || '未知书籍'}》`}
            </span>
            <div className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] p-[2px]">
              {[
                { id: 'active' as const, label: '有效日均' },
                { id: 'calendar' as const, label: '自然日均' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateSettings({ statsAvgMode: opt.id })}
                  className={`px-2.5 h-[24px] rounded-full text-[11px] transition-colors ${
                    avgMode === opt.id
                      ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold border border-[var(--border)]'
                      : 'text-[var(--text-3)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-[24px] gap-y-[28px]">
            <StatGridCell
              value={curr.totalMinutes}
              unit="分钟"
              icon={<Clock className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="阅读时间"
              delta={formatDeltaLabel(curr.totalMinutes, prev.totalMinutes, isTotal)}
            />
            <StatGridCell
              value={curr.activeDays}
              unit="天"
              icon={<CalendarDays className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="阅读天数"
              delta={formatDeltaLabel(curr.activeDays, prev.activeDays, isTotal)}
            />
            <StatGridCell
              value={curr.avgDayMinutes}
              unit="分钟"
              icon={<Activity className="w-[14px] h-[14px] stroke-[1.5]" />}
              label={avgMode === 'calendar' ? '日均阅读（自然日）' : '日均阅读（有效日）'}
              delta={formatDeltaLabel(curr.avgDayMinutes, prev.avgDayMinutes, isTotal)}
            />
            <StatGridCell
              value={curr.maxDayMinutes}
              unit="分钟"
              icon={<Flame className="w-[14px] h-[14px] stroke-[1.5]" />}
              label={curr.maxDayDate ? `单日最久 · ${curr.maxDayDate.slice(5)}` : '单日阅读最久'}
              delta={formatDeltaLabel(curr.maxDayMinutes, prev.maxDayMinutes, isTotal)}
              onClick={
                curr.maxDayDate
                  ? () =>
                      setBreakdownSelection({
                        kind: 'day',
                        dateKey: curr.maxDayDate!,
                        title: `${curr.maxDayDate} 阅读明细（单日最久）`,
                      })
                  : undefined
              }
            />
            <StatGridCell
              value={curr.booksReadCount}
              unit="本"
              icon={<Layers className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="累计读过"
              delta={formatDeltaLabel(curr.booksReadCount, prev.booksReadCount, isTotal)}
            />
            <StatGridCell
              value={curr.finishedCount}
              unit="本"
              icon={<BookCheck className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="读完书籍"
              delta={formatDeltaLabel(curr.finishedCount, prev.finishedCount, isTotal)}
            />
            <StatGridCell
              value={curr.readingCount}
              unit="本"
              icon={<BookOpen className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="在读书籍"
              delta={formatDeltaLabel(curr.readingCount, prev.readingCount, true)}
            />
            <StatGridCell
              value={curr.notesCount}
              unit="条"
              icon={<FileText className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="记录笔记"
              delta={formatDeltaLabel(curr.notesCount, prev.notesCount, isTotal)}
            />
            <StatGridCell
              value={wordsFmt.value}
              unit={wordsFmt.unit}
              icon={<Award className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="阅读字数"
              delta={formatDeltaLabel(curr.totalWords, prev.totalWords, isTotal)}
            />
            <StatGridCell
              value={curr.speedWpm !== null ? curr.speedWpm : '—'}
              unit={curr.speedWpm !== null ? '字/分' : ''}
              icon={<TrendingUp className="w-[14px] h-[14px] stroke-[1.5]" />}
              label="阅读速度"
              delta={formatDeltaLabel(curr.speedWpm, prev.speedWpm, isTotal)}
            />
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-[17px] font-bold text-[var(--text-1)]">阅读时间趋势</h2>
              {hasTrendData && (
                <p className="text-[11px] text-[var(--text-3)] mt-0.5">
                  点击柱条可查看该时段阅读书籍明细
                </p>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setChartMode('line')}
                aria-label="折线视图"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  chartMode === 'line'
                    ? 'bg-[var(--surface-2)] text-[var(--text-1)]'
                    : 'text-[var(--text-3)] hover:text-[var(--text-1)]'
                }`}
              >
                <Clock className="w-[18px] h-[18px] stroke-[1.5]" />
              </button>
              <button
                type="button"
                onClick={() => setChartMode('bar')}
                aria-label="柱状视图"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  chartMode === 'bar'
                    ? 'bg-[var(--surface-2)] text-[var(--text-1)]'
                    : 'text-[var(--text-3)] hover:text-[var(--text-1)]'
                }`}
              >
                <BarChart2 className="w-[18px] h-[18px] stroke-[1.5]" />
              </button>
            </div>
          </div>

          <div className="relative h-[180px] w-full">
            <div className="absolute inset-0 flex flex-col justify-between pointer-events-none pb-6">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="w-full border-b border-dashed border-[var(--divider)]" />
              ))}
            </div>

            {!hasTrendData ? (
              <div className="relative z-10 h-full flex items-center justify-center text-[13px] text-[var(--text-4)]">
                暂无数据
              </div>
            ) : chartMode === 'bar' ? (
              <div className="relative z-10 h-full flex items-end justify-between gap-[3px] pt-2">
                {trendPoints.map((pt, idx) => {
                  const hasVal = pt.seconds > 0;
                  const pct = hasVal ? Math.max(4, Math.round((pt.minutes / maxTrendMin) * 100)) : 0;
                  const showLabel =
                    pt.kind === 'hour'
                      ? Boolean(pt.label)
                      : trendPoints.length <= 12 ||
                        idx % Math.ceil(trendPoints.length / 7) === 0 ||
                        idx === trendPoints.length - 1;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={!hasVal}
                      onClick={() => handleSelectTrendPoint(pt)}
                      title={`${pt.fullLabel}：${formatDurationChinese(pt.seconds)}`}
                      className={`flex-1 h-full flex flex-col items-center justify-end min-w-0 ${
                        hasVal ? 'cursor-pointer hover:opacity-80' : 'cursor-default'
                      }`}
                    >
                      <div className="w-full flex-1 flex items-end justify-center pb-1">
                        <div
                          style={hasVal ? { height: `${pct}%` } : undefined}
                          className={`w-full max-w-[18px] rounded-[3px] transition-all ${
                            hasVal ? 'bg-[var(--ink)]' : 'bg-[var(--divider)] h-[2px]'
                          }`}
                        />
                      </div>
                      <span className="h-[18px] text-[10px] text-[var(--text-3)] tabular-nums truncate">
                        {showLabel ? pt.label : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="relative z-10 h-full flex flex-col">
                <svg viewBox="0 0 320 144" className="w-full h-[156px]" preserveAspectRatio="none">
                  {(() => {
                    const n = trendPoints.length;
                    const coords = trendPoints.map((pt, i) => ({
                      x: n <= 1 ? 160 : 12 + (i / (n - 1)) * 296,
                      y: 132 - (pt.minutes / maxTrendMin) * 116,
                    }));
                    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
                    return (
                      <>
                        <polyline
                          fill="none"
                          stroke="var(--ink)"
                          strokeWidth="2"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          points={polyline}
                        />
                        {coords.map((c, i) => (
                          <circle
                            key={i}
                            cx={c.x}
                            cy={c.y}
                            r={trendPoints[i].seconds > 0 ? 3.5 : 1.5}
                            fill="var(--ink)"
                            className={trendPoints[i].seconds > 0 ? 'cursor-pointer' : undefined}
                            onClick={() => handleSelectTrendPoint(trendPoints[i])}
                          />
                        ))}
                      </>
                    );
                  })()}
                </svg>
                <div className="flex justify-between text-[10px] text-[var(--text-3)] tabular-nums px-1">
                  <span>{trendPoints[0]?.fullLabel}</span>
                  <span>{trendPoints[Math.floor(trendPoints.length / 2)]?.fullLabel}</span>
                  <span>{trendPoints[trendPoints.length - 1]?.fullLabel}</span>
                </div>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[17px] font-bold text-[var(--text-1)]">{heatmapYear} 年阅读热力图</h2>
            {selectedHeatmapDay && (
              <button
                type="button"
                onClick={() => {
                  if (selectedHeatmapDay.seconds > 0) {
                    setBreakdownSelection({
                      kind: 'day',
                      dateKey: selectedHeatmapDay.date,
                      title: `${selectedHeatmapDay.date} 阅读明细`,
                    });
                  }
                }}
                className="text-[12px] text-[var(--text-3)] tabular-nums hover:text-[var(--text-1)]"
              >
                {selectedHeatmapDay.date} · {formatDurationChinese(selectedHeatmapDay.seconds)}
              </button>
            )}
          </div>

          <div className="overflow-x-auto no-scrollbar">
            <div className="space-y-[3px] min-w-[300px]">
              {heatmapResult.months.map((row) => (
                <div key={row.month} className="flex items-center gap-2">
                  <span className="w-6 text-[10px] text-[var(--text-3)] text-right tabular-nums shrink-0">
                    {row.month}月
                  </span>
                  <div className="flex gap-[3px]">
                    {row.cells.map((cell) => (
                      <button
                        key={cell.date}
                        type="button"
                        onClick={() => {
                          setSelectedHeatmapDay({ date: cell.date, seconds: cell.sec });
                          if (cell.sec > 0) {
                            setBreakdownSelection({
                              kind: 'day',
                              dateKey: cell.date,
                              title: `${cell.date} 阅读明细`,
                            });
                          }
                        }}
                        title={`${cell.date}：${formatDurationChinese(cell.sec)}`}
                        style={{
                          backgroundColor: 'var(--ink)',
                          opacity: HEATMAP_OPACITIES[cell.level],
                        }}
                        className="w-[8px] h-[8px] sm:w-[10px] sm:h-[10px] rounded-[2px] shrink-0 focus:outline-none"
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-3 pt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text-3)] tabular-nums">
            <span>分位阈值：1–{t1} / {t1 + 1}–{t2} / {t2 + 1}–{t3} / &gt;{t3} 分钟</span>
            <div className="flex items-center gap-1.5 text-[11px]">
              <span>少</span>
              {HEATMAP_OPACITIES.map((op, i) => (
                <span
                  key={i}
                  style={{ backgroundColor: 'var(--ink)', opacity: op }}
                  className="w-[10px] h-[10px] rounded-[2px] inline-block"
                />
              ))}
              <span>多</span>
            </div>
          </div>
        </Card>
      </div>

      <BottomSheet
        open={Boolean(breakdownSelection)}
        onClose={() => setBreakdownSelection(null)}
        title={breakdownSelection?.title || '阅读明细'}
      >
        <div className="space-y-3">
          <div className="p-3 rounded-[12px] bg-[var(--surface-2)] flex items-center justify-between text-[13px] tabular-nums">
            <span className="text-[var(--text-3)]">合计阅读</span>
            <span className="font-semibold text-[var(--text-1)]">
              {formatDurationChinese(breakdownTotals.seconds)} ·{' '}
              {breakdownTotals.words.toLocaleString('zh-CN')} 字
            </span>
          </div>

          {breakdownItems.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-4)]">
              该时段暂无详细阅读记录
            </div>
          ) : (
            <div className="divide-y divide-[var(--divider)] border border-[var(--border)] rounded-[12px]">
              {breakdownItems.map((item) => {
                const wFmt = formatWordCount(item.words);
                return (
                  <div
                    key={item.bookId}
                    className="px-3.5 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-[var(--text-1)] truncate">
                        {item.title}
                      </div>
                      <div className="text-[12px] text-[var(--text-3)] tabular-nums mt-0.5">
                        阅读 {formatDurationChinese(item.seconds)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-[13px] font-medium text-[var(--text-1)]">
                        {wFmt.value} {wFmt.unit}
                      </div>
                      <div className="text-[11px] text-[var(--text-3)]">
                        {item.seconds >= 60 && item.words > 0
                          ? `${Math.round(item.words / (item.seconds / 60))} 字/分`
                          : '—'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </BottomSheet>

      <BottomSheet
        open={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        title="按书籍筛选统计"
      >
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => {
              setFilterBookId('all');
              setFilterSheetOpen(false);
            }}
            className={`w-full h-[46px] px-4 rounded-[12px] text-left text-[15px] ${
              filterBookId === 'all'
                ? 'bg-[var(--surface-2)] font-semibold text-[var(--text-1)]'
                : 'text-[var(--text-2)]'
            }`}
          >
            全部书籍
          </button>
          {books.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => {
                setFilterBookId(b.id);
                setFilterSheetOpen(false);
              }}
              className={`w-full h-[46px] px-4 rounded-[12px] text-left text-[14px] truncate ${
                filterBookId === b.id
                  ? 'bg-[var(--surface-2)] font-semibold text-[var(--text-1)]'
                  : 'text-[var(--text-2)]'
              }`}
            >
              {b.title}
            </button>
          ))}
        </div>
      </BottomSheet>

      <BottomSheet open={moreSheetOpen} onClose={() => setMoreSheetOpen(false)} title="统计操作">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              downloadTextFile(
                `mielle-stats-${toDateKey(new Date())}.json`,
                JSON.stringify(
                  {
                    period: period.label,
                    avgMode,
                    stats: curr,
                    bookProgresses,
                    dailyStats,
                    sessions,
                  },
                  null,
                  2
                ),
                'application/json'
              );
              showToast('已导出阅读统计 JSON');
              setMoreSheetOpen(false);
            }}
            className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
          >
            导出当前周期统计 JSON
          </button>
        </div>
      </BottomSheet>
    </div>
  );
};
