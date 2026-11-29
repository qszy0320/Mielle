import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Card } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';

interface AboutHelpViewProps {
  onBack: () => void;
}

const DECLARATIONS = [
  '本应用仅供个人学习、写作与阅读使用，禁止二改、二传、二贩，禁止任何形式的转售、倒卖、付费分发。',
  '禁止去除或修改本页中的制作人信息与声明内容后再行传播。',
  '禁止将本应用或其衍生版本用于商业用途；如需商用请联系制作人授权。',
  '应用本身不提供任何 AI 服务，所有生成能力依赖用户自行配置的第三方 API，费用与合规由使用者自行承担。',
  '作品内容、角色设定与阅读数据保存在本机浏览器及用户自己的 GitHub 仓库中，制作人不收集、不上传、不查看任何用户数据。',
  '仿冒、篡改、二次打包发布造成的一切后果由行为人自行承担。',
];

const FAQS = [
  {
    q: 'AI 生成失败怎么办',
    a: '请前往「我的 → 工具 → API 配置」，核对 Base URL、API Key 与默认模型名称，点击档案右下角「测试」查看真实返回状态码与中文错误说明（若提示 CORS 被拦截，请使用支持 CORS 的中转站或填写代理前缀）。',
  },
  {
    q: '换设备怎么同步',
    a: '在「我的 → 资源 → 数据同步」中配置你的私有 GitHub 仓库与 fine-grained Token 并点击「立即上传」。在另一台设备打开 Mielle 后，填入同一个仓库地址、分支、目录与 Token（如开启加密则填写相同同步密码），点击「立即下载」即可完整恢复。',
  },
  {
    q: '数据存在哪里',
    a: '本地数据存储在当前浏览器的 IndexedDB（书籍、分卷、章节、角色卡、文风设定、外观方案、笔记、阅读统计、用量记录、提示词模板）与 localStorage（API 配置、阅读排版偏好、同步配置）；同步至 GitHub 时，按 meta.json、books/{bookId}.json、characters.json、progress.json、stats.json、templates.json、settings.json 分片存放于你指定的目录（默认 mielle-data/）下。',
  },
  {
    q: '为什么关了页面不同步',
    a: '纯前端 Web 应用运行在浏览器标签页生命周期内，关闭页面后浏览器会终止所有定时器。若勾选了自动同步且到点时页面已关闭，Mielle 会在下次打开应用时自动检查并补齐一次上传。',
  },
  {
    q: '清空数据会删掉 GitHub 上的文件吗',
    a: '不会。「清空数据」仅清除本机浏览器 IndexedDB 与本地同步连接配置，GitHub 仓库中的远端备份文件不会被删除；如需清理远端文件，请前往 GitHub 仓库手动删除。',
  },
];

export const AboutHelpView: React.FC<AboutHelpViewProps> = ({ onBack }) => {
  const { showToast } = useApp();
  const [scrolled, setScrolled] = useState(false);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const handleCopyQq = () => {
    navigator.clipboard?.writeText('3466458637');
    showToast('已复制');
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar title="帮助与关于" onBack={onBack} scrolled={scrolled} />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-[720px] mx-auto px-[16px] pt-4 space-y-[14px]">
          {/* 1. 应用信息卡 */}
          <Card className="space-y-4">
            <div className="text-center space-y-1.5 pt-1">
              <div className="mx-auto w-11 h-11 rounded-[12px] border border-[var(--border-deep)] bg-[var(--ink)] flex items-center justify-center mb-2">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4.5 18.5V5.5L12 13.5L19.5 5.5V18.5"
                    stroke="var(--on-ink)"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <div className="text-[20px] font-bold text-[var(--text-1)]">Mielle</div>
              <div className="text-[12px] text-[var(--text-3)]">
                Mielle — 法语中意为「蜂蜜」，取蜜润绵长之意
              </div>
              <div className="text-[11px] text-[var(--text-4)] tracking-[0.08em] pt-0.5">
                AI Novel Studio · v1.0.0
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--divider)] flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[15px] text-[var(--text-1)] font-medium">
                制作人 清水煮羊（甜甜）
              </span>
              <button
                type="button"
                onClick={handleCopyQq}
                className="text-[13px] text-[var(--text-2)] hover:text-[var(--text-1)] underline underline-offset-2"
              >
                联系 QQ 3466458637
              </button>
            </div>

            <div className="pt-3 border-t border-[var(--divider)] text-[12px] text-[var(--text-3)] leading-relaxed">
              界面参考：界面布局与交互参考自 Reeden 阅读器（reeden.app），仅为个人学习与自用，非官方产品，与 Reeden 官方及其开发者无任何关联，未使用其名称、图标与源代码。
            </div>
          </Card>

          {/* 2. 使用声明卡 */}
          <Card className="space-y-3">
            <h3 className="text-[16px] font-bold text-[var(--text-1)]">使用声明</h3>
            <ul className="space-y-2.5">
              {DECLARATIONS.map((text, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 text-[13px] text-[var(--text-2)] leading-[1.8]"
                >
                  <span className="w-[5px] h-[5px] rounded-full bg-[var(--text-3)] mt-[10px] shrink-0" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </Card>

          {/* 3. 常见问题卡 */}
          <Card className="p-0 overflow-hidden">
            <div className="px-4 pt-4 pb-2 text-[16px] font-bold text-[var(--text-1)]">常见问题</div>
            <div className="divide-y divide-[var(--divider)]">
              {FAQS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={idx} className="px-4">
                    <button
                      type="button"
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      className="w-full py-3.5 flex items-center justify-between text-left gap-3"
                    >
                      <span className="text-[14px] font-medium text-[var(--text-1)]">{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-[var(--text-3)] shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="pb-3.5 pt-2 border-t border-[var(--divider)] text-[13px] text-[var(--text-3)] leading-relaxed">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
};
