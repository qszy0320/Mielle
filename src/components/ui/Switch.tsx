import React from 'react';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
  darkContext?: boolean;
  showStatusText?: boolean;
}

export function Switch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  darkContext = false,
  showStatusText = true,
}: SwitchProps) {
  const trackBg = disabled ? '#F0F0F2' : checked ? '#141416' : '#E8E8EA';
  const thumbBg = disabled ? '#E8E8EA' : '#FFFFFF';
  const outerRing = darkContext
    ? '0 0 0 1px rgba(255, 255, 255, 0.18)'
    : '0 0 0 1px rgba(0, 0, 0, 0.12)';

  return (
    <div
      className={`inline-flex items-center gap-2 shrink-0 ${
        disabled ? 'opacity-60 cursor-not-allowed' : ''
      }`}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (!disabled) onChange(!checked);
        }}
        style={{
          width: '46px',
          height: '28px',
          padding: '3px',
          borderRadius: '14px',
          backgroundColor: trackBg,
          boxShadow: outerRing,
          transition: 'background-color 180ms ease, transform 140ms ease',
        }}
        className={`relative inline-flex items-center shrink-0 border-0 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141416] ${
          disabled ? 'cursor-not-allowed' : 'cursor-pointer active:scale-[0.96]'
        }`}
      >
        <span
          aria-hidden="true"
          style={{
            width: '22px',
            height: '22px',
            borderRadius: '9999px',
            backgroundColor: thumbBg,
            border: !disabled && !checked ? '1px solid #D5D5D8' : '1px solid transparent',
            transform: checked ? 'translateX(18px)' : 'translateX(0px)',
            transition: 'transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1)',
            boxSizing: 'border-box',
          }}
          className="pointer-events-none block"
        />
      </button>
      {showStatusText && (
        <span className="text-[12px] text-[#8C8C94] whitespace-nowrap select-none">
          {checked ? '已开启' : '已关闭'}
        </span>
      )}
    </div>
  );
}
