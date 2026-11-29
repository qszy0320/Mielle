import React, { useRef, useState } from 'react';
import { Eye, EyeOff, FolderOpen, X } from 'lucide-react';
import { BottomSheet, Card, ConfirmDialog, SegmentedControl } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { dbApi } from '../db/indexedDb';
import {
  downloadFromGitHub,
  listRemoteFiles,
  mergeBookShardByChapter,
  RemoteFileEntry,
  SyncConflictItem,
  uploadToGitHub,
  verifyGitHubRepo,
} from '../services/githubSync';
import { downloadTextFile } from '../services/syncExport';
import { FullBackupPayload, SyncConflictPolicy } from '../types/models';
import { formatRelativeSyncTime } from '../utils/format';

interface DataSyncViewProps {
  onBack: () => void;
}

const CapsuleSwitch: React.FC<{ checked: boolean; onChange: (v: boolean) => void }> = ({
  checked,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`w-[44px] h-[24px] rounded-full p-0.5 transition-colors shrink-0 ${
      checked ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
    }`}
  >
    <div
      className={`w-[20px] h-[20px] rounded-full bg-[var(--surface)] transition-transform ${
        checked ? 'translate-x-[20px]' : 'translate-x-0'
      }`}
    />
  </button>
);

export const DataSyncView: React.FC<DataSyncViewProps> = ({ onBack }) => {
  const { settings, updateSettings, reloadAll, showToast } = useApp();
  const gh = settings.githubSync;

  const [scrolled, setScrolled] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ done: number; total: number; label: string }>({
    done: 0,
    total: 1,
    label: '',
  });
  const abortRef = useRef<AbortController | null>(null);

  const [errorDetailOpen, setErrorDetailOpen] = useState(false);
  const [remoteFilesOpen, setRemoteFilesOpen] = useState(false);
  const [remoteFiles, setRemoteFiles] = useState<RemoteFileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);

  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const [conflicts, setConflicts] = useState<SyncConflictItem[]>([]);
  const [pendingPayload, setPendingPayload] = useState<FullBackupPayload | null>(null);
  const [conflictChoices, setConflictChoices] = useState<
    Record<string, 'local' | 'remote' | 'merge'>
  >({});

  const [encWarnOpen, setEncWarnOpen] = useState(false);
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);

  const patchGh = (patch: Partial<typeof gh>) => {
    updateSettings({
      githubSync: {
        ...gh,
        ...patch,
      },
    });
  };

  const handleVerify = async () => {
    setVerifying(true);
    const res = await verifyGitHubRepo(gh);
    setVerifying(false);
    setVerifyMsg({ ok: res.ok, text: res.message });
  };

  const handleUploadNow = async () => {
    if (syncing) return;
    setSyncing(true);
    patchGh({ lastStatus: 'syncing', lastError: undefined });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await uploadToGitHub({
        config: gh,
        signal: controller.signal,
        onProgress: (done, total, label) => setProgressInfo({ done, total, label }),
      });
      updateSettings({
        lastSyncAt: result.syncedAt,
        githubSync: {
          ...gh,
          lastStatus: 'ok',
          lastError: undefined,
          lastSyncedAt: result.syncedAt,
          lastSyncedHashes: result.nextHashes,
          lastFileCount: result.fileCount,
        },
      });
      showToast('已同步上传至 GitHub');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传失败';
      patchGh({ lastStatus: 'error', lastError: msg });
      showToast(msg);
    } finally {
      setSyncing(false);
      abortRef.current = null;
    }
  };

  const applyDownloadedPayload = async (
    payload: FullBackupPayload,
    resolvedConflicts?: SyncConflictItem[]
  ) => {
    const local = await dbApi.exportAllBackup();
    let finalBooks = [...payload.data.books];
    let finalVolumes = [...payload.data.volumes];
    let finalChapters = [...payload.data.chapters];
    let finalChars = [...payload.data.characters];

    if (resolvedConflicts) {
      for (const item of resolvedConflicts) {
        const choice = conflictChoices[item.key] || 'remote';
        if (item.isBookShard) {
          const bookId = item.localData.book.id;
          finalBooks = finalBooks.filter((b) => b.id !== bookId);
          finalVolumes = finalVolumes.filter((v) => v.bookId !== bookId);
          finalChapters = finalChapters.filter((c) => c.bookId !== bookId);

          if (choice === 'local') {
            finalBooks.push(item.localData.book);
            finalVolumes.push(...item.localData.volumes);
            finalChapters.push(...item.localData.chapters);
          } else if (choice === 'merge') {
            const { merged, conflictCopy } = mergeBookShardByChapter(item.localData, item.remoteData);
            finalBooks.push(merged.book);
            finalVolumes.push(...merged.volumes);
            finalChapters.push(...merged.chapters);
            if (conflictCopy) {
              downloadTextFile(conflictCopy.filename, conflictCopy.content, 'application/json');
            }
          } else {
            finalBooks.push(item.remoteData.book);
            finalVolumes.push(...item.remoteData.volumes);
            finalChapters.push(...item.remoteData.chapters);
          }
        } else if (item.key === 'characters.json' && choice === 'local') {
          finalChars = local.data.characters;
        }
      }
    }

    await dbApi.importBackup(
      {
        ...payload,
        data: {
          ...payload.data,
          books: finalBooks,
          volumes: finalVolumes,
          chapters: finalChapters,
          characters: finalChars,
        },
      },
      'overwrite'
    );
    await reloadAll();
  };

  const handleDownloadNow = async () => {
    if (syncing) return;
    setSyncing(true);
    patchGh({ lastStatus: 'syncing', lastError: undefined });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const { meta, remotePayload, conflicts: detected } = await downloadFromGitHub({
        config: gh,
        signal: controller.signal,
        onProgress: (done, total, label) => setProgressInfo({ done, total, label }),
      });

      if (detected.length > 0 && gh.conflictPolicy === 'ask') {
        const defaults: Record<string, 'local' | 'remote' | 'merge'> = {};
        detected.forEach((c) => {
          defaults[c.key] = c.isBookShard ? 'merge' : 'remote';
        });
        setConflicts(detected);
        setConflictChoices(defaults);
        setPendingPayload(remotePayload);
        setConflictDialogOpen(true);
        setSyncing(false);
        return;
      }

      if (gh.conflictPolicy === 'local') {
        await dbApi.importBackup(remotePayload, 'merge');
        await reloadAll();
      } else {
        await dbApi.importBackup(remotePayload, 'overwrite');
        await reloadAll();
      }

      const now = Date.now();
      updateSettings({
        lastSyncAt: now,
        githubSync: {
          ...gh,
          lastStatus: 'ok',
          lastError: undefined,
          lastSyncedAt: now,
          lastFileCount: 6 + meta.books.length,
        },
      });
      showToast('已从 GitHub 拉取并同步数据');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '下载失败';
      patchGh({ lastStatus: 'error', lastError: msg });
      showToast(msg);
    } finally {
      setSyncing(false);
      abortRef.current = null;
    }
  };

  const handleOpenRemoteList = async () => {
    setRemoteFilesOpen(true);
    setLoadingFiles(true);
    try {
      const files = await listRemoteFiles(gh);
      setRemoteFiles(files);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '无法获取远端文件');
      setRemoteFiles([]);
    } finally {
      setLoadingFiles(false);
    }
  };

  const renderStatusText = () => {
    if (syncing || gh.lastStatus === 'syncing') {
      return (
        <span className="text-[13px] font-medium text-[var(--text-1)] inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--ink)] animate-pulse" />
          <span>同步中…</span>
        </span>
      );
    }
    if (gh.lastStatus === 'error') {
      return (
        <button
          type="button"
          onClick={() => setErrorDetailOpen(true)}
          className="text-[13px] text-[var(--text-3)] underline underline-offset-2"
        >
          同步失败（查看原因）
        </button>
      );
    }
    if (gh.lastSyncedAt || settings.lastSyncAt) {
      return (
        <span className="text-[13px] font-medium text-[var(--text-1)]">
          {formatRelativeSyncTime(gh.lastSyncedAt || settings.lastSyncAt)}
        </span>
      );
    }
    return <span className="text-[13px] text-[var(--text-3)]">从未同步</span>;
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar title="数据同步" onBack={onBack} scrolled={scrolled} />

      {/* 同步进度细线与取消条 */}
      {syncing && (
        <div className="flex-none bg-[var(--surface-hover)] border-b border-[var(--border)] px-4 py-2 space-y-1.5">
          <div className="flex items-center justify-between text-[12px] text-[var(--text-1)] tabular-nums">
            <span className="truncate">{progressInfo.label || '正在同步...'}</span>
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex items-center gap-1 text-[var(--text-3)] hover:text-[var(--text-1)] shrink-0 ml-2"
            >
              <X className="w-3.5 h-3.5" />
              <span>取消</span>
            </button>
          </div>
          <div className="w-full h-[2px] bg-[var(--border-deep)] rounded-full overflow-hidden">
            <div
              className="h-full bg-[var(--ink)] transition-all"
              style={{
                width: `${Math.max(
                  8,
                  Math.round((progressInfo.done / Math.max(1, progressInfo.total)) * 100)
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-[720px] mx-auto px-[16px] pt-4 space-y-[14px]">
          {/* 1. 状态卡 */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-[var(--text-3)]">同步状态</span>
              {renderStatusText()}
            </div>

            <div className="pt-2 border-t border-[var(--divider)] space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--text-3)] shrink-0">仓库</span>
                <span className="text-[var(--text-1)] truncate">{gh.repo || '未配置'}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--text-3)] shrink-0">分支</span>
                <span className="text-[var(--text-1)]">{gh.branch || 'main'}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[var(--text-3)] shrink-0">数据文件</span>
                <span className="text-[var(--text-1)] tabular-nums">{gh.lastFileCount ?? 0} 个</span>
              </div>
            </div>

            <div className="pt-2 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={syncing}
                onClick={handleUploadNow}
                className="h-[44px] rounded-[22px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold disabled:opacity-40"
              >
                立即上传
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={handleDownloadNow}
                className="h-[44px] rounded-[22px] border border-[var(--border-deep)] bg-[var(--surface)] text-[var(--text-1)] text-[14px] font-medium disabled:opacity-40"
              >
                立即下载
              </button>
            </div>
          </Card>

          {/* 2. 仓库配置卡 */}
          <Card className="space-y-4">
            <div className="text-[15px] font-bold text-[var(--text-1)]">GitHub 仓库配置</div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[13px] text-[var(--text-3)]">仓库地址</label>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={handleVerify}
                  className="text-[13px] font-semibold text-[var(--text-1)] hover:opacity-70 disabled:opacity-40"
                >
                  {verifying ? '验证中...' : '验证'}
                </button>
              </div>
              <input
                value={gh.repo}
                onChange={(e) => patchGh({ repo: e.target.value })}
                placeholder="用户名/仓库名，如 qingshui/mielle-data"
                className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
              {verifyMsg && (
                <p
                  className={`mt-1.5 text-[12px] ${
                    verifyMsg.ok ? 'text-[var(--text-1)] font-medium' : 'text-[var(--text-3)]'
                  }`}
                >
                  {verifyMsg.text}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[13px] text-[var(--text-3)] mb-1.5">分支</label>
                <input
                  value={gh.branch}
                  onChange={(e) => patchGh({ branch: e.target.value })}
                  placeholder="main"
                  className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
              </div>
              <div>
                <label className="block text-[13px] text-[var(--text-3)] mb-1.5">数据目录</label>
                <input
                  value={gh.dir}
                  onChange={(e) => patchGh({ dir: e.target.value })}
                  placeholder="mielle-data/"
                  className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
              </div>
            </div>
            <p className="-mt-2 text-[11px] text-[var(--text-4)]">
              所有分片文件（meta.json、books/、characters.json 等）将存放在该目录下
            </p>

            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">访问令牌 Token</label>
              <div className="relative">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={gh.token}
                  onChange={(e) => patchGh({ token: e.target.value })}
                  placeholder="github_pat_..."
                  className="w-full h-[46px] pl-3.5 pr-11 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[var(--text-3)]"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--text-4)]">
                需 fine-grained token，仅勾选该仓库的 Contents 读写权限
              </p>
            </div>

            <div className="p-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-hover)] text-[12px] text-[var(--text-3)] leading-relaxed">
              Token 与作品正文将保存在本机浏览器与你的 GitHub 仓库中，请务必使用私有仓库
            </div>
          </Card>

          {/* 3. 自动同步卡 */}
          <Card className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-bold text-[var(--text-1)]">自动同步</span>
              <CapsuleSwitch checked={gh.autoSync} onChange={(v) => patchGh({ autoSync: v })} />
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[13px] text-[var(--text-2)]">上传间隔</span>
              <select
                value={gh.intervalMinutes}
                onChange={(e) => patchGh({ intervalMinutes: Number(e.target.value) })}
                className="h-[36px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
              >
                <option value={15}>15 分钟</option>
                <option value={30}>30 分钟</option>
                <option value={60}>1 小时</option>
                <option value={360}>6 小时</option>
                <option value={1440}>24 小时</option>
              </select>
            </div>

            <div className="pt-2 border-t border-[var(--divider)] space-y-3">
              <div className="flex items-center justify-between text-[13px] text-[var(--text-2)]">
                <span>内容变更后延迟上传（防抖 3 分钟）</span>
                <CapsuleSwitch
                  checked={gh.triggerOnEdit}
                  onChange={(v) => patchGh({ triggerOnEdit: v })}
                />
              </div>
              <div className="flex items-center justify-between text-[13px] text-[var(--text-2)]">
                <span>打开应用时检查</span>
                <CapsuleSwitch
                  checked={gh.triggerOnOpen}
                  onChange={(v) => patchGh({ triggerOnOpen: v })}
                />
              </div>
              <div className="flex items-center justify-between text-[13px] text-[var(--text-2)]">
                <span>关闭页面前提示</span>
                <CapsuleSwitch
                  checked={gh.promptOnClose}
                  onChange={(v) => patchGh({ promptOnClose: v })}
                />
              </div>
              <div className="flex items-center justify-between text-[13px] text-[var(--text-2)]">
                <span>启动时自动拉取（远端更新则拉取）</span>
                <CapsuleSwitch
                  checked={gh.autoPullOnStart}
                  onChange={(v) => patchGh({ autoPullOnStart: v })}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--divider)] space-y-1 text-[12px] text-[var(--text-4)] leading-relaxed">
              <p>浏览器关闭后定时器不会后台运行。若到点时页面已关闭，将在下次打开应用时自动补齐一次上传。</p>
              <p>单次同步仅上传发生变化的文件，未变更不重复提交。</p>
            </div>
          </Card>

          {/* 4. 同步策略卡 */}
          <Card className="space-y-3">
            <div className="text-[15px] font-bold text-[var(--text-1)]">同步策略</div>
            <div className="text-[13px] text-[var(--text-3)]">冲突处理</div>
            <SegmentedControl
              options={[
                { value: 'remote' as SyncConflictPolicy, label: '远端优先' },
                { value: 'local' as SyncConflictPolicy, label: '本地优先' },
                { value: 'ask' as SyncConflictPolicy, label: '每次询问' },
              ]}
              value={gh.conflictPolicy}
              onChange={(val) => patchGh({ conflictPolicy: val })}
            />
          </Card>

          {/* 7. 可选加密卡 */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[15px] font-bold text-[var(--text-1)]">同步内容加密</div>
                <div className="text-[12px] text-[var(--text-3)]">
                  AES-GCM + PBKDF2（10 万次派生），文件后缀为 .enc.json
                </div>
              </div>
              <CapsuleSwitch
                checked={gh.encryptionEnabled}
                onChange={(nextVal) => {
                  if (!nextVal && gh.encryptionEnabled) {
                    setEncWarnOpen(true);
                  } else {
                    patchGh({ encryptionEnabled: nextVal });
                  }
                }}
              />
            </div>

            {gh.encryptionEnabled && (
              <div>
                <label className="block text-[13px] text-[var(--text-3)] mb-1.5">同步加密密码</label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    value={gh.encryptionPassphrase}
                    onChange={(e) => patchGh({ encryptionPassphrase: e.target.value })}
                    placeholder="输入同步加密密码（请牢记）"
                    className="w-full h-[44px] pl-3.5 pr-11 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[var(--text-3)]"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-[var(--text-4)]">
                  关闭加密或更换密码前，需先完整下载并解密，否则旧加密数据不可读
                </p>
              </div>
            )}
          </Card>

          {/* 8. 其他操作 */}
          <div className="flex items-center justify-between px-2 pt-1 text-[13px]">
            <button
              type="button"
              onClick={handleOpenRemoteList}
              className="text-[var(--text-1)] font-medium inline-flex items-center gap-1.5 hover:opacity-70"
            >
              <FolderOpen className="w-4 h-4 stroke-[1.5]" />
              <span>查看远端文件列表</span>
            </button>
            <button
              type="button"
              onClick={() => setDisconnectConfirmOpen(true)}
              className="text-[var(--text-3)] hover:text-[var(--text-1)]"
            >
              断开连接
            </button>
          </div>
        </div>
      </main>

      <BottomSheet
        open={errorDetailOpen}
        onClose={() => setErrorDetailOpen(false)}
        title="同步失败原因"
      >
        <p className="text-[14px] text-[var(--text-2)] leading-relaxed">
          {gh.lastError || '未知同步错误'}
        </p>
      </BottomSheet>

      <BottomSheet
        open={remoteFilesOpen}
        onClose={() => setRemoteFilesOpen(false)}
        title="远端仓库文件列表"
      >
        {loadingFiles ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-3)]">正在读取远端目录...</div>
        ) : remoteFiles.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-4)]">远端目录暂无文件</div>
        ) : (
          <div className="divide-y divide-[var(--divider)] max-h-[55vh] overflow-y-auto">
            {remoteFiles.map((f) => (
              <div key={f.path} className="py-2.5 flex items-center justify-between gap-3 text-[13px]">
                <span className="text-[var(--text-1)] truncate">{f.path}</span>
                <span className="text-[var(--text-3)] tabular-nums shrink-0">
                  {(f.size / 1024).toFixed(1)} KB
                </span>
              </div>
            ))}
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        open={conflictDialogOpen}
        onClose={() => setConflictDialogOpen(false)}
        title="发现同步冲突"
      >
        <div className="space-y-4">
          <p className="text-[12px] text-[var(--text-3)]">
            以下数据在本地与远端均有变动，请逐项选择保留方案：
          </p>
          <div className="space-y-3 max-h-[45vh] overflow-y-auto">
            {conflicts.map((c) => {
              const choice = conflictChoices[c.key] || 'remote';
              return (
                <div key={c.key} className="p-3 rounded-[12px] border border-[var(--border)] space-y-2">
                  <div className="text-[14px] font-semibold text-[var(--text-1)]">{c.label}</div>
                  <div className="text-[12px] text-[var(--text-3)] tabular-nums space-y-0.5">
                    <div>
                      本地修改：{new Date(c.localUpdatedAt).toLocaleString('zh-CN')}
                      {c.localWords !== undefined ? ` · ${c.localWords} 字` : ''}
                    </div>
                    <div>
                      远端修改：{new Date(c.remoteUpdatedAt).toLocaleString('zh-CN')}
                      {c.remoteWords !== undefined ? ` · ${c.remoteWords} 字` : ''}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {[
                      { id: 'remote' as const, label: '保留远端' },
                      { id: 'local' as const, label: '保留本地' },
                      ...(c.isBookShard ? [{ id: 'merge' as const, label: '按章节合并' }] : []),
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setConflictChoices((prev) => ({ ...prev, [c.key]: opt.id }))
                        }
                        className={`flex-1 h-[34px] rounded-full text-[12px] border ${
                          choice === opt.id
                            ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-semibold'
                            : 'border-[var(--border-deep)] text-[var(--text-2)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            onClick={async () => {
              if (pendingPayload) {
                await applyDownloadedPayload(pendingPayload, conflicts);
                const now = Date.now();
                updateSettings({
                  lastSyncAt: now,
                  githubSync: { ...gh, lastStatus: 'ok', lastSyncedAt: now },
                });
                setConflictDialogOpen(false);
                setPendingPayload(null);
                showToast('已完成冲突合并与恢复');
              }
            }}
            className="w-full h-[46px] rounded-[23px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            确认执行
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={encWarnOpen}
        title="关闭同步加密？"
        description="关闭加密或更换密码时，需先完整下载并解密旧数据，否则远端旧 .enc.json 文件将不可读。确定继续关闭吗？"
        confirmLabel="确认关闭"
        onCancel={() => setEncWarnOpen(false)}
        onConfirm={() => {
          patchGh({ encryptionEnabled: false });
          setEncWarnOpen(false);
        }}
      />

      <ConfirmDialog
        open={disconnectConfirmOpen}
        title="断开 GitHub 连接？"
        description="将清空本地保存的仓库信息与 Token，不会删除 GitHub 仓库中已上传的文件。"
        confirmLabel="确认断开"
        onCancel={() => setDisconnectConfirmOpen(false)}
        onConfirm={() => {
          patchGh({
            repo: '',
            token: '',
            lastStatus: 'never',
            lastError: undefined,
            lastSyncedHashes: {},
          });
          setVerifyMsg(null);
          setDisconnectConfirmOpen(false);
          showToast('已断开 GitHub 同步连接');
        }}
      />
    </div>
  );
};
