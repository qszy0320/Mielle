import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, Plus, Search, User } from 'lucide-react';
import { BlobImage } from '../components/ui/BlobImage';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar, ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { CharacterCard, CharacterPosition } from '../types/models';
import { countWords, uid } from '../utils/format';

interface CharacterListViewProps {
  onBack: () => void;
  onNewCharacter: () => void;
  onEditCharacter: (character: CharacterCard) => void;
}

type PositionFilter = 'all' | CharacterPosition;
type ModeFilter = 'all' | 'detail' | 'free';
type SortMode = 'createdAt' | 'position' | 'roleName';

const POSITION_ORDER: Record<CharacterPosition, number> = {
  主角: 0,
  配角: 1,
  反派: 2,
  路人: 3,
};

export const CharacterListView: React.FC<CharacterListViewProps> = ({
  onBack,
  onNewCharacter,
  onEditCharacter,
}) => {
  const { characters, saveCharacter, deleteCharacter, showToast } = useApp();

  const [scrolled, setScrolled] = useState(false);
  const [posFilter, setPosFilter] = useState<PositionFilter>('all');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('createdAt');

  const [tagSheetOpen, setTagSheetOpen] = useState(false);
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [menuChar, setMenuChar] = useState<CharacterCard | null>(null);
  const [confirmModeSwitchChar, setConfirmModeSwitchChar] = useState<CharacterCard | null>(null);
  const [confirmDeleteChar, setConfirmDeleteChar] = useState<CharacterCard | null>(null);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of characters) {
      for (const t of c.tags || []) {
        if (t.trim()) map.set(t.trim(), (map.get(t.trim()) || 0) + 1);
      }
    }
    return Array.from(map.entries());
  }, [characters]);

  const filteredList = useMemo(() => {
    let list = [...characters];
    if (posFilter !== 'all') {
      list = list.filter((c) => c.position === posFilter);
    }
    if (modeFilter !== 'all') {
      list = list.filter((c) => c.profileMode === modeFilter);
    }
    if (selectedTags.length > 0) {
      list = list.filter((c) => selectedTags.every((t) => (c.tags || []).includes(t)));
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          c.roleName.toLowerCase().includes(q) ||
          c.realName.toLowerCase().includes(q) ||
          c.aliases.some((a) => a.toLowerCase().includes(q)) ||
          (c.tags || []).some((t) => t.toLowerCase().includes(q)) ||
          c.identity.toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => {
      if (sortMode === 'position') {
        const diff = POSITION_ORDER[a.position] - POSITION_ORDER[b.position];
        if (diff !== 0) return diff;
      }
      if (sortMode === 'roleName') {
        return a.roleName.localeCompare(b.roleName, 'zh-CN');
      }
      return b.createdAt - a.createdAt;
    });
    return list;
  }, [characters, posFilter, modeFilter, selectedTags, searchQuery, sortMode]);

  const handleDuplicate = async (char: CharacterCard) => {
    const now = Date.now();
    const cloned: CharacterCard = {
      ...char,
      id: uid('char'),
      roleName: `${char.roleName} 副本`,
      createdAt: now,
      updatedAt: now,
    };
    await saveCharacter(cloned);
    showToast('已复制为新角色');
  };

  const handleToggleInclude = async (char: CharacterCard) => {
    const next = {
      ...char,
      includeInContext: !char.includeInContext,
      updatedAt: Date.now(),
    };
    await saveCharacter(next);
    setMenuChar(next);
    showToast(next.includeInContext ? '已开启参与 AI 生成' : '已关闭参与 AI 生成');
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar
        title="角色管理"
        onBack={onBack}
        scrolled={scrolled}
        rightAction="custom"
        rightNode={
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSortSheetOpen(true)}
              aria-label="排序选项"
              className="w-[34px] h-[34px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)]"
            >
              <ThreeDotsIcon />
            </button>
            <button
              type="button"
              onClick={onNewCharacter}
              aria-label="新建角色"
              className="w-[34px] h-[34px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)]"
            >
              <Plus className="w-[22px] h-[22px] stroke-[1.5]" />
            </button>
          </div>
        }
      />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-[720px] mx-auto px-[16px] pt-3 space-y-3">
          {/* 首行筛选：「全部 / 主角 / 配角 / 反派 / 路人」 + 右侧「标签 ⌄」胶囊多选 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3.5 overflow-x-auto no-scrollbar">
              {(['all', '主角', '配角', '反派', '路人'] as PositionFilter[]).map((p) => {
                const active = posFilter === p;
                const label = p === 'all' ? '全部' : p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPosFilter(p)}
                    className={`relative pb-1.5 text-[14px] whitespace-nowrap transition-colors ${
                      active ? 'font-semibold text-[var(--text-1)]' : 'text-[var(--text-4)]'
                    }`}
                  >
                    {label}
                    {active && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--ink)]" />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setTagSheetOpen(true)}
              className={`h-[32px] px-3 rounded-[16px] text-[12px] inline-flex items-center gap-1 shrink-0 transition-colors ${
                selectedTags.length > 0
                  ? 'bg-[var(--ink)] text-[var(--on-ink)] font-semibold'
                  : 'bg-[var(--surface-2)] text-[var(--text-3)]'
              }`}
            >
              <span>{selectedTags.length > 0 ? `标签(${selectedTags.length})` : '标签'}</span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>

          {/* 第二行视图切换：「全部 / 详细 / 笼统」 */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex p-0.5 rounded-[10px] bg-[var(--surface-2)]">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'detail', label: '详细' },
                  { id: 'free', label: '笼统' },
                ] as { id: ModeFilter; label: string }[]
              ).map((m) => {
                const active = modeFilter === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModeFilter(m.id)}
                    className={`px-3 h-[28px] rounded-[8px] text-[12px] transition-colors ${
                      active
                        ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold border border-[var(--border)]'
                        : 'text-[var(--text-3)]'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            {selectedTags.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedTags([])}
                className="text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
              >
                清除标签
              </button>
            )}
          </div>

          {/* 搜索框 */}
          <div className="relative">
            <Search className="w-[17px] h-[17px] stroke-[1.5] text-[var(--text-4)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索角色名 / 姓名 / 标签"
              className="w-full h-[44px] rounded-full bg-[var(--surface-2)] pl-10 pr-4 text-[14px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
            />
          </div>

          {/* 角色卡列表 / 空态 */}
          {filteredList.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-center">
              <div className="w-[68px] h-[68px] rounded-full border border-[var(--border-deep)] bg-[var(--surface-hover)] flex items-center justify-center text-[var(--text-4)]">
                <User className="w-[32px] h-[32px] stroke-[1.35]" />
              </div>
              <p className="mt-4 text-[14px] text-[var(--text-3)]">
                {characters.length === 0 ? '角色库还是空的，先建一个角色吧' : '没有符合筛选条件的角色'}
              </p>
              <button
                type="button"
                onClick={onNewCharacter}
                className="mt-4 px-6 h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold hover:opacity-90"
              >
                新建角色
              </button>
            </div>
          ) : (
            <div className="space-y-[12px] pt-1">
              {filteredList.map((char) => {
                const initial = (char.roleName || char.realName || '角').slice(0, 1);
                const traitsLine = (char.traits || []).slice(0, 3).join(' · ');
                const tagsLine = (char.tags || []).slice(0, 3).join(' · ');
                const secondLineParts = [char.realName, char.identity].filter(Boolean);

                const filledFieldsCount = (char.detailFields || []).filter((f) => f.value.trim()).length;
                const modeBadge =
                  char.profileMode === 'free'
                    ? `笼统 · ${countWords(char.freeText || '')} 字`
                    : `详细 · ${filledFieldsCount || char.detailFields?.length || 0} 项`;

                return (
                  <div
                    key={char.id}
                    onClick={() => onEditCharacter(char)}
                    className={`bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-[14px] flex items-start gap-3.5 cursor-pointer hover:bg-[var(--surface-hover)] transition-colors ${
                      char.includeInContext === false ? 'opacity-65' : ''
                    }`}
                  >
                    {/* 左侧圆形头像 52px */}
                    <div className="w-[52px] h-[52px] rounded-full bg-[var(--surface-2)] border border-[var(--border)] overflow-hidden flex items-center justify-center shrink-0">
                      {char.avatarImageId || char.avatar ? (
                        <BlobImage
                          imageId={char.avatarImageId}
                          srcFallback={char.avatar}
                          variant="thumb"
                          alt={char.roleName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[18px] font-semibold text-[var(--text-3)] select-none">
                          {initial}
                        </span>
                      )}
                    </div>

                    {/* 右侧信息 */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[16px] font-bold text-[var(--text-1)] truncate">
                            {char.roleName}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[11px] text-[var(--text-3)] shrink-0">
                            {char.position}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] text-[var(--text-4)] tabular-nums">
                            {modeBadge}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuChar(char);
                            }}
                            aria-label={`${char.roleName} 更多操作`}
                            className="w-7 h-7 -mr-1 rounded-full flex items-center justify-center text-[var(--text-4)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
                          >
                            <ThreeDotsIcon />
                          </button>
                        </div>
                      </div>

                      <div className="mt-1 text-[13px] text-[var(--text-3)] truncate">
                        {secondLineParts.length > 0 ? secondLineParts.join(' · ') : '全局角色库'}
                        {char.includeInContext === false ? ' · 未参与生成' : ''}
                      </div>

                      <div className="mt-1 text-[12px] text-[var(--text-4)] truncate min-h-[18px]">
                        {traitsLine || tagsLine || '暂无性格关键词'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* 标签多选筛选面板 */}
      <BottomSheet open={tagSheetOpen} onClose={() => setTagSheetOpen(false)} title="按标签筛选（多选）">
        {allTags.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-4)]">
            暂无角色标签，可在角色编辑页基础区添加标签
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {allTags.map(([tag, count]) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setSelectedTags((prev) =>
                        active ? prev.filter((x) => x !== tag) : [...prev, tag]
                      )
                    }
                    className={`px-3.5 h-[34px] rounded-full text-[13px] border inline-flex items-center gap-1.5 transition-colors ${
                      active
                        ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-medium'
                        : 'bg-[var(--surface-2)] text-[var(--text-2)] border-transparent'
                    }`}
                  >
                    {active && <Check className="w-3.5 h-3.5" />}
                    <span>{tag}</span>
                    <span className={`text-[11px] ${active ? 'opacity-75' : 'text-[var(--text-3)]'}`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedTags([])}
                className="h-[42px] rounded-full border border-[var(--border-deep)] text-[13px] text-[var(--text-2)]"
              >
                清空选择
              </button>
              <button
                type="button"
                onClick={() => setTagSheetOpen(false)}
                className="h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
              >
                完成
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* 排序面板 */}
      <BottomSheet open={sortSheetOpen} onClose={() => setSortSheetOpen(false)} title="角色排序方式">
        <div className="space-y-1.5">
          {[
            { id: 'createdAt' as SortMode, label: '按创建时间倒序（默认）' },
            { id: 'position' as SortMode, label: '按角色定位排序（主角优先）' },
            { id: 'roleName' as SortMode, label: '按角色名拼音排序' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setSortMode(opt.id);
                setSortSheetOpen(false);
              }}
              className={`w-full h-[46px] px-4 rounded-[12px] text-left text-[14px] ${
                sortMode === opt.id
                  ? 'bg-[var(--surface-2)] font-semibold text-[var(--text-1)]'
                  : 'text-[var(--text-2)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </BottomSheet>

      {/* 角色卡菜单 */}
      <BottomSheet
        open={!!menuChar}
        onClose={() => setMenuChar(null)}
        title={menuChar?.roleName || '角色操作'}
      >
        {menuChar && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const t = menuChar;
                setMenuChar(null);
                onEditCharacter(t);
              }}
              className="w-full h-[46px] rounded-[12px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
            >
              编辑角色
            </button>

            <button
              type="button"
              onClick={() => {
                const t = menuChar;
                setMenuChar(null);
                setConfirmModeSwitchChar(t);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
            >
              切换为人设模式（{menuChar.profileMode === 'detail' ? '改为笼统' : '改为详细'}）
            </button>

            <div className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] flex items-center justify-between">
              <span className="text-[14px] text-[var(--text-1)]">参与生成</span>
              <button
                type="button"
                role="switch"
                aria-checked={menuChar.includeInContext}
                onClick={() => handleToggleInclude(menuChar)}
                className={`w-[42px] h-[24px] rounded-full p-0.5 transition-colors ${
                  menuChar.includeInContext ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                }`}
              >
                <div
                  className={`w-[20px] h-[20px] rounded-full bg-[var(--surface)] transition-transform ${
                    menuChar.includeInContext ? 'translate-x-[18px]' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                const t = menuChar;
                setMenuChar(null);
                await handleDuplicate(t);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
            >
              复制为新角色
            </button>
            <button
              type="button"
              onClick={() => {
                const t = menuChar;
                setMenuChar(null);
                setConfirmDeleteChar(t);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-3)]"
            >
              删除角色
            </button>
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!confirmModeSwitchChar}
        title="切换人设模式？"
        description={`将把「${confirmModeSwitchChar?.roleName || ''}」切换为${
          confirmModeSwitchChar?.profileMode === 'detail' ? '笼统' : '详细'
        }模式。详细字段与笼统文本均各自保留不丢失，仅改变编辑界面与 AI 注入来源。`}
        confirmLabel="确认切换"
        onCancel={() => setConfirmModeSwitchChar(null)}
        onConfirm={async () => {
          if (confirmModeSwitchChar) {
            const nextMode = confirmModeSwitchChar.profileMode === 'detail' ? 'free' : 'detail';
            await saveCharacter({
              ...confirmModeSwitchChar,
              profileMode: nextMode,
              updatedAt: Date.now(),
            });
            setConfirmModeSwitchChar(null);
            showToast(`已切换为${nextMode === 'detail' ? '详细' : '笼统'}模式`);
          }
        }}
      />

      <ConfirmDialog
        open={!!confirmDeleteChar}
        title="确认删除角色？"
        description="删除后该角色设定不可恢复，且不再注入 AI 生成上下文"
        confirmLabel="确认删除"
        onCancel={() => setConfirmDeleteChar(null)}
        onConfirm={async () => {
          if (confirmDeleteChar) {
            await deleteCharacter(confirmDeleteChar.id);
            setConfirmDeleteChar(null);
            showToast('已删除角色');
          }
        }}
      />
    </div>
  );
};
