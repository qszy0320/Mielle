import React from 'react';
import { BookMarked, Feather, Layers, User } from 'lucide-react';
import type { MainTab } from '../../types/mielle';

interface FloatingIslandNavProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
}

const NAV_ITEMS: Array<{
  id: MainTab;
  label: string;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'bookshelf', label: '书架', Icon: BookMarked },
  { id: 'create', label: '创作', Icon: Feather },
  { id: 'library', label: '素材', Icon: Layers },
  { id: 'me', label: '我的', Icon: User },
];

export function FloatingIslandNav({
  activeTab,
  onSelectTab,
}: FloatingIslandNavProps) {
  return (
    <nav
      aria-label="主导航"
      className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 pointer-events-none"
    >
      <div className="pointer-events-auto grid h-16 w-full max-w-md grid-cols-4 items-center rounded-[22px] border border-[var(--border-l2)] bg-[var(--bg-canvas)]/92 px-2 backdrop-blur-md">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className="relative flex h-12 flex-col items-center justify-center gap-0.5 rounded-[14px]"
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="animate-check-pop absolute inset-x-2 inset-y-0.5 rounded-[14px] bg-[var(--bg-l1)]"
                />
              )}
              <Icon
                key={active ? `${id}-active` : id}
                strokeWidth={active ? 2 : 1.5}
                className={`relative z-10 h-[20px] w-[20px] transition-colors duration-[180ms] ${
                  active
                    ? 'animate-nav-icon text-[var(--text-l3)]'
                    : 'text-[var(--text-muted)]'
                }`}
              />
              <span
                className={`relative z-10 text-[10px] font-medium transition-colors duration-[180ms] ${
                  active ? 'text-[var(--text-l3)]' : 'text-[var(--text-muted)]'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
