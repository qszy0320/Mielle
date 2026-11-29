import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Download, Upload } from 'lucide-react';
import { Card, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { dbApi } from '../db/indexedDb';
import { downloadTextFile, formatBackupFilename, parseBackupFile } from '../services/syncExport';
import { FullBackupPayload } from '../types/models';
import { countWords, uid } from '../utils/format';

interface BackupRestoreViewProps {
  onBack: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const BackupRestoreView: React.FC<BackupRestoreViewProps> = ({ onBack }) => {
  const {
    books,
    characters,
    chapters,
    storageEstimate,
    refreshStorageEstimate,
    requestPersistence,
    clearCacheOnly,
    saveBook,
    saveChapter,
    reloadAll,
    showToast,
  } = useApp();

  const [scrolled, setScrolled] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<FullBackupPayload | null>(null);
  const [overwriteConfirmOpen, setOverwriteConfirmOpen] = useState(false);
  const [clearCacheConfirmOpen, setClearCacheConfirmOpen] = useState(false);
  const [importTitle, setImportTitle] = useState('');
  const [importAuthor, setImportAuthor] = useState('');
  const [importText, setImportText] = useState('');

  useEffect(() => {
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  const totalLocalWords = useMemo(
    () => chapters.reduce((acc, c) => acc + (c.wordCount || countWords(c.content)), 0),
    [chapters]
  );

  const previewStats = useMemo(() => {
    if (!pendingBackup) return null;
    const chaps = pendingBackup.data.chapters || [];
    const words = chaps.reduce((acc, c) => acc + (c.wordCount || countWords(c.content)), 0);
    return {
      booksCount: pendingBackup.data.books?.length || 0,
      charsCount: pendingBackup.data.characters?.length || 0,
      words,
      exportedAt: pendingBackup.exportedAt
        ? new Date(pendingBackup.exportedAt).toLocaleString('zh-CN')
        : '未知时间',
    };
  }, [pendingBackup]);

  const handleExport = async () => {
    const payload = await dbApi.exportAllBackup();
    const filename = formatBackupFilename(new Date());
    downloadTextFile(filename, JSON.stringify(payload, null, 2), 'application/json');
    showToast(`已导出 ${filename}`);
  };

  const handlePickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (typeof reader.result === 'string') {
          const parsed = parseBackupFile(reader.result);
          setPendingBackup(parsed);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '备份文件解析失败');
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleImportTxtFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportText(reader.result);
        if (!importTitle) setImportTitle(file.name.replace(/\.(txt|md)$/i, ''));
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmBookImport = async () => {
    if (!importTitle.trim() || !importText.trim()) {
      showToast('请提供书名与文本内容');
      return;
    }
    const now = Date.now();
    const bookId = uid('book');
    await saveBook({
      id: bookId,
      title: importTitle.trim(),
      author: importAuthor.trim(),
      description: importText.slice(0, 120).replace(/\s+/g, ' '),
      status: 'unread',
      groupIds: [],
      tags: ['导入'],
      coverPresetIndex: 0,
      settings: {
        worldview: '',
        style: '',
        forbiddenWords: '',
        perspective: '第三人称',
        recentContextChars: 2000,
        tokenBudget: null,
      },
      rollingSummary: '',
      totalReadSeconds: 0,
      createdAt: now,
      updatedAt: now,
    });

    const lines = importText.split(/\r?\n/);
    const chapterRegex = /^(第[一二三四五六七八九十百千万0-9]+[章节回卷集篇].*|Chapter\s+\d+.*|#+ .+)$/i;
    const parsedChapters: { title: string; content: string }[] = [];
    let currentTitle = '第一章 正文';
    let buffer: string[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (chapterRegex.test(trimmed) && trimmed.length <= 45) {
        if (buffer.join('\n').trim()) {
          parsedChapters.push({ title: currentTitle, content: buffer.join('\n').trim() });
        }
        currentTitle = trimmed.replace(/^#+\s*/, '');
        buffer = [];
      } else {
        buffer.push(line);
      }
    }
    if (buffer.join('\n').trim()) {
      parsedChapters.push({ title: currentTitle, content: buffer.join('\n').trim() });
    }
    if (parsedChapters.length === 0) {
      parsedChapters.push({ title: '第一章', content: importText.trim() });
    }

    for (let i = 0; i < parsedChapters.length; i++) {
      const ch = parsedChapters[i];
      await saveChapter({
        id: uid('chap'),
        bookId,
        title: ch.title,
        content: ch.content,
        order: i + 1,
        status: 'final',
        wordCount: countWords(ch.content),
        createdAt: now + i,
        updatedAt: now + i,
      });
    }

    showToast(`已导入《${importTitle.trim()}》（共 ${parsedChapters.length} 章）`);
    setImportTitle('');
    setImportAuthor('');
    setImportText('');
  };

  const usagePct = Math.min(100, Math.round((storageEstimate.ratio || 0) * 100));

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar title="备份与恢复" onBack={onBack} scrolled={scrolled} />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-[720px] mx-auto px-[16px] pt-4 space-y-[14px]">
          {/* 存储与持久化状态 */}
          <Card className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[16px] font-bold text-[var(--text-1)]">本地存储状态</div>
              <span className="text-[12px] text-[var(--text-3)]">
                {storageEstimate.persisted ? '已获持久化保护' : '未锁定持久化'}
              </span>
            </div>

            {storageEstimate.supported ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12px] text-[var(--text-3)] tabular-nums">
                  <span>已用 {formatBytes(storageEstimate.usage)}</span>
                  <span>
                    总配额 {formatBytes(storageEstimate.quota)}（{usagePct}%）
                  </span>
                </div>
                <div className="w-full h-[4px] rounded-full bg-[var(--surface-2)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--ink)] transition-all duration-300"
                    style={{ width: `${Math.max(storageEstimate.usage > 0 ? 2 : 0, usagePct)}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="text-[12px] text-[var(--text-3)]">
                当前浏览器未提供存储配额查询接口
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const granted = await requestPersistence();
                  showToast(
                    granted
                      ? '已获得浏览器持久化存储授权'
                      : '浏览器暂未授予持久化权限，建议定期导出备份'
                  );
                }}
                className="pressable h-[40px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-1)]"
              >
                {storageEstimate.persisted ? '刷新持久化状态' : '申请持久化保护'}
              </button>
              <button
                type="button"
                onClick={() => setClearCacheConfirmOpen(true)}
                className="pressable h-[40px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-2)]"
              >
                清理缓存
              </button>
            </div>
          </Card>

          {/* 当前本地概览 + 导出卡 */}
          <Card className="space-y-4">
            <div className="text-[16px] font-bold text-[var(--text-1)]">导出本地备份</div>
            <p className="text-[13px] text-[var(--text-3)] leading-relaxed">
              生成单个完整 JSON 文件（包含全部书籍、章节、角色、文风、外观方案、阅读进度、统计与提示词模板，绝不含 API Key 与 GitHub Token），可与 GitHub 同步数据互为备份。
            </p>
            <div className="p-3 rounded-[10px] bg-[var(--surface-2)] text-[12px] text-[var(--text-3)] tabular-nums">
              当前本地数据：书籍 {books.length} 本 · 角色 {characters.length} 位 · 总字数{' '}
              {totalLocalWords.toLocaleString('zh-CN')} 字
            </div>
            <button
              type="button"
              onClick={handleExport}
              className="pressable w-full h-[46px] rounded-[23px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90"
            >
              <Download className="w-4 h-4 stroke-[1.75]" />
              <span>导出本地备份</span>
            </button>
          </Card>

          {/* 从本地恢复卡 */}
          <Card className="space-y-4">
            <div className="text-[16px] font-bold text-[var(--text-1)]">从本地恢复</div>

            <label className="w-full h-[54px] rounded-[12px] border border-dashed border-[var(--border-deep)] flex items-center justify-center gap-2 text-[13px] text-[var(--text-2)] cursor-pointer hover:bg-[var(--surface-hover)]">
              <Upload className="w-4 h-4 stroke-[1.5]" />
              <span>选择备份文件（.json）</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handlePickFile}
                className="hidden"
              />
            </label>

            {pendingBackup && previewStats && (
              <div className="p-4 rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface-hover)] space-y-3">
                <div className="text-[14px] font-semibold text-[var(--text-1)]">备份文件预览</div>
                <div className="grid grid-cols-2 gap-2 text-[13px] text-[var(--text-2)] tabular-nums">
                  <div>书籍数：{previewStats.booksCount} 本</div>
                  <div>角色数：{previewStats.charsCount} 位</div>
                  <div>总字数：{previewStats.words.toLocaleString('zh-CN')} 字</div>
                  <div className="col-span-2 text-[12px] text-[var(--text-3)]">
                    备份时间：{previewStats.exportedAt}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await dbApi.importBackup(pendingBackup, 'merge');
                      await reloadAll();
                      setPendingBackup(null);
                      showToast('已合并恢复本地备份');
                    }}
                    className="pressable h-[42px] rounded-full border border-[var(--ink)] bg-[var(--surface)] text-[13px] font-semibold text-[var(--text-1)]"
                  >
                    合并
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverwriteConfirmOpen(true)}
                    className="pressable h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
                  >
                    覆盖
                  </button>
                </div>
              </div>
            )}
          </Card>

          {/* 书籍导入（TXT / Markdown 自动拆章） */}
          <Card className="space-y-3.5">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 stroke-[1.5] text-[var(--text-2)]" />
              <div className="text-[16px] font-bold text-[var(--text-1)]">书籍导入（TXT / Markdown）</div>
            </div>
            <p className="text-[13px] text-[var(--text-3)] leading-relaxed">
              导入本地小说文件或粘贴文本，自动识别章节标题并拆章加入书架。
            </p>
            <label className="w-full h-[46px] rounded-[12px] border border-dashed border-[var(--border-deep)] flex items-center justify-center gap-2 text-[13px] text-[var(--text-2)] cursor-pointer hover:bg-[var(--surface-hover)]">
              <Upload className="w-4 h-4 stroke-[1.5]" />
              <span>选择本地 .txt / .md 文件自动拆章</span>
              <input
                type="file"
                accept=".txt,.md,text/plain"
                onChange={handleImportTxtFile}
                className="hidden"
              />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                value={importTitle}
                onChange={(e) => setImportTitle(e.target.value)}
                placeholder="书名"
                className="h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
              />
              <input
                value={importAuthor}
                onChange={(e) => setImportAuthor(e.target.value)}
                placeholder="作者（可选）"
                className="h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
              />
            </div>
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={5}
              placeholder="粘贴小说正文（自动识别“第X章”或 Markdown 标题拆分章节）"
              className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
            />
            <button
              type="button"
              onClick={() => void handleConfirmBookImport()}
              className="pressable w-full h-[44px] rounded-[22px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
            >
              导入并拆章入库
            </button>
          </Card>
        </div>
      </main>

      <ConfirmDialog
        open={clearCacheConfirmOpen}
        title="确认清理临时缓存？"
        description="仅清理生成日志、用量记录、阅读会话缓存与未完成草稿；您的书籍、章节、角色卡、文风与封面图集将完整保留。"
        confirmLabel="清理缓存"
        onCancel={() => setClearCacheConfirmOpen(false)}
        onConfirm={async () => {
          await clearCacheOnly();
          setClearCacheConfirmOpen(false);
          showToast('已清理临时缓存');
        }}
      />

      <ConfirmDialog
        open={overwriteConfirmOpen}
        title="确认覆盖本地数据？"
        description="覆盖恢复将清空当前设备上的全部书籍、章节、角色、文风、笔记与统计记录，再写入备份文件内容。此操作不可撤销。"
        confirmLabel="确认覆盖"
        onCancel={() => setOverwriteConfirmOpen(false)}
        onConfirm={async () => {
          if (pendingBackup) {
            await dbApi.importBackup(pendingBackup, 'overwrite');
            await reloadAll();
            setPendingBackup(null);
            setOverwriteConfirmOpen(false);
            showToast('已完成覆盖恢复');
          }
        }}
      />
    </div>
  );
};

