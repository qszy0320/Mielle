import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Maximize2, Minimize2, Sparkles, Trash2 } from 'lucide-react';
import { BottomSheet, Card, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { estimateTokens } from '../services/contextBuilder';
import { WritingStyle } from '../types/models';
import { uid } from '../utils/format';

interface StyleEditorViewProps {
  initialStyle?: WritingStyle;
  onBack: () => void;
}

const STYLE_TEMPLATES: { name: string; content: string; example: string }[] = [
  {
    name: '冷峻克制流',
    content:
      '句式短促干净，少用抽象情绪形容词，用动作、环境细节与留白传递心理张力。避免堆砌辞藻与网络热梗，对话简练带有潜台词。',
    example:
      '雨敲在铁皮棚上，响声一顿一顿的。他把半截烟按灭在窗台水渍里，没回头：“钥匙在门框上，明早别吵醒我。”',
  },
  {
    name: '古典白描风',
    content:
      '语感典雅克制，善用白描勾勒器物、光影与风物节气。叙述节奏舒缓沉静，忌出现现代网络用语或过于直白的心理独白。',
    example:
      '暮色四合时，廊下铜灯才点起半盏。青石阶上积着昨日残雪，踩上去有极细碎的脆响，惊起檐角一只缩颈的寒雀。',
  },
  {
    name: '强节奏爽感网文',
    content:
      '开篇即入冲突，段落短小有力，每三百字设置一个情绪钩子或小反转。动作描写利落具画面感，反派与配角反应鲜明直接。',
    example:
      '话音未落，茶盏已擦着他耳畔飞过，在青砖墙上炸得粉碎。满堂哗然间，那人却只是掸了掸袖口灰尘，抬眼一笑。',
  },
  {
    name: '细腻心理意识流',
    content:
      '以贴近主角感知的微观视角展开，注重感官记忆、时间跳跃与内心独白的暗涌，善用通感与细节反复照应。',
    example:
      '钟摆声总比记忆慢半拍。他盯着白瓷碗边缘那道几乎看不见的裂纹，忽然想起七年前梅雨季里同样潮湿的木楼梯。',
  },
];

export const StyleEditorView: React.FC<StyleEditorViewProps> = ({ initialStyle, onBack }) => {
  const { saveStyle, deleteStyle, showToast } = useApp();

  const [name, setName] = useState(initialStyle?.name || '');
  const [content, setContent] = useState(initialStyle?.content || '');
  const [example, setExample] = useState(initialStyle?.example || '');
  const [isDefault, setIsDefault] = useState(initialStyle?.isDefault ?? false);
  const [exampleOpen, setExampleOpen] = useState(Boolean(initialStyle?.example?.trim()));
  const [fullscreen, setFullscreen] = useState(false);
  const [templateSheetOpen, setTemplateSheetOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const tokensEst = useMemo(
    () => estimateTokens(content) + (example.trim() ? estimateTokens(example) : 0),
    [content, example]
  );

  const handleSave = async () => {
    const cleanName = name.trim().slice(0, 30);
    const cleanContent = content.trim();
    if (!cleanName) {
      showToast('请先输入文风名称');
      return;
    }
    if (!cleanContent) {
      showToast('请填写文风内容');
      return;
    }
    const now = Date.now();
    await saveStyle({
      id: initialStyle?.id || uid('style'),
      name: cleanName,
      content: cleanContent,
      example: example.trim() || undefined,
      isDefault,
      createdAt: initialStyle?.createdAt || now,
      updatedAt: now,
    });
    showToast('已保存文风设定');
    onBack();
  };

  const handleDuplicate = async () => {
    if (!initialStyle) return;
    const now = Date.now();
    await saveStyle({
      id: uid('style'),
      name: `${name.trim() || initialStyle.name}（副本）`.slice(0, 30),
      content: content.trim() || initialStyle.content,
      example: example.trim() || undefined,
      isDefault: false,
      createdAt: now,
      updatedAt: now,
    });
    showToast('已复制并保存新文风');
    onBack();
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-[var(--bg)]">
      <SubPageTopBar
        title={initialStyle ? '编辑文风' : '新建文风'}
        onBack={onBack}
        scrolled={scrolled}
        rightAction="custom"
        rightNode={
          <button
            type="button"
            onClick={handleSave}
            className="px-3 py-1.5 rounded-full text-[14px] font-semibold text-[var(--text-1)] hover:bg-[var(--surface-2)] whitespace-nowrap"
          >
            保存
          </button>
        }
      />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        <div className="max-w-[720px] mx-auto w-full px-4 pt-4 pb-[calc(104px+env(safe-area-inset-bottom))] space-y-4">
          <Card>
            <div className="flex items-center justify-between mb-2">
              <label className="text-[14px] font-semibold text-[var(--text-1)]">文风名称</label>
              <span className="text-[11px] text-[var(--text-4)] tabular-nums">
                {name.length}/30
              </span>
            </div>
            <input
              type="text"
              maxLength={30}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：冷峻白描、悬疑短句"
              className="w-full h-[42px] px-3.5 rounded-[12px] bg-[var(--surface-2)] text-[15px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
            />
          </Card>

          <Card>
            <div className="flex items-center justify-between mb-2">
              <div>
                <label className="text-[14px] font-semibold text-[var(--text-1)]">文风内容</label>
                <span className="ml-2 text-[11px] text-[var(--text-4)] tabular-nums">
                  {content.length} 字 · 约 {tokensEst} tokens
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTemplateSheetOpen(true)}
                  className="px-2.5 py-1 rounded-full bg-[var(--surface-2)] text-[12px] text-[var(--text-2)] flex items-center gap-1"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>插入模板</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreen(true)}
                  aria-label="全屏编辑"
                  className="w-7 h-7 rounded-full bg-[var(--surface-2)] text-[var(--text-2)] flex items-center justify-center"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <textarea
              rows={9}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="描述叙事语调、句子长短、描写重心、用词偏好及需规避的表达方式……"
              className="w-full p-3.5 rounded-[12px] bg-[var(--surface-2)] font-mono text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)] leading-relaxed resize-y"
            />
          </Card>

          <Card>
            <button
              type="button"
              onClick={() => setExampleOpen((v) => !v)}
              className="w-full flex items-center justify-between"
            >
              <span className="text-[14px] font-semibold text-[var(--text-1)]">
                风格示例 <span className="text-[12px] font-normal text-[var(--text-4)]">可选</span>
              </span>
              {exampleOpen ? (
                <ChevronUp className="w-4 h-4 text-[var(--text-3)]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[var(--text-3)]" />
              )}
            </button>

            {exampleOpen && (
              <div className="mt-3">
                <textarea
                  rows={3}
                  value={example}
                  onChange={(e) => setExample(e.target.value)}
                  placeholder="贴入 100–300 字样段，AI 生成时会直接参考此句感（Token 超限时会优先裁剪示例）"
                  className="w-full p-3 rounded-[12px] bg-[var(--surface-2)] text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)] leading-relaxed resize-y"
                />
              </div>
            )}
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-semibold text-[var(--text-1)]">设为默认文风</div>
                <div className="text-[12px] text-[var(--text-3)] mt-0.5">
                  未单独指定文风的书籍生成时将默认应用此项
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isDefault}
                onClick={() => setIsDefault((v) => !v)}
                className={`w-[46px] h-[26px] rounded-full p-0.5 transition-colors shrink-0 ${
                  isDefault ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                }`}
              >
                <div
                  className={`w-[22px] h-[22px] rounded-full bg-[var(--surface)] transition-transform ${
                    isDefault ? 'translate-x-[20px]' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </Card>

          {initialStyle && (
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleDuplicate}
                className="h-[44px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-2)] flex items-center justify-center gap-1.5"
              >
                <Copy className="w-4 h-4 stroke-[1.5]" />
                <span>复制为新文风</span>
              </button>
              <button
                type="button"
                onClick={() => setDeleteOpen(true)}
                className="h-[44px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-3)] flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-4 h-4 stroke-[1.5]" />
                <span>删除文风</span>
              </button>
            </div>
          )}
        </div>
      </main>

      <footer className="flex-none border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[8px] px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-40">
        <div className="max-w-[720px] mx-auto w-full">
          <button
            type="button"
            onClick={handleSave}
            className="w-full h-[50px] rounded-[25px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold"
          >
            保存文风设定
          </button>
        </div>
      </footer>

      {/* 全屏文风内容编辑器 */}
      {fullscreen && (
        <div className="fixed inset-0 z-[80] bg-[var(--bg)] flex flex-col">
          <header className="h-[56px] px-4 border-b border-[var(--divider)] flex items-center justify-between flex-none">
            <span className="text-[15px] font-semibold text-[var(--text-1)]">
              {name.trim() || '文风内容全屏编辑'}
            </span>
            <button
              type="button"
              onClick={() => setFullscreen(false)}
              className="px-3 h-[34px] rounded-full bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-1)] flex items-center gap-1"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>完成</span>
            </button>
          </header>
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="输入详细的文风规范…"
            className="flex-1 w-full p-4 bg-[var(--bg)] font-mono text-[14px] text-[var(--text-1)] leading-relaxed resize-none"
          />
          <div className="px-4 py-2 border-t border-[var(--divider)] text-[12px] text-[var(--text-3)] tabular-nums">
            {content.length} 字 · 约 {estimateTokens(content)} tokens
          </div>
        </div>
      )}

      {/* 模板抽屉 */}
      <BottomSheet
        open={templateSheetOpen}
        onClose={() => setTemplateSheetOpen(false)}
        title="插入常用文风模板"
      >
        <div className="space-y-2.5">
          {STYLE_TEMPLATES.map((tpl) => (
            <div
              key={tpl.name}
              className="p-3.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-semibold text-[var(--text-1)]">{tpl.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (!name.trim()) setName(tpl.name);
                    setContent(tpl.content);
                    setExample(tpl.example);
                    setExampleOpen(true);
                    setTemplateSheetOpen(false);
                    showToast(`已载入「${tpl.name}」`);
                  }}
                  className="px-3 h-[28px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px]"
                >
                  选用
                </button>
              </div>
              <p className="text-[12px] text-[var(--text-3)] leading-relaxed">{tpl.content}</p>
            </div>
          ))}
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={deleteOpen}
        title="删除文风设定"
        description="确定删除当前文风设定吗？此操作不可撤销。"
        confirmLabel="删除"
        onCancel={() => setDeleteOpen(false)}
        onConfirm={async () => {
          if (initialStyle) {
            await deleteStyle(initialStyle.id);
            showToast('已删除文风设定');
          }
          setDeleteOpen(false);
          onBack();
        }}
      />
    </div>
  );
};
