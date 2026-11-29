import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronRight,
  Download,
  HardDrive,
  Image as ImageIcon,
  Music,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppearanceScheme,
  DailyStat,
  LocalPreferences,
  UsageRecord,
} from '../../types/mielle';
import {
  clearAllUserDataConfirmed,
  clearCacheOnly,
  exportFullBackupJson,
  getStorageInfo,
  importBackupJson,
  requestStoragePersistence,
} from '../../db/mielleDb';
import { BottomSheet } from '../ui/BottomSheet';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/ToastProvider';

interface MeViewProps {
  schemes: AppearanceScheme[];
  stats: DailyStat[];
  usageRecords: UsageRecord[];
  prefs: LocalPreferences;
  apiConfigured: boolean;
  onUpdatePrefs: (partial: Partial<LocalPreferences>) => void;
  onSwitchScheme: (scheme: AppearanceScheme) => void;
  onOpenCoverGallery: () => void;
  onOpenMusic: () => void;
  onReload: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(1)} GB`;
  }
  return `${mb.toFixed(1)} MB`;
}

export function MeView({
  schemes,
  stats,
  usageRecords,
  prefs,
  apiConfigured,
  onUpdatePrefs,
  onSwitchScheme,
  onOpenCoverGallery,
  onOpenMusic,
  onReload,
}: MeViewProps) {
  const { showToast } = useToast();
  const [statRange, setStatRange] = useState<'day' | 'week' | 'month'>('week');
  const [statDetail, setStatDetail] = useState<'detail' | 'summary'>('summary');
  const [storageInfo, setStorageInfo] = useState<{
    persisted: boolean;
    usageBytes: number;
    quotaBytes: number;
  }>({ persisted: false, usageBytes: 0, quotaBytes: 0 });

  const [storageSheetOpen, setStorageSheetOpen] = useState(false);
  const [usageSheetOpen, setUsageSheetOpen] = useState(false);
  const [clearCacheConfirm, setClearCacheConfirm] = useState(false);
  const [clearAllConfirm1, setClearAllConfirm1] = useState(false);
  const [clearAllConfirm2, setClearAllConfirm2] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const refreshStorage = async () => {
    const info = await getStorageInfo();
    setStorageInfo(info);
  };

  useEffect(() => {
    refreshStorage();
  }, []);

  const aggregatedStats = useMemo(() => {
    const now = Date.now();
    const days = statRange === 'day' ? 1 : statRange === 'week' ? 7 : 30;
    const cutoff = now - days * 86400 * 1000;
    const filtered = stats.filter((s) => new Date(s.date).getTime() >= cutoff);

    return filtered.reduce(
      (acc, cur) => ({
        wordsWritten: acc.wordsWritten + cur.wordsWritten,
        wordsRead: acc.wordsRead + cur.wordsRead,
        chaptersGenerated: acc.chaptersGenerated + cur.chaptersGenerated,
        minutesActive: acc.minutesActive + cur.minutesActive,
      }),
      { wordsWritten: 0, wordsRead: 0, chaptersGenerated: 0, minutesActive: 0 }
    );
  }, [statRange, stats]);

  const usagePct =
    storageInfo.quotaBytes > 0
      ? Math.min(100, (storageInfo.usageBytes / storageInfo.quotaBytes) * 100)
      : 0;

  const handleExportBackup = async () => {
    try {
      const json = await exportFullBackupJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mielle-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已导出全量备份 JSON');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出备份失败');
    }
  };

  const handleImportBackup = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const text = await files[0].text();
      await importBackupJson(text);
      await onReload();
      showToast('备份已恢复');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '恢复备份失败');
    }
  };

  return (
    <div className="animate-tab-enter mx-auto max-w-4xl px-4 pb-36 pt-4">
      <h1 className="pb-4 text-[20px] font-semibold tracking-tight text-[var(--text-l3)]">
        我的
      </h1>

      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          handleImportBackup(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Writing & Reading Stats Card */}
      <section className="rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl<'day' | 'week' | 'month'>
            value={statRange}
            onChange={setStatRange}
            options={[
              { value: 'day', label: '日' },
              { value: 'week', label: '周' },
              { value: 'month', label: '月' },
            ]}
          />
          <SegmentedControl<'summary' | 'detail'>
            value={statDetail}
            onChange={setStatDetail}
            options={[
              { value: 'summary', label: '笼统' },
              { value: 'detail', label: '详细' },
            ]}
          />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">累计创作</div>
            <div className="font-mono-tabular animate-number-bump mt-1 text-[22px] font-semibold text-[var(--text-l3)]">
              {aggregatedStats.wordsWritten.toLocaleString()}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">字</div>
          </div>
          <div>
            <div className="text-[12px] text-[var(--text-muted)]">生成章节</div>
            <div className="font-mono-tabular animate-number-bump mt-1 text-[22px] font-semibold text-[var(--text-l3)]">
              {aggregatedStats.chaptersGenerated}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">章</div>
          </div>
          {statDetail === 'detail' && (
            <>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">阅读字数</div>
                <div className="font-mono-tabular animate-number-bump mt-1 text-[22px] font-semibold text-[var(--text-l3)]">
                  {aggregatedStats.wordsRead.toLocaleString()}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">字</div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">专注时长</div>
                <div className="font-mono-tabular animate-number-bump mt-1 text-[22px] font-semibold text-[var(--text-l3)]">
                  {aggregatedStats.minutesActive}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">分钟</div>
              </div>
            </>
          )}
        </div>
      </section>

      {/* 外观 Section */}
      <section className="mt-5">
        <h2 className="mb-2 px-1 text-[13px] font-medium text-[var(--text-muted)]">
          外观
        </h2>
        <div className="divide-y divide-[var(--border-l2)] rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4">
          <div className="flex items-center justify-between py-3.5">
            <span className="text-[14px] font-medium text-[var(--text-l3)]">
              界面方案
            </span>
            <div className="flex items-center gap-1.5">
              {schemes.map((sc) => {
                const active = prefs.activeSchemeId === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => onSwitchScheme(sc)}
                    className={`pressable rounded-full border px-3 py-1 text-[12px] font-medium ${
                      active
                        ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                        : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
                    }`}
                  >
                    {sc.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between py-3.5">
            <div>
              <div className="text-[14px] font-medium text-[var(--text-l3)]">
                封面统一灰度显示
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                开启后书架封面与专辑图均转为黑白灰阶
              </div>
            </div>
            <Switch
              checked={prefs.grayscaleCovers}
              onChange={(v) => onUpdatePrefs({ grayscaleCovers: v })}
              ariaLabel="封面统一灰度显示"
            />
          </div>

          <button
            type="button"
            onClick={onOpenCoverGallery}
            className="pressable flex w-full items-center justify-between py-3.5 text-left"
          >
            <div className="flex items-center gap-2.5">
              <ImageIcon className="h-4 w-4 text-[var(--text-l4)]" strokeWidth={1.5} />
              <span className="text-[14px] font-medium text-[var(--text-l3)]">
                封面图集
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-[var(--text-subtle)]" />
          </button>
        </div>
      </section>

      {/* 数据管理 Section (6-item grid, 5th slot replaced by 音乐) */}
      <section className="mt-5">
        <h2 className="mb-2 px-1 text-[13px] font-medium text-[var(--text-muted)]">
          数据管理
        </h2>
        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => {
              refreshStorage();
              setStorageSheetOpen(true);
            }}
            className="card-hover pressable flex flex-col items-center justify-center gap-2 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] py-4"
          >
            <HardDrive className="h-5 w-5 text-[var(--text-l3)]" strokeWidth={1.5} />
            <span className="text-[13px] font-medium text-[var(--text-l3)]">
              存储保护
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportBackup}
            className="card-hover pressable flex flex-col items-center justify-center gap-2 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] py-4"
          >
            <Download className="h-5 w-5 text-[var(--text-l3)]" strokeWidth={1.5} />
            <span className="text-[13px] font-medium text-[var(--text-l3)]">
              立即备份
            </span>
          </button>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="card-hover pressable flex flex-col items-center justify-center gap-2 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] py-4"
          >
            <Upload className="h-5 w-5 text-[var(--text-l3)]" strokeWidth={1.5} />
            <span className="text-[13px] font-medium text-[var(--text-l3)]">
              导入恢复
            </span>
          </button>

          <button
            type="button"
            onClick={() => setUsageSheetOpen(true)}
            className="card-hover pressable flex flex-col items-center justify-center gap-2 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] py-4"
          >
            <Activity className="h-5 w-5 text-[var(--text-l3)]" strokeWidth={1.5} />
            <span className="text-[13px] font-medium text-[var(--text-l3)]">
              用量统计
            </span>
          </button>

          {/* 5th Item: 音乐 (Eighth-note 1.5px stroke icon) */}
          <button
            type="button"
            onClick={onOpenMusic}
            className="card-hover pressable flex flex-col items-center justify-center gap-2 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] py-4"
          >
            <Music className="h-5 w-5 text-[var(--text-l3)]" strokeWidth={1.5} />
            <span className="text-[13px] font-medium text-[var(--text-l3)]">
              音乐
            </span>
          </button>

          <button
            type="button"
            onClick={() => setClearCacheConfirm(true)}
            className="card-hover pressable flex flex-col items-center justify-center gap-2 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] py-4"
          >
            <Trash2 className="h-5 w-5 text-[var(--text-l3)]" strokeWidth={1.5} />
            <span className="text-[13px] font-medium text-[var(--text-l3)]">
              清理缓存
            </span>
          </button>
        </div>
      </section>

      {/* 模型与生成状态 Section */}
      <section className="mt-5">
        <h2 className="mb-2 px-1 text-[13px] font-medium text-[var(--text-muted)]">
          生成服务
        </h2>
        <div className="divide-y divide-[var(--border-l2)] rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4">
          <div className="flex items-center justify-between py-3.5">
            <span className="text-[14px] text-[var(--text-l3)]">服务端接口状态</span>
            <span className="text-[13px] text-[var(--text-l4)]">
              {apiConfigured ? '已就绪' : '未配置 API'}
            </span>
          </div>
          <div className="flex items-center justify-between py-3.5">
            <span className="text-[14px] text-[var(--text-l3)]">默认生成模型</span>
            <div className="flex items-center gap-1.5">
              {(
                [
                  ['gemini-4-hydrogen', '标准流式'],
                  ['gemini-3.1-flash-lite', '轻量极速'],
                ] as const
              ).map(([modelId, label]) => (
                <button
                  key={modelId}
                  type="button"
                  onClick={() => onUpdatePrefs({ selectedModel: modelId })}
                  className={`pressable rounded-full border px-3 py-1 text-[12px] font-medium ${
                    prefs.selectedModel === modelId
                      ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                      : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 清空全部数据（危险操作） */}
      <div className="mt-6">
        <button
          type="button"
          onClick={() => setClearAllConfirm1(true)}
          className="pressable h-11 w-full rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[13px] font-medium text-[var(--text-l4)] hover:bg-[var(--bg-l1-active)]"
        >
          清空数据
        </button>
      </div>

      {/* Storage & Persistence Sheet */}
      <BottomSheet
        open={storageSheetOpen}
        onClose={() => setStorageSheetOpen(false)}
        title="存储保护与用量"
      >
        <div className="space-y-4 p-4 pb-8">
          <div className="rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-4">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-l3)]">
              <ShieldCheck className="h-4 w-4" />
              <span>
                {storageInfo.persisted ? '已持久化保护' : '未获得持久化标记'}
              </span>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-l4)]">
              {storageInfo.persisted
                ? '数据已受保护，不会被浏览器自动清理'
                : '浏览器可能在空间不足时清理数据，建议定期备份'}
            </p>
            {!storageInfo.persisted && (
              <button
                type="button"
                onClick={async () => {
                  const res = await requestStoragePersistence();
                  setStorageInfo(res);
                  showToast(
                    res.persisted
                      ? '已获得持久化保护'
                      : '当前浏览器环境暂未授予持久化权限'
                  );
                }}
                className="pressable mt-3 rounded-[10px] bg-[var(--ink-black)] px-4 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)]"
              >
                重新申请
              </button>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between text-[13px] text-[var(--text-l3)]">
              <span>本地空间占用</span>
              <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                已使用 {formatBytes(storageInfo.usageBytes)} / 可用{' '}
                {formatBytes(storageInfo.quotaBytes)}
              </span>
            </div>
            <div className="mt-2 h-[4px] w-full overflow-hidden rounded-full bg-[var(--bg-l1)]">
              <div
                style={{
                  width: `${Math.max(2, usagePct)}%`,
                  transition: 'width 400ms var(--ease-out)',
                }}
                className="h-full rounded-full bg-[var(--ink-black)]"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportBackup}
            className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
          >
            立即备份
          </button>
        </div>
      </BottomSheet>

      {/* Usage Log Sheet */}
      <BottomSheet
        open={usageSheetOpen}
        onClose={() => setUsageSheetOpen(false)}
        title="AI 用量统计"
      >
        <div className="space-y-2 p-4 pb-8">
          {usageRecords.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-[var(--text-muted)]">
              暂无生成用量记录
            </p>
          ) : (
            [...usageRecords]
              .sort((a, b) => b.createdAt - a.createdAt)
              .slice(0, 50)
              .map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1 pr-3">
                    <div className="truncate text-[13px] font-medium text-[var(--text-l3)]">
                      {u.bookTitle} · {u.operationType}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {new Date(u.createdAt).toLocaleString('zh-CN')}
                    </div>
                  </div>
                  <span className="font-mono-tabular shrink-0 text-[13px] font-semibold text-[var(--text-l3)]">
                    +{u.wordsGenerated.toLocaleString()} 字
                  </span>
                </div>
              ))
          )}
        </div>
      </BottomSheet>

      {/* Clear Cache Confirm (Never touches books/chapters/characters/styles) */}
      <ConfirmDialog
        open={clearCacheConfirm}
        title="清理缓存"
        description="仅清理音频缓存与用量日志，不会删除任何书籍、章节、人物卡、文风或外观方案。"
        confirmLabel="确认清理"
        onCancel={() => setClearCacheConfirm(false)}
        onConfirm={async () => {
          setClearCacheConfirm(false);
          await clearCacheOnly();
          await refreshStorage();
          await onReload();
          showToast('缓存已清理');
        }}
      />

      {/* Clear All Data Double Confirm */}
      <ConfirmDialog
        open={clearAllConfirm1}
        title="清空全部数据"
        description="此操作将删除所有书籍、章节、角色、文风、封面图集与音乐数据，建议先导出备份。"
        confirmLabel="继续清空"
        onCancel={() => setClearAllConfirm1(false)}
        onConfirm={() => {
          setClearAllConfirm1(false);
          setClearAllConfirm2(true);
        }}
      />
      <ConfirmDialog
        open={clearAllConfirm2}
        title="最后确认"
        description="清空后所有本地创作内容将无法找回，确定执行清空吗？"
        confirmLabel="确认永久清空"
        danger
        onCancel={() => setClearAllConfirm2(false)}
        onConfirm={async () => {
          setClearAllConfirm2(false);
          await clearAllUserDataConfirmed();
          await refreshStorage();
          await onReload();
          showToast('本地数据已清空');
        }}
      />
    </div>
  );
}
