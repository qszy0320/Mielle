import React, { useLayoutEffect, useRef, useState } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (val: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className = '',
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  useLayoutEffect(() => {
    const btn = btnRefs.current[value];
    const container = containerRef.current;
    if (!btn || !container) return;
    setIndicator({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
    });
  }, [value, options.length]);

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex items-center rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-1 ${className}`}
    >
      {indicator.width > 0 && (
        <div
          aria-hidden="true"
          style={{
            transform: `translateX(${indicator.left - 4}px)`,
            width: `${indicator.width}px`,
            transition:
              'transform 280ms var(--ease-spring), width 280ms var(--ease-spring)',
          }}
          className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-[7px] border border-[var(--border-l2)] bg-[var(--bg-canvas)]"
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[opt.value] = el;
            }}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`relative z-10 flex-1 whitespace-nowrap rounded-[7px] px-3 py-1.5 text-[13px] font-medium transition-colors duration-[180ms] ${
              active ? 'text-[var(--text-l3)]' : 'text-[var(--text-l4)] hover:text-[var(--text-l3)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
