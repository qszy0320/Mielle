import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart2,
  CheckCircle2,
  ChevronDown,
  Clock,
  Coins,
  Cpu,
  Download,
  RotateCcw,
  Trash2,
  TrendingUp,
  XCircle,
  Zap,
} from 'lucide-react';
import { Card, ConfirmDialog, SegmentedControl, StatGridCell } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { streamChatCompletion } from '../services/aiClient';
import { downloadTextFile } from '../services/syncExport';
import { UsageRecord } from '../types/models';
import { addDays, toDateKey } from '../utils/format';

interface UsageStatsViewProps {
  onBack: () => void;
}

type PeriodFilter = 'today' | '7d' | '30d' | 'all';

const PERIOD_OPTIONS: { value: PeriodFilter; label: string }[] = [
  { value: 'today', label: '今天' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'all', label: '全部' },
];

function formatCompactTokens(n: number): { value: string; unit: string } {
  if (n >= 10000) {
    return { value: (n / 10000).toFixed(2).replace(/\.?0+$/, ''), unit: '万' };
  }
  return { value: n.toLocaleString('zh-CN'), unit: 'tok' };
}

function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export const UsageStatsView: React.FC<UsageStatsViewProps> = ({ onBack }) => {
  const {
    usageRecords,
    apiProfiles,
    proxyPrefix,
    setApiProfiles,
    addUsageRecord,
    clearUsageRecords,
    showToast,
  } = useApp();

  const [scrolled, setScrolled] = useState(false);
  const [period, setPeriod] = useState<PeriodFilter>('7d');
  const [chartMode, setChartMode] = useState<'bar' | 'line'>('bar');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(20);
  const [priceOpen, setPriceOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const filteredRecords = useMemo(() => {
    const now = new Date();
    let minTs = 0;
    if (period === 'today') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      minTs = start.getTime();
    } else if (period === '7d') {
      const start = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), -6);
      minTs = start.getTime();
    } else if (period === '30d') {
      const start = addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), -29);
      minTs = start.getTime();
    }
    return usageRecords.filter((r) => r.timestamp >= minTs);
  }, [usageRecords, period]);

  // 「探测」记录不计入 Token 与调用总数，仅在明细日志中标记显示
  const officialRecords = useMemo(
    () => filteredRecords.filter((r) => r.actionType !== '探测'),
    [filteredRecords]
  );

  const profilePriceMap = useMemo(() => {
    const map = new Map<string, { inP?: number; outP?: number }>();
    for (const p of apiProfiles) {
      map.set(p.id, { inP: p.inputPricePer1k, outP: p.outputPricePer1k });
    }
    return map;
  }, [apiProfiles]);

  const summary = useMemo(() => {
    const totalCalls = officialRecords.length;
    let promptSum = 0;
    let completionSum = 0;
    let durationSum = 0;
    let successCount = 0;
    let failedCount = 0;
    let costTotal = 0;
    let hasPricedRecord = false;

    for (const r of officialRecords) {
      promptSum += r.promptTokens || 0;
      completionSum += r.completionTokens || 0;
      durationSum += r.durationMs || 0;
      if (r.status === 'success') successCount++;
      else failedCount++;

      const price = profilePriceMap.get(r.configId);
      if (price && (price.inP !== undefined || price.outP !== undefined)) {
        hasPricedRecord = true;
        costTotal +=
          ((r.promptTokens || 0) / 1000) * (price.inP || 0) +
          ((r.completionTokens || 0) / 1000) * (price.outP || 0);
      }
    }

    const avgMs = totalCalls > 0 ? Math.round(durationSum / totalCalls) : 0;
    const successRate = totalCalls > 0 ? Math.round((successCount / totalCalls) * 100) : 0;

    return {
      totalCalls,
      promptSum,
      completionSum,
      totalTokens: promptSum + completionSum,
      avgMs,
      successRate,
      failedCount,
      costTotal,
      hasPricedRecord,
    };
  }, [officialRecords, profilePriceMap]);

  const trendPoints = useMemo(() => {
    const now = new Date();
    if (period === 'today') {
      const buckets = [0, 4, 8, 12, 16, 20].map((h) => ({ label: `${h}时`, tokens: 0 }));
      for (const r of officialRecords) {
        const hr = new Date(r.timestamp).getHours();
        const idx = Math.min(5, Math.floor(hr / 4));
        buckets[idx].tokens += (r.promptTokens || 0) + (r.completionTokens || 0);
      }
      return buckets;
    }

    const dayCount = period === '7d' ? 7 : period === '30d' ? 30 : 14;
    const buckets: { dateKey: string; label: string; tokens: number }[] = [];
    for (let i = dayCount - 1; i >= 0; i--) {
      const d = addDays(now, -i);
      buckets.push({
        dateKey: toDateKey(d),
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        tokens: 0,
      });
    }
    const map = new Map(buckets.map((b) => [b.dateKey, b]));
    for (const r of officialRecords) {
      const key = toDateKey(new Date(r.timestamp));
      const b = map.get(key);
      if (b) {
        b.tokens += (r.promptTokens || 0) + (r.completionTokens || 0);
      }
    }
    return buckets;
  }, [officialRecords, period]);

  const hasTrendData = trendPoints.some((p) => p.tokens > 0);
  const maxTrendTokens = Math.max(1, ...trendPoints.map((p) => p.tokens));

  const aggregateBars = (getKey: (r: UsageRecord) => string) => {
    const map = new Map<string, { label: string; tokens: number; calls: number }>();
    for (const r of officialRecords) {
      const k = getKey(r) || '未知';
      const cur = map.get(k) || { label: k, tokens: 0, calls: 0 };
      cur.tokens += (r.promptTokens || 0) + (r.completionTokens || 0);
      cur.calls += 1;
      map.set(k, cur);
    }
    const sorted = Array.from(map.values()).sort((a, b) => b.tokens - a.tokens);
    if (sorted.length <= 9) return sorted;
    const top9 = sorted.slice(0, 9);
    const rest = sorted.slice(9).reduce(
      (acc, item) => ({
        label: '其他',
        tokens: acc.tokens + item.tokens,
        calls: acc.calls + item.calls,
      }),
      { label: '其他', tokens: 0, calls: 0 }
    );
    return [...top9, rest];
  };

  const byConfig = useMemo(() => aggregateBars((r) => r.configName), [officialRecords]);
  const byModel = useMemo(() => aggregateBars((r) => r.model), [officialRecords]);

  const handleRetryRecord = async (rec: UsageRecord) => {
    const profile = apiProfiles.find((p) => p.id === rec.configId);
    if (!profile) {
      showToast('原 API 配置已被删除，无法直接重试');
      return;
    }
    if (!rec.retryMessages || rec.retryMessages.length === 0) {
      showToast('该记录未保存请求消息，无法重试');
      return;
    }
    setRetryingId(rec.id);
    try {
      await streamChatCompletion({
        profile,
        model: rec.model,
        messages: rec.retryMessages,
        proxyPrefix,
        temperature: rec.temperature,
        maxTokens: rec.maxTokens,
        stream: rec.stream,
        usageMeta: {
          actionType: `${rec.actionType}（重试）`,
          presetName: rec.presetName,
          injectedChars: rec.injectedChars,
          onUsageSaved: (saved) => {
            void addUsageRecord(saved);
          },
        },
        callbacks: {
          onToken: () => {},
        },
      });
      showToast('重试成功并已记录用量');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '重试请求失败');
    } finally {
      setRetryingId(null);
    }
  };

  const handleExportCsv = () => {
    if (filteredRecords.length === 0) {
      showToast('当前周期没有可导出的用量记录');
      return;
    }
    const headers = [
      '时间',
      '操作类型',
      '配置名称',
      '预设',
      '协议',
      '模型',
      '基础设定',
      '输入Token',
      '输出Token',
      '是否估算',
      '耗时(ms)',
      '状态',
      '错误说明',
    ];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredRecords.map((r) =>
      [
        new Date(r.timestamp).toLocaleString('zh-CN'),
        r.actionType,
        r.configName,
        r.presetName || '',
        r.protocol,
        r.model,
        r.personaMode || '默认',
        r.promptTokens,
        r.completionTokens,
        r.tokensEstimated ? '估算' : '真实',
        r.durationMs,
        r.status === 'success' ? '成功' : '失败',
        r.errorMessage || '',
      ]
        .map(esc)
        .join(',')
    );
    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const filename = `mielle-usage-${toDateKey(new Date())}.csv`;
    downloadTextFile(filename, csv, 'text/csv;charset=utf-8');
    showToast(`已导出 ${filename}`);
  };

  const promptFmt = formatCompactTokens(summary.promptSum);
  const compFmt = formatCompactTokens(summary.completionSum);
  const totalFmt = formatCompactTokens(summary.totalTokens);
  const visibleRecords = filteredRecords.slice(0, visibleCount);

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar title="用量统计" onBack={onBack} scrolled={scrolled} />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-[720px] mx-auto px-[16px] pt-4 space-y-[14px]">
          <SegmentedControl
            options={PERIOD_OPTIONS}
            value={period}
            onChange={(v) => {
              setPeriod(v);
              setVisibleCount(20);
            }}
          />

          {/* 2×4 八项真实汇总指标 */}
          <Card className="p-[20px]">
            <div className="grid grid-cols-2 gap-x-[24px] gap-y-[24px]">
              <StatGridCell
                value={summary.totalCalls}
                unit="次"
                icon={<Zap className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="调用次数"
              />
              <StatGridCell
                value={promptFmt.value}
                unit={promptFmt.unit}
                icon={<TrendingUp className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="输入 Token"
              />
              <StatGridCell
                value={compFmt.value}
                unit={compFmt.unit}
                icon={<Activity className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="输出 Token"
              />
              <StatGridCell
                value={totalFmt.value}
                unit={totalFmt.unit}
                icon={<Cpu className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="总 Token"
              />
              <StatGridCell
                value={summary.avgMs >= 1000 ? (summary.avgMs / 1000).toFixed(1) : summary.avgMs}
                unit={summary.avgMs >= 1000 ? '秒' : 'ms'}
                icon={<Clock className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="平均响应耗时"
              />
              <StatGridCell
                value={summary.successRate}
                unit="%"
                icon={<CheckCircle2 className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="成功率"
              />
              <StatGridCell
                value={summary.failedCount}
                unit="次"
                icon={<XCircle className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="失败次数"
              />
              <StatGridCell
                value={summary.hasPricedRecord ? `¥${summary.costTotal.toFixed(4)}` : '—'}
                unit={summary.hasPricedRecord ? '' : '未设置单价'}
                icon={<Coins className="w-[14px] h-[14px] stroke-[1.5]" />}
                label="预估费用"
              />
            </div>
          </Card>

          {/* Token 消耗趋势 */}
          <Card>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[17px] font-bold text-[var(--text-1)]">Token 消耗趋势</h2>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setChartMode('line')}
                  aria-label="折线视图"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    chartMode === 'line'
                      ? 'bg-[var(--surface-2)] text-[var(--text-1)]'
                      : 'text-[var(--text-4)] hover:text-[var(--text-1)]'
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
                      : 'text-[var(--text-4)] hover:text-[var(--text-1)]'
                  }`}
                >
                  <BarChart2 className="w-[18px] h-[18px] stroke-[1.5]" />
                </button>
              </div>
            </div>

            <div className="relative h-[168px] w-full">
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
                <div className="relative z-10 h-full flex items-end justify-between gap-1 pt-2">
                  {trendPoints.map((pt, idx) => {
                    const pct =
                      pt.tokens > 0 ? Math.max(4, Math.round((pt.tokens / maxTrendTokens) * 100)) : 0;
                    const showLabel =
                      trendPoints.length <= 8 ||
                      idx % Math.ceil(trendPoints.length / 6) === 0 ||
                      idx === trendPoints.length - 1;
                    return (
                      <div
                        key={idx}
                        className="flex-1 h-full flex flex-col items-center justify-end min-w-0"
                      >
                        <div className="w-full flex-1 flex items-end justify-center pb-1">
                          <div
                            title={`${pt.label}：${pt.tokens.toLocaleString('zh-CN')} Tokens`}
                            style={{ height: `${pct}%` }}
                            className={`w-full max-w-[16px] rounded-[3px] transition-all ${
                              pt.tokens > 0 ? 'bg-[var(--ink)]' : 'bg-[var(--divider)] h-[2px]'
                            }`}
                          />
                        </div>
                        <span className="h-[18px] text-[10px] text-[var(--text-4)] tabular-nums truncate">
                          {showLabel ? pt.label : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="relative z-10 h-full flex flex-col">
                  <svg viewBox="0 0 320 132" className="w-full h-[144px]" preserveAspectRatio="none">
                    {(() => {
                      const n = trendPoints.length;
                      const coords = trendPoints.map((pt, i) => ({
                        x: n <= 1 ? 160 : 12 + (i / (n - 1)) * 296,
                        y: 120 - (pt.tokens / maxTrendTokens) * 104,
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
                              r={trendPoints[i].tokens > 0 ? 3 : 1.5}
                              fill="var(--ink)"
                            />
                          ))}
                        </>
                      );
                    })()}
                  </svg>
                  <div className="flex justify-between text-[10px] text-[var(--text-4)] tabular-nums px-1">
                    <span>{trendPoints[0]?.label}</span>
                    <span>{trendPoints[Math.floor(trendPoints.length / 2)]?.label}</span>
                    <span>{trendPoints[trendPoints.length - 1]?.label}</span>
                  </div>
                </div>
              )}
            </div>
          </Card>

          {/* 按配置 & 按模型分布 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-[14px]">
            <Card className="space-y-3">
              <h3 className="text-[15px] font-bold text-[var(--text-1)]">按配置</h3>
              {byConfig.length === 0 ? (
                <div className="py-6 text-center text-[12px] text-[var(--text-4)]">暂无调用记录</div>
              ) : (
                <div className="space-y-2.5">
                  {byConfig.map((item) => {
                    const maxVal = Math.max(1, byConfig[0].tokens);
                    const pct = Math.max(3, Math.round((item.tokens / maxVal) * 100));
                    return (
                      <div key={item.label} className="space-y-1">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="text-[var(--text-1)] truncate pr-2">{item.label}</span>
                          <span className="text-[var(--text-3)] tabular-nums shrink-0">
                            {item.tokens.toLocaleString('zh-CN')} ({item.calls}次)
                          </span>
                        </div>
                        <div className="w-full h-[6px] rounded-full bg-[var(--surface-2)] overflow-hidden">
                          <div
                            className="h-full bg-[var(--ink)] rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <Card className="space-y-3">
              <h3 className="text-[15px] font-bold text-[var(--text-1)]">按模型</h3>
              {byModel.length === 0 ? (
                <div className="py-6 text-center text-[12px] text-[var(--text-4)]">暂无调用记录</div>
              ) : (
                <div className="space-y-2.5">
                  {byModel.map((item) => {
                    const maxVal = Math.max(1, byModel[0].tokens);
                    const pct = Math.max(3, Math.round((item.tokens / maxVal) * 100));
                    return (
                      <div key={item.label} className="space-y-1">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="text-[var(--text-1)] truncate pr-2">{item.label}</span>
                          <span className="text-[var(--text-3)] tabular-nums shrink-0">
                            {item.tokens.toLocaleString('zh-CN')} ({item.calls}次)
                          </span>
                        </div>
                        <div className="w-full h-[6px] rounded-full bg-[var(--surface-2)] overflow-hidden">
                          <div
                            className="h-full bg-[var(--ink)] rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          {/* 可折叠单价设置 */}
          <Card className="p-0 overflow-hidden">
            <button
              type="button"
              onClick={() => setPriceOpen((v) => !v)}
              className="w-full px-4 py-3.5 flex items-center justify-between text-left"
            >
              <div>
                <div className="text-[14px] font-semibold text-[var(--text-1)]">单价设置（可选）</div>
                <div className="text-[11px] text-[var(--text-3)] mt-0.5">
                  按配置设置输入/输出千 Token 单价（元），用于估算费用
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[var(--text-3)] transition-transform ${
                  priceOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {priceOpen && (
              <div className="px-4 pb-4 pt-2 border-t border-[var(--divider)] space-y-3">
                {apiProfiles.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-4)]">暂无 API 配置</p>
                ) : (
                  apiProfiles.map((p) => (
                    <div
                      key={p.id}
                      className="space-y-1.5 pb-2.5 border-b border-[var(--divider)] last:border-b-0 last:pb-0"
                    >
                      <div className="text-[13px] font-medium text-[var(--text-1)]">
                        {p.name}（{p.defaultModel || '未设默认模型'}）
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-[var(--text-3)] mb-1">
                            输入元 / 千 Token
                          </label>
                          <input
                            type="number"
                            step="0.0001"
                            min="0"
                            value={p.inputPricePer1k ?? ''}
                            placeholder="未设置"
                            onChange={(e) => {
                              const val = e.target.value.trim() ? Number(e.target.value) : undefined;
                              setApiProfiles(
                                apiProfiles.map((item) =>
                                  item.id === p.id ? { ...item, inputPricePer1k: val } : item
                                )
                              );
                            }}
                            className="w-full h-[36px] px-2.5 rounded-[8px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--text-3)] mb-1">
                            输出元 / 千 Token
                          </label>
                          <input
                            type="number"
                            step="0.0001"
                            min="0"
                            value={p.outputPricePer1k ?? ''}
                            placeholder="未设置"
                            onChange={(e) => {
                              const val = e.target.value.trim() ? Number(e.target.value) : undefined;
                              setApiProfiles(
                                apiProfiles.map((item) =>
                                  item.id === p.id ? { ...item, outputPricePer1k: val } : item
                                )
                              );
                            }}
                            className="w-full h-[36px] px-2.5 rounded-[8px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </Card>

          {/* 分页明细列表（每页 20 条） */}
          <Card className="p-0 overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[var(--divider)] flex items-center justify-between">
              <span className="text-[15px] font-bold text-[var(--text-1)]">
                请求明细（{filteredRecords.length}）
              </span>
              <span className="text-[11px] text-[var(--text-4)]">仅记录本地真实调用</span>
            </div>

            {filteredRecords.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[var(--text-4)]">
                该时间段内暂无 AI 调用记录
              </div>
            ) : (
              <div className="divide-y divide-[var(--divider)]">
                {visibleRecords.map((r) => {
                  const isExp = expandedId === r.id;
                  const tot = (r.promptTokens || 0) + (r.completionTokens || 0);
                  return (
                    <div key={r.id} className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExp ? null : r.id)}
                        className="w-full text-left flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-semibold text-[var(--text-1)]">
                              {r.status === 'success' ? '✓' : '✕'} {r.actionType}
                            </span>
                            {r.actionType === '探测' && (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[10px] text-[var(--text-3)] shrink-0">
                                探测 · 不计入统计
                              </span>
                            )}
                            <span className="text-[12px] text-[var(--text-3)] truncate">
                              · {r.configName} · {r.model}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-4)] tabular-nums flex items-center gap-2">
                            <span>{formatDateTime(r.timestamp)}</span>
                            <span>· {tot.toLocaleString('zh-CN')} tok</span>
                            {r.tokensEstimated && (
                              <span className="px-1.5 py-0.2 rounded-full bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                                估算
                              </span>
                            )}
                            <span>· {(r.durationMs / 1000).toFixed(2)}s</span>
                          </div>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-[var(--text-4)] shrink-0 transition-transform ${
                            isExp ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {isExp && (
                        <div className="mt-3 pt-2.5 border-t border-[var(--divider)] text-[12px] text-[var(--text-3)] space-y-1.5">
                          <div className="grid grid-cols-2 gap-y-1 tabular-nums">
                            <div>输入 Token：{r.promptTokens.toLocaleString('zh-CN')}</div>
                            <div>输出 Token：{r.completionTokens.toLocaleString('zh-CN')}</div>
                            <div>方式：{r.stream ? '流式 SSE' : '非流式'}</div>
                            <div>温度：{r.temperature ?? '默认'}</div>
                            <div>最大输出：{r.maxTokens ?? '不限制'}</div>
                            <div>注入字符：{r.injectedChars ?? '—'} 字</div>
                            <div>基础设定：{r.personaMode || '默认'}</div>
                          </div>
                          {r.presetName && <div>使用预设：{r.presetName}</div>}
                          {r.errorMessage && (
                            <div className="p-2 rounded-[8px] bg-[var(--surface-hover)] border border-[var(--border)] text-[11px] text-[var(--text-2)] break-all">
                              失败原因：{r.errorMessage}
                            </div>
                          )}
                          {r.retryMessages && r.retryMessages.length > 0 && (
                            <div className="pt-1 flex justify-end">
                              <button
                                type="button"
                                disabled={retryingId === r.id}
                                onClick={() => handleRetryRecord(r)}
                                className="px-3 h-[30px] rounded-full border border-[var(--ink)] text-[12px] font-medium text-[var(--text-1)] inline-flex items-center gap-1 disabled:opacity-40"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{retryingId === r.id ? '重试中...' : '重试此请求'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {visibleCount < filteredRecords.length && (
              <div className="p-3 border-t border-[var(--divider)] text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + 20)}
                  className="text-[13px] font-medium text-[var(--text-1)] hover:opacity-70"
                >
                  加载更多（剩余 {filteredRecords.length - visibleCount} 条）
                </button>
              </div>
            )}
          </Card>

          {/* 底部导出 CSV + 清空记录 */}
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleExportCsv}
              className="h-[44px] rounded-[22px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-1)] inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4 stroke-[1.5]" />
              <span>导出 CSV</span>
            </button>
            <button
              type="button"
              disabled={usageRecords.length === 0}
              onClick={() => setClearConfirmOpen(true)}
              className="h-[44px] rounded-[22px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-3)] inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Trash2 className="w-4 h-4 stroke-[1.5]" />
              <span>清空用量记录</span>
            </button>
          </div>
        </div>
      </main>

      <ConfirmDialog
        open={clearConfirmOpen}
        title="清空用量统计记录？"
        description="确认后将永久删除全部本地保存的 API 调用与 Token 用量记录，不影响书籍与配置。"
        confirmLabel="确认清空"
        onCancel={() => setClearConfirmOpen(false)}
        onConfirm={async () => {
          await clearUsageRecords();
          setClearConfirmOpen(false);
          showToast('已清空用量记录');
        }}
      />
    </div>
  );
};
