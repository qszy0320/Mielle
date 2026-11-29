import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Check, RotateCcw, Settings2 } from 'lucide-react';
import { ApiRequestError, getConsecutiveAiFailures, maskSecretUrlOrKey } from '../../services/aiClient';

interface AiErrorCardProps {
  error: ApiRequestError | { zhReason: string; status?: number; rawMessage?: string } | null;
  title?: string;
  hasPartialOutput?: boolean;
  onRetry?: () => void;
  onOpenApiConfig?: () => void;
  onRefetchModels?: () => void;
  onSecondaryAction?: () => void;
  secondaryLabel?: string;
  compact?: boolean;
}

export const AiErrorCard: React.FC<AiErrorCardProps> = ({
  error,
  title,
  hasPartialOutput = false,
  onRetry,
  onOpenApiConfig,
  onRefetchModels,
  onSecondaryAction,
  secondaryLabel,
  compact = false,
}) => {
  const [diagOpen, setDiagOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!error) return null;

  const isRich = error instanceof ApiRequestError;
  const diag = isRich ? error.diagnostics : undefined;
  const isHtml = isRich ? Boolean(error.isHtmlResponse) : false;
  const canFetchModels = isRich ? Boolean(error.canSwitchToFetchModels) : false;
  const resetHint = isRich ? error.resetAfterHint : undefined;
  const consecutive = isRich
    ? error.consecutiveFailures ?? getConsecutiveAiFailures()
    : getConsecutiveAiFailures();

  const headline = title || (error.status ? `调用失败（${error.status}）` : '调用失败');
  const lines = error.zhReason.split('\n').filter(Boolean);

  const diagnosticText = [
    `错误摘要：${lines[0] || error.zhReason}`,
    error.status ? `状态码：${error.status}` : '',
    diag ? `请求地址：${diag.method} ${maskSecretUrlOrKey(diag.finalUrl)}` : '',
    diag ? `协议类型：${diag.protocol}` : '',
    diag ? `使用模型：${diag.model}` : '',
    diag ? `流式模式：${diag.stream ? '是' : '否'}` : '',
    diag?.paramsSummary ? `请求参数：${diag.paramsSummary}` : '',
    diag?.contentType ? `响应类型：${diag.contentType}` : '',
    diag ? `耗时：${diag.durationMs}ms` : '',
    diag?.autoAppendedV1 ? '路径处理：已自动补全 /v1（或 /v1beta）' : '',
    diag?.responsePreview
      ? `返回内容预览：${maskSecretUrlOrKey(diag.responsePreview)}`
      : error.rawMessage
      ? `原始信息：${maskSecretUrlOrKey(error.rawMessage.slice(0, 200))}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const handleCopyDiag = async () => {
    try {
      await navigator.clipboard.writeText(diagnosticText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className={`rounded-[14px] border border-[var(--border)] bg-[var(--surface-2)] ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[15px] font-semibold text-[var(--text-1)] leading-snug">
            {headline}
          </div>
          {error.status && (
            <span className="text-[11px] font-mono text-[var(--text-3)] tabular-nums shrink-0 pt-0.5">
              HTTP {error.status}
            </span>
          )}
        </div>

        <div className="text-[13px] text-[var(--text-2)] leading-relaxed whitespace-pre-wrap break-all">
          {lines.join('\n')}
        </div>

        {resetHint && (
          <div className="text-[12px] text-[var(--text-3)]">{resetHint}</div>
        )}

        {isRich && error.possibleCauses && error.possibleCauses.length > 0 && !isHtml && (
          <ul className="pt-1 space-y-0.5 text-[12px] text-[var(--text-3)] leading-relaxed">
            {error.possibleCauses.slice(0, 3).map((cause, i) => (
              <li key={i}>· {cause}</li>
            ))}
          </ul>
        )}

        {consecutive >= 3 && (
          <div className="mt-1.5 pt-2 border-t border-[var(--divider)] text-[12px] text-[var(--text-2)]">
            已连续失败 {consecutive} 次，建议先到 API 配置页点击「测试连通性」确认地址与密钥是否可用。
          </div>
        )}
      </div>

      {/* 操作按钮栏 */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="h-[34px] px-3.5 rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-semibold inline-flex items-center gap-1.5 pressable"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{hasPartialOutput ? '继续' : '重试'}</span>
          </button>
        )}

        {(isHtml || onOpenApiConfig) && onOpenApiConfig && (
          <button
            type="button"
            onClick={onOpenApiConfig}
            className="h-[34px] px-3.5 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] font-medium text-[var(--text-1)] inline-flex items-center gap-1.5 pressable"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>{isHtml ? '检查 Base URL' : '检查 API 配置'}</span>
          </button>
        )}

        {canFetchModels && onRefetchModels && (
          <button
            type="button"
            onClick={onRefetchModels}
            className="h-[34px] px-3.5 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] font-medium text-[var(--text-1)] pressable"
          >
            重新拉取模型列表
          </button>
        )}

        {onSecondaryAction && secondaryLabel && (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="h-[34px] px-3.5 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[12px] text-[var(--text-3)] pressable"
          >
            {secondaryLabel}
          </button>
        )}

        <button
          type="button"
          onClick={() => setDiagOpen((v) => !v)}
          className="ml-auto h-[32px] px-2 text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)] inline-flex items-center gap-0.5"
        >
          <span>{isHtml ? '查看诊断信息' : '查看详情'}</span>
          {diagOpen ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* 可展开诊断信息面板（密钥已脱敏） */}
      {diagOpen && (
        <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-3)]">
              请求诊断信息（已对密钥脱敏）
            </span>
            <button
              type="button"
              onClick={handleCopyDiag}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-1)] hover:opacity-75"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? '已复制' : '一键复制'}</span>
            </button>
          </div>
          <pre className="text-[11px] font-mono text-[var(--text-2)] whitespace-pre-wrap break-all leading-relaxed max-h-48 overflow-y-auto tabular-nums">
            {diagnosticText}
          </pre>
        </div>
      )}
    </div>
  );
};
