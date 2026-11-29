import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { AiErrorCard } from '../components/ui/AiErrorCard';
import { BottomSheet, Card, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar, ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import {
  ApiRequestError,
  computeProfileSignature,
  fetchModelsFromProfile,
  maskSecretUrlOrKey,
  normalizeInputUrl,
  previewEndpointUrl,
  resolveProfileEndpoint,
  testApiProfile,
} from '../services/aiClient';
import {
  ApiModelParams,
  ApiParamPreset,
  ApiProfile,
  ApiProtocol,
  CharacterInjectMode,
  EndpointProbeLog,
  ProbeStepResult,
} from '../types/models';
import { uid } from '../utils/format';
import { clearProbeLogs, loadProbeLogs } from '../utils/storage';

interface ApiConfigViewProps {
  onBack: () => void;
}

const PROTOCOL_LABELS: Record<ApiProtocol, string> = {
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  custom: '自定义',
};

interface ProviderPresetDef {
  id: string;
  label: string;
  url: string;
  protocol: ApiProtocol;
}

const PROVIDER_PRESETS: ProviderPresetDef[] = [
  { id: 'openai', label: 'OpenAI 官方', url: 'https://api.openai.com/v1', protocol: 'openai' },
  { id: 'anthropic', label: 'Claude 官方', url: 'https://api.anthropic.com', protocol: 'anthropic' },
  {
    id: 'gemini',
    label: 'Gemini 官方',
    url: 'https://generativelanguage.googleapis.com',
    protocol: 'gemini',
  },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com', protocol: 'openai' },
  { id: 'siliconflow', label: '硅基流动', url: 'https://api.siliconflow.cn', protocol: 'openai' },
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api', protocol: 'openai' },
  {
    id: 'relay',
    label: 'NewAPI / 中转',
    url: 'https://your-relay.example.com',
    protocol: 'openai',
  },
  { id: 'custom', label: '自定义', url: '手填完整或基础地址', protocol: 'custom' },
];

function createEmptyProfile(hasAny: boolean): ApiProfile {
  return {
    id: uid('api'),
    name: hasAny ? '备用配置' : '默认配置',
    providerId: 'openai',
    providerLabel: 'OpenAI 官方',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    customFullEndpoint: false,
    autoResolve: true,
    apiKey: '',
    models: ['gpt-4o-mini', 'gpt-4o'],
    defaultModel: 'gpt-4o-mini',
    presets: [],
    stream: true,
    timeoutMs: 120000,
    maxRetries: 1,
    customHeaders: {},
    enabled: true,
    isDefault: !hasAny,
  };
}

function parseNullableNum(raw: string): number | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

interface NullableParamFieldProps {
  label: string;
  value?: number;
  onChange: (val: number | undefined) => void;
  min: number;
  max: number;
  step: number;
  placeholder?: string;
  withSlider?: boolean;
}

const NullableParamField: React.FC<NullableParamFieldProps> = ({
  label,
  value,
  onChange,
  min,
  max,
  step,
  placeholder = '不限制 / 默认',
  withSlider = true,
}) => {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="text-[13px] text-[var(--text-3)]">{label}</label>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-[var(--text-4)] tabular-nums">
            {value !== undefined ? value : '留空不传'}
          </span>
          {value !== undefined && (
            <button
              type="button"
              onClick={() => onChange(undefined)}
              className="text-[11px] text-[var(--text-3)] hover:text-[var(--text-1)] underline underline-offset-2"
            >
              清空
            </button>
          )}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {withSlider && (
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value ?? min}
            onChange={(e) => onChange(Number(e.target.value))}
            className="mg-slider flex-1"
          />
        )}
        <input
          type="number"
          step={step}
          min={min}
          max={max}
          value={value ?? ''}
          placeholder={placeholder}
          onChange={(e) => {
            const parsed = parseNullableNum(e.target.value);
            onChange(parsed);
          }}
          className={`${
            withSlider ? 'w-[104px]' : 'w-full'
          } h-[40px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)] tabular-nums focus:border-[var(--ink)]`}
        />
      </div>
    </div>
  );
};

export const ApiConfigView: React.FC<ApiConfigViewProps> = ({ onBack }) => {
  const { apiProfiles, setApiProfiles, proxyPrefix, setProxyPrefix, settings, updateSettings, showToast } =
    useApp();

  const [scrolledList, setScrolledList] = useState(false);
  const [scrolledEdit, setScrolledEdit] = useState(false);

  const [editing, setEditing] = useState<ApiProfile | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [headersJsonInput, setHeadersJsonInput] = useState('{}');
  const [manualModelInput, setManualModelInput] = useState('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<{
    ok: boolean;
    text: string;
    errorObj?: ApiRequestError;
  } | null>(null);
  const [moreParamsOpen, setMoreParamsOpen] = useState(false);
  const [editorTestStatus, setEditorTestStatus] = useState<{
    ok: boolean;
    text: string;
    steps?: ProbeStepResult[];
    errorObj?: ApiRequestError;
  } | null>(null);
  const [editorTesting, setEditorTesting] = useState(false);
  const [liveProbeSteps, setLiveProbeSteps] = useState<ProbeStepResult[]>([]);
  const [probeLogs, setProbeLogs] = useState<EndpointProbeLog[]>(() => loadProbeLogs());
  const [probeLogsOpen, setProbeLogsOpen] = useState(false);

  const baseUrlInputRef = React.useRef<HTMLInputElement | null>(null);

  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; message: string; steps?: ProbeStepResult[]; errorObj?: ApiRequestError }>
  >({});
  const [cardMenuProfile, setCardMenuProfile] = useState<ApiProfile | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApiProfile | null>(null);

  const [presetAction, setPresetAction] = useState<{
    profileId: string;
    preset: ApiParamPreset;
  } | null>(null);
  const [renamePresetText, setRenamePresetText] = useState('');
  const [renamingPreset, setRenamingPreset] = useState(false);

  const openEditor = (profile: ApiProfile) => {
    setScrolledEdit(false);
    setEditing({
      ...profile,
      autoResolve: profile.autoResolve !== false,
      models: [...(profile.models || [])],
      presets: [...(profile.presets || [])],
    });
    setHeadersJsonInput(JSON.stringify(profile.customHeaders || {}, null, 2));
    setFetchedModels([]);
    setModelSearch('');
    setManualModelInput('');
    setShowKey(false);
    setFetchStatus(null);
    setEditorTestStatus(null);
    setLiveProbeSteps([]);
    setMoreParamsOpen(
      profile.frequencyPenalty !== undefined || profile.presencePenalty !== undefined
    );
  };

  const handleFetchModels = async () => {
    if (!editing) return;
    if (!editing.baseUrl.trim() || !editing.apiKey.trim()) {
      showToast('请先填写 Base URL 与 API Key');
      return;
    }
    setFetchingModels(true);
    setFetchStatus(null);
    const res = await fetchModelsFromProfile(editing, proxyPrefix);
    setFetchingModels(false);
    if (res.models.length > 0) {
      setFetchedModels(res.models);
      setFetchStatus({
        ok: true,
        text: `✓ 已获取 ${res.models.length} 个模型${res.usedUrl ? `（${res.usedUrl}）` : ''}`,
      });
      if (editing.models.length === 0) {
        setEditing((prev) =>
          prev
            ? {
                ...prev,
                models: res.models.slice(0, 6),
                defaultModel: prev.defaultModel || res.models[0],
              }
            : prev
        );
      }
    } else {
      setFetchStatus({
        ok: false,
        text: `✕ ${res.error || '未能拉取模型，请手动添加'}`,
        errorObj: res.errorObj,
      });
    }
  };

  const runEditorEndpointProbe = async (alsoFetchModels = false) => {
    if (!editing) return;
    const norm = normalizeInputUrl(editing.baseUrl);
    if (!norm.valid) {
      setEditorTestStatus({ ok: false, text: `✕ ${norm.error || 'Base URL 格式无效'}` });
      return;
    }
    if (!editing.apiKey.trim()) {
      setEditorTestStatus({ ok: false, text: '✕ 请先填写 API Key 再进行探测' });
      return;
    }

    const normalizedProfile: ApiProfile = {
      ...editing,
      baseUrl: norm.normalized,
    };
    setEditing(normalizedProfile);
    setEditorTesting(true);
    setEditorTestStatus(null);
    setLiveProbeSteps([]);

    const res = await testApiProfile(normalizedProfile, proxyPrefix, {
      onStep: (steps) => setLiveProbeSteps(steps),
    });

    setProbeLogs(loadProbeLogs());
    setEditorTesting(false);

    if (res.resolvedEndpoint) {
      const sig = computeProfileSignature(normalizedProfile);
      const resolvedBy: 'auto' | 'manual' = normalizedProfile.customFullEndpoint ? 'manual' : 'auto';
      const updatedProfile: ApiProfile = {
        ...normalizedProfile,
        resolvedEndpoint: res.resolvedEndpoint,
        resolvedAt: Date.now(),
        resolvedBy,
        resolvedSignature: sig,
        consecutiveEndpointFailures: 0,
      };
      setEditing(updatedProfile);
      if (apiProfiles.some((p) => p.id === updatedProfile.id)) {
        setApiProfiles(
          apiProfiles.map((p) => (p.id === updatedProfile.id ? updatedProfile : p))
        );
      }
    }

    setEditorTestStatus({
      ok: res.ok,
      text: res.resolvedEndpoint
        ? `${res.message}${res.ok ? ` · 端点 ${maskSecretUrlOrKey(res.resolvedEndpoint)}` : ''}`
        : res.message,
      steps: res.steps,
      errorObj: res.errorObj,
    });

    if (res.ok && alsoFetchModels) {
      void handleFetchModels();
    }
  };

  const handleVerifyUrl = async () => {
    if (!editing) return;
    if (!editing.baseUrl.trim()) {
      showToast('请先填写 Base URL');
      return;
    }
    if (editing.apiKey.trim()) {
      await runEditorEndpointProbe(true);
    } else {
      const norm = normalizeInputUrl(editing.baseUrl);
      if (norm.valid) {
        setEditing({ ...editing, baseUrl: norm.normalized });
        setFetchStatus({
          ok: true,
          text: `✓ 地址格式合法（已规范化为 ${norm.normalized}，填写 API Key 后可自动探测端点）`,
        });
      } else {
        setFetchStatus({ ok: false, text: `✕ ${norm.error || 'URL 格式不合法'}` });
      }
    }
  };

  const handleEditorTest = async () => {
    await runEditorEndpointProbe(false);
  };

  const handleAddManualModel = () => {
    if (!editing) return;
    const raw = manualModelInput.trim();
    if (!raw) return;
    const added = raw
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const nextModels = Array.from(new Set([...editing.models, ...added]));
    setEditing({
      ...editing,
      models: nextModels,
      defaultModel: editing.defaultModel || nextModels[0] || '',
    });
    setManualModelInput('');
  };

  const toggleModelInProfile = (m: string) => {
    if (!editing) return;
    const exists = editing.models.includes(m);
    const nextModels = exists ? editing.models.filter((x) => x !== m) : [...editing.models, m];
    setEditing({
      ...editing,
      models: nextModels,
      defaultModel:
        editing.defaultModel && nextModels.includes(editing.defaultModel)
          ? editing.defaultModel
          : nextModels[0] || '',
    });
  };

  const handleSavePresetInsideEditor = () => {
    if (!editing) return;
    const name = presetNameInput.trim();
    if (!name) {
      showToast('请输入预设名称');
      return;
    }
    const params: ApiModelParams = {
      ...(editing.temperature !== undefined ? { temperature: editing.temperature } : {}),
      ...(editing.topP !== undefined ? { topP: editing.topP } : {}),
      ...(editing.maxTokens !== undefined ? { maxTokens: editing.maxTokens } : {}),
      ...(editing.contextLengthChars !== undefined
        ? { contextLengthChars: editing.contextLengthChars }
        : {}),
      ...(editing.historyMessageLimit !== undefined
        ? { historyMessageLimit: editing.historyMessageLimit }
        : {}),
      ...(editing.frequencyPenalty !== undefined
        ? { frequencyPenalty: editing.frequencyPenalty }
        : {}),
      ...(editing.presencePenalty !== undefined
        ? { presencePenalty: editing.presencePenalty }
        : {}),
    };
    const nextPreset: ApiParamPreset = {
      id: uid('preset'),
      name,
      model: editing.defaultModel || editing.models[0] || 'gpt-4o-mini',
      params,
    };
    setEditing({
      ...editing,
      presets: [...(editing.presets || []), nextPreset],
    });
    setPresetNameInput('');
    setPresetModalOpen(false);
    showToast(`已添加预设「${name}」（请点击底部保存）`);
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.name.trim() || !editing.baseUrl.trim()) {
      showToast('请填写配置名称与 Base URL');
      return;
    }

    let parsedHeaders: Record<string, string> = {};
    try {
      const raw = headersJsonInput.trim() || '{}';
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedHeaders = obj;
      } else {
        throw new Error();
      }
    } catch {
      showToast('自定义请求头必须是合法的 JSON 对象');
      return;
    }

    const norm = normalizeInputUrl(editing.baseUrl);
    if (!norm.valid) {
      showToast(norm.error || 'Base URL 格式不正确');
      return;
    }

    const models = Array.from(new Set(editing.models.map((s) => s.trim()).filter(Boolean)));
    const nextSig = computeProfileSignature({
      baseUrl: norm.normalized,
      protocol: editing.protocol,
      customFullEndpoint: editing.customFullEndpoint,
    });
    const keepCached =
      editing.resolvedEndpoint &&
      (editing.resolvedBy === 'manual' || editing.resolvedSignature === nextSig);

    const finalized: ApiProfile = {
      ...editing,
      name: editing.name.trim(),
      baseUrl: norm.normalized,
      apiKey: editing.apiKey.trim(),
      models,
      defaultModel: editing.defaultModel.trim() || models[0] || '',
      customHeaders: parsedHeaders,
      resolvedEndpoint: editing.customFullEndpoint
        ? norm.normalized
        : keepCached
        ? editing.resolvedEndpoint
        : undefined,
      resolvedBy: editing.customFullEndpoint
        ? 'manual'
        : keepCached
        ? editing.resolvedBy
        : undefined,
      resolvedSignature: editing.customFullEndpoint
        ? nextSig
        : keepCached
        ? editing.resolvedSignature
        : undefined,
    };

    let next = apiProfiles.some((p) => p.id === finalized.id)
      ? apiProfiles.map((p) => (p.id === finalized.id ? finalized : p))
      : [...apiProfiles, finalized];

    if (finalized.isDefault) {
      next = next.map((p) => ({ ...p, isDefault: p.id === finalized.id }));
    } else if (!next.some((p) => p.isDefault)) {
      next[0].isDefault = true;
    }

    setApiProfiles(next);
    setEditing(null);
    showToast('API 配置已保存在本地');
  };

  const handleTest = async (profile: ApiProfile) => {
    if (!profile.apiKey.trim()) {
      setTestResults((prev) => ({
        ...prev,
        [profile.id]: { ok: false, message: '✕ 请先填写 API Key' },
      }));
      return;
    }
    setTestingId(profile.id);
    const res = await testApiProfile(profile, proxyPrefix);
    setProbeLogs(loadProbeLogs());
    setTestingId(null);

    if (res.resolvedEndpoint) {
      const sig = computeProfileSignature(profile);
      setApiProfiles(
        apiProfiles.map((p) =>
          p.id === profile.id
            ? {
                ...p,
                resolvedEndpoint: res.resolvedEndpoint,
                resolvedAt: Date.now(),
                resolvedBy: profile.customFullEndpoint ? 'manual' : 'auto',
                resolvedSignature: sig,
                consecutiveEndpointFailures: 0,
              }
            : p
        )
      );
    }

    setTestResults((prev) => ({
      ...prev,
      [profile.id]: {
        ok: res.ok,
        message: res.message,
        steps: res.steps,
        errorObj: res.errorObj,
      },
    }));
  };

  const filteredFetchedModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return fetchedModels;
    return fetchedModels.filter((m) => m.toLowerCase().includes(q));
  }, [fetchedModels, modelSearch]);

  const applyPresetToProfile = (profile: ApiProfile, preset: ApiParamPreset) => {
    const next = apiProfiles.map((p) =>
      p.id === profile.id
        ? {
            ...p,
            defaultModel: preset.model || p.defaultModel,
            temperature: preset.params.temperature,
            topP: preset.params.topP,
            maxTokens: preset.params.maxTokens,
            contextLengthChars: preset.params.contextLengthChars,
            historyMessageLimit: preset.params.historyMessageLimit,
            frequencyPenalty: preset.params.frequencyPenalty,
            presencePenalty: preset.params.presencePenalty,
          }
        : p
    );
    setApiProfiles(next);
    showToast(`已应用预设「${preset.name}」`);
  };

  if (editing) {
    const isExisting = apiProfiles.some((p) => p.id === editing.id);
    const timeoutSeconds = Math.max(5, Math.round((editing.timeoutMs || 120000) / 1000));

    return (
      <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
        <SubPageTopBar
          title={isExisting ? '编辑 API 配置' : '新增 API 配置'}
          onBack={() => setEditing(null)}
          scrolled={scrolledEdit}
        />

        <main
          onScroll={(e) => setScrolledEdit(e.currentTarget.scrollTop > 4)}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
        >
          <form onSubmit={handleSaveProfile} className="max-w-[720px] mx-auto px-[16px] pt-4 space-y-5">
            {/* 1. 配置名称 */}
            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">配置名称</label>
              <input
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="例如：主站中转 / Claude 直连"
                className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[15px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
            </div>

            {/* 2. 服务商预设 */}
            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">服务商预设</label>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {PROVIDER_PRESETS.map((preset) => {
                  const active = editing.providerId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setEditing({
                          ...editing,
                          providerId: preset.id,
                          providerLabel: preset.label,
                          protocol: preset.protocol,
                          baseUrl: preset.id === 'custom' ? editing.baseUrl : preset.url,
                        })
                      }
                      className={`px-3 py-2 rounded-[12px] border text-left shrink-0 transition-colors ${
                        active
                          ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)]'
                          : 'border-[var(--border-deep)] bg-[var(--surface)] text-[var(--text-1)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <div className="text-[13px] font-semibold whitespace-nowrap">{preset.label}</div>
                      <div
                        className={`text-[11px] truncate max-w-[165px] ${
                          active ? 'opacity-75' : 'text-[var(--text-4)]'
                        }`}
                      >
                        {preset.url}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. 协议类型 */}
            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">协议类型</label>
              <div className="grid grid-cols-4 gap-2">
                {(['openai', 'anthropic', 'gemini', 'custom'] as ApiProtocol[]).map((proto) => (
                  <button
                    key={proto}
                    type="button"
                    onClick={() => setEditing({ ...editing, protocol: proto })}
                    className={`h-[40px] rounded-[10px] text-[12px] border transition-colors ${
                      editing.protocol === proto
                        ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-semibold'
                        : 'bg-[var(--surface)] text-[var(--text-2)] border-[var(--border-deep)]'
                    }`}
                  >
                    {PROTOCOL_LABELS[proto]}
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Base URL 与自适应端点预览 */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[13px] text-[var(--text-3)]">Base URL</label>
                <button
                  type="button"
                  disabled={editorTesting}
                  onClick={handleVerifyUrl}
                  className="text-[12px] font-semibold text-[var(--text-1)] hover:opacity-70 disabled:opacity-40"
                >
                  {editorTesting ? '正在解析端点...' : '验证 / 解析'}
                </button>
              </div>
              <input
                ref={baseUrlInputRef}
                value={editing.baseUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditing({
                    ...editing,
                    baseUrl: val,
                    resolvedEndpoint: editing.customFullEndpoint ? val : undefined,
                  });
                }}
                placeholder="https://your-relay.example.com 或 .../v1"
                className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                <label className="inline-flex items-center gap-2 text-[12px] text-[var(--text-2)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!editing.customFullEndpoint && editing.autoResolve !== false}
                    disabled={editing.customFullEndpoint}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        autoResolve: e.target.checked,
                        resolvedEndpoint: e.target.checked ? editing.resolvedEndpoint : undefined,
                      })
                    }
                    className="accent-[var(--ink)]"
                  />
                  <span>自动解析端点路径</span>
                </label>

                <label className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-2)] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={editing.customFullEndpoint}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setEditing({
                        ...editing,
                        customFullEndpoint: checked,
                        resolvedBy: checked ? 'manual' : 'auto',
                        resolvedEndpoint: checked ? editing.baseUrl.trim() : undefined,
                      });
                    }}
                    className="accent-[var(--ink)]"
                  />
                  <span>手动填写完整端点（支持 {'{model}'}）</span>
                </label>
              </div>

              {/* 实时只读「实际请求地址」预览 */}
              {(() => {
                const preview = previewEndpointUrl(editing, proxyPrefix);
                return (
                  <div className="p-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-hover)] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-3)]">实际请求地址</span>
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                        {preview.sourceLabel}
                      </span>
                    </div>
                    {preview.error ? (
                      <div className="text-[12px] text-[var(--text-3)]">{preview.error}</div>
                    ) : (
                      <div className="font-mono text-[11px] text-[var(--text-1)] break-all leading-relaxed">
                        POST {preview.url}
                      </div>
                    )}
                    {preview.httpWarning && (
                      <div className="text-[11px] text-[var(--text-3)]">
                        提示：{preview.httpWarning}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* 5. API Key */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[13px] text-[var(--text-3)]">API Key</label>
                <span className="text-[11px] text-[var(--text-4)]">
                  仅保存在本地浏览器，不上传第三方
                </span>
              </div>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={editing.apiKey}
                  onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                  placeholder="sk-..."
                  className="w-full h-[46px] pl-3.5 pr-11 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label="显示或隐藏密钥"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[var(--text-3)]"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* 6. 模型区 */}
            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-semibold text-[var(--text-1)]">
                  模型列表与默认模型
                </span>
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={handleFetchModels}
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--text-1)] hover:opacity-70 disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                  <span>{fetchingModels ? '拉取中...' : '拉取模型'}</span>
                </button>
              </div>

              {fetchStatus &&
                (fetchStatus.ok || !fetchStatus.errorObj ? (
                  <div
                    className={`text-[12px] ${
                      fetchStatus.ok ? 'text-[var(--text-1)] font-medium' : 'text-[var(--text-3)]'
                    }`}
                  >
                    {fetchStatus.text}
                  </div>
                ) : (
                  <AiErrorCard
                    error={fetchStatus.errorObj}
                    title="拉取模型列表失败"
                    onRetry={() => void handleFetchModels()}
                    compact
                  />
                ))}

              {fetchedModels.length > 0 && (
                <div className="p-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface-hover)] space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-[var(--text-4)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="筛选拉取的模型..."
                        className="w-full h-[32px] pl-8 pr-2.5 rounded-full bg-[var(--surface)] border border-[var(--border-deep)] text-[12px] text-[var(--text-1)]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({
                          ...editing,
                          models: Array.from(new Set([...editing.models, ...filteredFetchedModels])),
                          defaultModel: editing.defaultModel || filteredFetchedModels[0] || '',
                        })
                      }
                      className="text-[11px] text-[var(--text-1)] shrink-0"
                    >
                      全选
                    </button>
                  </div>

                  <div className="max-h-[150px] overflow-y-auto space-y-1">
                    {filteredFetchedModels.map((m) => {
                      const checked = editing.models.includes(m);
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => toggleModelInProfile(m)}
                          className="w-full px-2.5 py-1.5 rounded-[8px] flex items-center justify-between text-left text-[12px] hover:bg-[var(--surface)]"
                        >
                          <span className="truncate text-[var(--text-1)]">{m}</span>
                          <span
                            className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--on-ink)]'
                                : 'border-[var(--border-deep)] bg-[var(--surface)]'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3 stroke-[2.5]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {editing.models.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {editing.models.map((m) => {
                    const isDef = editing.defaultModel === m;
                    return (
                      <span
                        key={m}
                        className={`inline-flex items-center gap-1.5 px-2.5 h-[28px] rounded-full text-[12px] border ${
                          isDef
                            ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)]'
                            : 'bg-[var(--surface-2)] text-[var(--text-2)] border-transparent'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setEditing({ ...editing, defaultModel: m })}
                          title="点击设为默认模型"
                        >
                          {m}
                          {isDef ? ' · 默认' : ''}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleModelInProfile(m)}
                          aria-label={`删除模型 ${m}`}
                          className={isDef ? 'opacity-80 hover:opacity-100' : 'text-[var(--text-3)]'}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  value={manualModelInput}
                  onChange={(e) => setManualModelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddManualModel();
                    }
                  }}
                  placeholder="手动添加模型 ID（逗号分隔）"
                  className="flex-1 h-[38px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                />
                <button
                  type="button"
                  onClick={handleAddManualModel}
                  className="px-3.5 h-[38px] rounded-[10px] border border-[var(--border-deep)] text-[12px] font-medium text-[var(--text-1)]"
                >
                  + 添加
                </button>
              </div>

              <div>
                <label className="block text-[12px] text-[var(--text-3)] mb-1">默认模型 ID</label>
                <input
                  value={editing.defaultModel}
                  onChange={(e) => setEditing({ ...editing, defaultModel: e.target.value })}
                  placeholder="gpt-4o-mini"
                  className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
              </div>
            </Card>

            {/* 7. 可空参数区 */}
            <Card className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[14px] font-semibold text-[var(--text-1)]">
                  模型参数（留空即不限制）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPresetNameInput('');
                    setPresetModalOpen(true);
                  }}
                  className="text-[12px] font-semibold text-[var(--text-1)] hover:opacity-70"
                >
                  保存为参数预设
                </button>
              </div>

              <NullableParamField
                label="温度 (Temperature)"
                value={editing.temperature}
                onChange={(v) => setEditing({ ...editing, temperature: v })}
                min={0}
                max={2}
                step={0.1}
                placeholder="默认"
              />

              <NullableParamField
                label="Top P"
                value={editing.topP}
                onChange={(v) => setEditing({ ...editing, topP: v })}
                min={0}
                max={1}
                step={0.05}
                placeholder="默认"
              />

              <NullableParamField
                label="最大输出 Token"
                value={editing.maxTokens}
                onChange={(v) => setEditing({ ...editing, maxTokens: v })}
                min={1}
                max={65536}
                step={256}
                placeholder="不限制"
                withSlider={false}
              />

              <NullableParamField
                label="上下文注入长度（字）"
                value={editing.contextLengthChars}
                onChange={(v) => setEditing({ ...editing, contextLengthChars: v })}
                min={300}
                max={100000}
                step={500}
                placeholder="按作品设定"
                withSlider={false}
              />

              <NullableParamField
                label="历史消息条数"
                value={editing.historyMessageLimit}
                onChange={(v) => setEditing({ ...editing, historyMessageLimit: v })}
                min={1}
                max={100}
                step={1}
                placeholder="不限制"
                withSlider={false}
              />

              <div className="pt-1 border-t border-[var(--divider)]">
                <button
                  type="button"
                  onClick={() => setMoreParamsOpen((v) => !v)}
                  className="w-full py-1.5 flex items-center justify-between text-[13px] text-[var(--text-2)]"
                >
                  <span>更多参数（频率惩罚 / 存在惩罚）</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--text-3)] transition-transform ${
                      moreParamsOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {moreParamsOpen && (
                  <div className="pt-3 space-y-4">
                    <NullableParamField
                      label="频率惩罚 (Frequency Penalty)"
                      value={editing.frequencyPenalty}
                      onChange={(v) => setEditing({ ...editing, frequencyPenalty: v })}
                      min={-2}
                      max={2}
                      step={0.1}
                      placeholder="默认"
                    />
                    <NullableParamField
                      label="存在惩罚 (Presence Penalty)"
                      value={editing.presencePenalty}
                      onChange={(v) => setEditing({ ...editing, presencePenalty: v })}
                      min={-2}
                      max={2}
                      step={0.1}
                      placeholder="默认"
                    />
                  </div>
                )}
              </div>

              {(editing.presets || []).length > 0 && (
                <div className="pt-2 border-t border-[var(--divider)] space-y-1.5">
                  <div className="text-[12px] text-[var(--text-3)]">当前配置下的参数预设：</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(editing.presets || []).map((pr) => (
                      <span
                        key={pr.id}
                        className="inline-flex items-center gap-1.5 px-2.5 h-[28px] rounded-full bg-[var(--surface-2)] text-[12px] text-[var(--text-1)]"
                      >
                        <span>
                          {pr.name}（{pr.model}）
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              ...editing,
                              presets: (editing.presets || []).filter((x) => x.id !== pr.id),
                            })
                          }
                          className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            {/* 8. 请求设置 */}
            <Card className="space-y-4">
              <div className="text-[14px] font-semibold text-[var(--text-1)]">请求设置</div>

              <div className="flex items-center justify-between">
                <span className="text-[14px] text-[var(--text-1)]">流式输出（SSE 逐字上屏）</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={editing.stream}
                  onClick={() => setEditing({ ...editing, stream: !editing.stream })}
                  className={`w-[46px] h-[26px] rounded-full p-0.5 transition-colors ${
                    editing.stream ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                  }`}
                >
                  <div
                    className={`w-[22px] h-[22px] rounded-full bg-[var(--surface)] transition-transform ${
                      editing.stream ? 'translate-x-[20px]' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[14px] text-[var(--text-1)]">设为默认配置</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={editing.isDefault}
                  onClick={() => setEditing({ ...editing, isDefault: !editing.isDefault })}
                  className={`w-[46px] h-[26px] rounded-full p-0.5 transition-colors ${
                    editing.isDefault ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                  }`}
                >
                  <div
                    className={`w-[22px] h-[22px] rounded-full bg-[var(--surface)] transition-transform ${
                      editing.isDefault ? 'translate-x-[20px]' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[13px] text-[var(--text-3)] mb-1.5">超时时间（秒）</label>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={timeoutSeconds}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        timeoutMs: Math.max(5, Number(e.target.value) || 120) * 1000,
                      })
                    }
                    className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] tabular-nums focus:border-[var(--ink)]"
                  />
                </div>
                <div>
                  <label className="block text-[13px] text-[var(--text-3)] mb-1.5">最大重试次数</label>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    value={editing.maxRetries}
                    onChange={(e) =>
                      setEditing({ ...editing, maxRetries: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] tabular-nums focus:border-[var(--ink)]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[13px] text-[var(--text-3)] mb-1.5">
                  自定义请求头（JSON）
                </label>
                <textarea
                  value={headersJsonInput}
                  onChange={(e) => setHeadersJsonInput(e.target.value)}
                  rows={3}
                  className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] font-mono text-[12px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
              </div>
            </Card>

            {/* 9. 连通性测试与实时端点探测过程 */}
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={editorTesting}
                onClick={handleEditorTest}
                className="w-full h-[44px] rounded-[22px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)] disabled:opacity-40 inline-flex items-center justify-center gap-2"
              >
                {editorTesting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{editorTesting ? '正在解析端点并测试连通性...' : '验证 / 测试连通性'}</span>
              </button>

              {(editorTesting ? liveProbeSteps : editorTestStatus?.steps || []).length > 0 && (
                <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[var(--text-1)]">
                      {editorTesting ? '正在探测候选端点…' : '端点探测明细'}
                    </span>
                    {!editorTesting &&
                      editorTestStatus &&
                      !editorTestStatus.ok &&
                      (editorTestStatus.steps?.length || 0) > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            const txt = (editorTestStatus.steps || [])
                              .map(
                                (s, idx) =>
                                  `${idx + 1}. ${s.displayUrl} | 状态:${s.httpStatus ?? 'ERR'} | ${s.durationMs ?? 0}ms | ${s.reason || ''}`
                              )
                              .join('\n');
                            try {
                              await navigator.clipboard.writeText(txt);
                              showToast('已复制失败清单');
                            } catch {
                              showToast('复制失败');
                            }
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
                        >
                          <Copy className="w-3 h-3" />
                          <span>复制失败清单</span>
                        </button>
                      )}
                  </div>

                  <div className="space-y-1.5">
                    {(editorTesting ? liveProbeSteps : editorTestStatus?.steps || []).map((st, idx) => (
                      <div
                        key={idx}
                        className="px-2.5 py-1.5 rounded-[8px] bg-[var(--surface-hover)] border border-[var(--divider)] text-[11px] space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[var(--text-1)] truncate">
                            {st.status === 'matched'
                              ? '✓ '
                              : st.status === 'failed'
                              ? '✕ '
                              : st.status === 'probing'
                              ? '… '
                              : '· '}
                            {st.displayUrl}
                          </span>
                          {st.durationMs !== undefined && (
                            <span className="text-[var(--text-4)] tabular-nums shrink-0">
                              {st.durationMs}ms
                            </span>
                          )}
                        </div>
                        {st.reason && (
                          <div className="text-[var(--text-3)] pl-3.5">{st.reason}</div>
                        )}
                      </div>
                    ))}
                  </div>

                  {!editorTesting && editorTestStatus && !editorTestStatus.ok && !editing.customFullEndpoint && (
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-3)]">
                        若中转站路径非标准格式，可手动指定完整地址
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing({
                            ...editing,
                            customFullEndpoint: true,
                            resolvedBy: 'manual',
                          });
                          window.setTimeout(() => baseUrlInputRef.current?.focus(), 60);
                        }}
                        className="px-3 h-[28px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[11px] font-medium shrink-0"
                      >
                        手动填写完整端点
                      </button>
                    </div>
                  )}
                </div>
              )}

              {editorTestStatus &&
                (editorTestStatus.ok || !editorTestStatus.errorObj ? (
                  <p
                    className={`text-center text-[13px] ${
                      editorTestStatus.ok
                        ? 'text-[var(--text-1)] font-medium'
                        : 'text-[var(--text-3)]'
                    }`}
                  >
                    {editorTestStatus.text}
                  </p>
                ) : (
                  <AiErrorCard
                    error={editorTestStatus.errorObj}
                    title="连通性测试失败"
                    onRetry={() => void handleEditorTest()}
                    onRefetchModels={() => void handleFetchModels()}
                    compact
                  />
                ))}
            </div>

            {/* 10. 保存与删除 */}
            <div className="space-y-2.5 pt-2">
              <button
                type="submit"
                className="w-full h-[50px] rounded-[25px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold hover:opacity-90"
              >
                保存
              </button>
              {isExisting && (
                <button
                  type="button"
                  onClick={() => setDeleteTarget(editing)}
                  className="w-full h-[44px] rounded-[22px] border border-[var(--border-deep)] text-[14px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                >
                  删除此配置
                </button>
              )}
            </div>
          </form>
        </main>

        <BottomSheet
          open={presetModalOpen}
          onClose={() => setPresetModalOpen(false)}
          title="保存为参数预设"
        >
          <div className="space-y-3">
            <p className="text-[12px] text-[var(--text-3)]">
              将当前默认模型（{editing.defaultModel || '未设'}）及已填参数保存为快捷预设。
            </p>
            <input
              value={presetNameInput}
              onChange={(e) => setPresetNameInput(e.target.value)}
              placeholder="预设名称，如：高速续写 / 细腻润色"
              className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            />
            <button
              type="button"
              onClick={handleSavePresetInsideEditor}
              className="w-full h-[46px] rounded-[23px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
            >
              添加到当前配置
            </button>
          </div>
        </BottomSheet>

        <ConfirmDialog
          open={!!deleteTarget}
          title="删除 API 配置？"
          description={`确定要删除「${deleteTarget?.name || ''}」吗？`}
          confirmLabel="确认删除"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (deleteTarget) {
              const next = apiProfiles.filter((p) => p.id !== deleteTarget.id);
              if (deleteTarget.isDefault && next.length > 0) {
                next[0].isDefault = true;
              }
              setApiProfiles(next);
              setDeleteTarget(null);
              setEditing(null);
              showToast('已删除 API 配置');
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar
        title="API 配置"
        onBack={onBack}
        rightAction="plus"
        onRightClick={() => openEditor(createEmptyProfile(apiProfiles.length > 0))}
        scrolled={scrolledList}
      />

      <main
        onScroll={(e) => setScrolledList(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-[720px] mx-auto px-[16px] pt-4 space-y-[14px]">
          {/* CORS 提示 + 全局代理前缀 */}
          <Card className="space-y-3">
            <p className="text-[12px] text-[var(--text-3)] leading-relaxed">
              浏览器直连受 CORS 限制，官方 OpenAI 域名通常不可用，请使用支持 CORS 的中转站或填写代理前缀
            </p>
            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">全局代理前缀（可选）</label>
              <input
                value={proxyPrefix}
                onChange={(e) => setProxyPrefix(e.target.value)}
                placeholder="例如 https://cors-proxy.example.com/"
                className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
            </div>
          </Card>

          {/* 角色注入方式设置 */}
          <Card className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-semibold text-[var(--text-1)]">角色注入方式</div>
              <div className="text-[11px] text-[var(--text-3)] mt-0.5">
                控制角色设定写入 AI 上下文的格式
              </div>
            </div>
            <div className="inline-flex rounded-full bg-[var(--surface-2)] p-0.5 shrink-0">
              {(
                [
                  { value: 'detailed', label: '分条注入' },
                  { value: 'summary', label: '打包总览' },
                ] as { value: CharacterInjectMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateSettings({ characterInjectMode: opt.value })}
                  className={`px-3 h-[28px] rounded-full text-[12px] transition-colors ${
                    settings.characterInjectMode === opt.value
                      ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                      : 'text-[var(--text-3)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </Card>

          {apiProfiles.length === 0 ? (
            <Card className="py-12 text-center space-y-3">
              <p className="text-[14px] text-[var(--text-3)]">尚未配置任何 API 档案</p>
              <button
                type="button"
                onClick={() => openEditor(createEmptyProfile(false))}
                className="px-6 h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>新增配置</span>
              </button>
            </Card>
          ) : (
            <>
              {apiProfiles.map((profile) => {
                const testInfo = testResults[profile.id];
                const isTesting = testingId === profile.id;
                return (
                  <Card key={profile.id} className={!profile.enabled ? 'opacity-60' : ''}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[16px] font-semibold text-[var(--text-1)] truncate">
                          {profile.name}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[11px] text-[var(--text-3)] shrink-0">
                          {PROTOCOL_LABELS[profile.protocol]}
                        </span>
                        {profile.isDefault && (
                          <span
                            title="默认配置"
                            className="w-[7px] h-[7px] rounded-full bg-[var(--ink)] shrink-0"
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = apiProfiles.map((p) =>
                            p.id === profile.id ? { ...p, enabled: !p.enabled } : p
                          );
                          setApiProfiles(next);
                        }}
                        className="text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)] shrink-0"
                      >
                        {profile.enabled ? '已启用' : '已停用'}
                      </button>
                    </div>

                    <div className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--text-3)]">
                      <span className="truncate font-mono">
                        端点{' '}
                        {maskSecretUrlOrKey(
                          profile.resolvedEndpoint || profile.baseUrl
                        )}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface-2)] text-[11px] text-[var(--text-3)] shrink-0">
                        {profile.customFullEndpoint || profile.resolvedBy === 'manual'
                          ? '手动指定'
                          : profile.resolvedEndpoint
                          ? '自动解析'
                          : '待解析'}
                      </span>
                    </div>

                    <div className="mt-1 text-[12px] text-[var(--text-4)] truncate tabular-nums">
                      {(profile.providerLabel || PROTOCOL_LABELS[profile.protocol])} ·{' '}
                      {profile.defaultModel || '未设模型'} · 温度 {profile.temperature ?? '默认'} ·
                      输出 {profile.maxTokens ?? '不限'}
                    </div>

                    {(profile.presets || []).length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {(profile.presets || []).map((pr) => (
                          <div
                            key={pr.id}
                            className="inline-flex items-center rounded-full border border-[var(--border-deep)] bg-[var(--surface-hover)] text-[11px] text-[var(--text-2)]"
                          >
                            <button
                              type="button"
                              onClick={() => applyPresetToProfile(profile, pr)}
                              className="pl-2.5 pr-1.5 py-1 hover:text-[var(--text-1)]"
                            >
                              {pr.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPresetAction({ profileId: profile.id, preset: pr });
                                setRenamePresetText(pr.name);
                                setRenamingPreset(false);
                              }}
                              aria-label="预设操作"
                              className="pr-2 py-1 text-[var(--text-4)] hover:text-[var(--text-1)]"
                            >
                              ⋯
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="mt-3 pt-3 border-t border-[var(--divider)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          disabled={isTesting}
                          onClick={() => handleTest(profile)}
                          className="text-[13px] font-semibold text-[var(--text-1)] hover:opacity-70 disabled:opacity-40 shrink-0"
                        >
                          {isTesting ? '测试中...' : '测试'}
                        </button>
                        {testInfo && (
                          <span
                            className={`text-[12px] truncate ${
                              testInfo.ok ? 'text-[var(--text-1)] font-medium' : 'text-[var(--text-3)]'
                            }`}
                          >
                            {testInfo.message}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setCardMenuProfile(profile)}
                        aria-label="更多操作"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-4)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)] shrink-0"
                      >
                        <ThreeDotsIcon />
                      </button>
                    </div>

                    {testInfo && !testInfo.ok && testInfo.errorObj && (
                      <div className="mt-3">
                        <AiErrorCard
                          error={testInfo.errorObj}
                          title="测试失败"
                          onRetry={() => void handleTest(profile)}
                          onOpenApiConfig={() => openEditor(profile)}
                          compact
                        />
                      </div>
                    )}
                  </Card>
                );
              })}

              <button
                type="button"
                onClick={() => openEditor(createEmptyProfile(true))}
                className="w-full h-[48px] rounded-[24px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90"
              >
                <Plus className="w-4 h-4" />
                <span>新增配置</span>
              </button>
            </>
          )}

          {probeLogs.length > 0 && (
            <Card className="p-0 overflow-hidden">
              <button
                type="button"
                onClick={() => setProbeLogsOpen((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between text-left"
              >
                <div>
                  <div className="text-[14px] font-semibold text-[var(--text-1)]">
                    最近端点探测记录（{probeLogs.length}）
                  </div>
                  <div className="text-[11px] text-[var(--text-4)]">
                    「探测」仅用于匹配接口后缀，不计入用量统计 Token
                  </div>
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--text-3)] transition-transform ${
                    probeLogsOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {probeLogsOpen && (
                <div className="px-4 pb-3 pt-2 border-t border-[var(--divider)] space-y-2">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        clearProbeLogs();
                        setProbeLogs([]);
                        showToast('已清空探测记录');
                      }}
                      className="text-[11px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                    >
                      清空记录
                    </button>
                  </div>
                  {probeLogs.slice(0, 10).map((pl) => (
                    <div
                      key={pl.id}
                      className="p-2.5 rounded-[10px] bg-[var(--surface-hover)] border border-[var(--border)] text-[11px] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--text-1)] truncate">
                          {pl.success ? '✓ ' : '✕ '}
                          {pl.profileName}
                        </span>
                        <span className="text-[var(--text-4)] tabular-nums shrink-0">
                          {new Date(pl.timestamp).toLocaleTimeString('zh-CN', { hour12: false })} ·{' '}
                          {pl.durationMs}ms
                        </span>
                      </div>
                      <div className="font-mono text-[var(--text-3)] truncate">
                        输入：{pl.inputUrl}
                      </div>
                      {pl.resolvedEndpoint && (
                        <div className="font-mono text-[var(--text-1)] truncate">
                          命中：{maskSecretUrlOrKey(pl.resolvedEndpoint)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      </main>

      <BottomSheet
        open={!!cardMenuProfile}
        onClose={() => setCardMenuProfile(null)}
        title={cardMenuProfile?.name || '配置操作'}
      >
        {cardMenuProfile && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const target = cardMenuProfile;
                setCardMenuProfile(null);
                openEditor(target);
              }}
              className="w-full h-[46px] rounded-[12px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
            >
              编辑配置
            </button>
            {!cardMenuProfile.isDefault && (
              <button
                type="button"
                onClick={() => {
                  const target = cardMenuProfile;
                  setApiProfiles(
                    apiProfiles.map((p) => ({ ...p, isDefault: p.id === target.id }))
                  );
                  setCardMenuProfile(null);
                  showToast(`已将「${target.name}」设为默认`);
                }}
                className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
              >
                设为默认
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const target = cardMenuProfile;
                const cloned: ApiProfile = {
                  ...target,
                  id: uid('api'),
                  name: `${target.name} 副本`,
                  isDefault: false,
                };
                setApiProfiles([...apiProfiles, cloned]);
                setCardMenuProfile(null);
                showToast('已复制配置');
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
            >
              复制配置
            </button>
            <button
              type="button"
              onClick={() => {
                const target = cardMenuProfile;
                setCardMenuProfile(null);
                setDeleteTarget(target);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-3)]"
            >
              删除配置
            </button>
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        open={!!presetAction}
        onClose={() => setPresetAction(null)}
        title={presetAction?.preset.name || '参数预设'}
      >
        {presetAction && (
          <div className="space-y-2.5">
            {renamingPreset ? (
              <div className="flex gap-2">
                <input
                  value={renamePresetText}
                  onChange={(e) => setRenamePresetText(e.target.value)}
                  className="flex-1 h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!renamePresetText.trim()) return;
                    setApiProfiles(
                      apiProfiles.map((p) =>
                        p.id === presetAction.profileId
                          ? {
                              ...p,
                              presets: (p.presets || []).map((pr) =>
                                pr.id === presetAction.preset.id
                                  ? { ...pr, name: renamePresetText.trim() }
                                  : pr
                              ),
                            }
                          : p
                      )
                    );
                    setPresetAction(null);
                    showToast('已重命名预设');
                  }}
                  className="px-4 h-[42px] rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
                >
                  保存
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setRenamingPreset(true)}
                className="w-full h-[44px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
              >
                重命名
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const cloned: ApiParamPreset = {
                  ...presetAction.preset,
                  id: uid('preset'),
                  name: `${presetAction.preset.name} 副本`,
                };
                setApiProfiles(
                  apiProfiles.map((p) =>
                    p.id === presetAction.profileId
                      ? { ...p, presets: [...(p.presets || []), cloned] }
                      : p
                  )
                );
                setPresetAction(null);
                showToast('已复制预设');
              }}
              className="w-full h-[44px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
            >
              复制预设
            </button>
            <button
              type="button"
              onClick={() => {
                setApiProfiles(
                  apiProfiles.map((p) =>
                    p.id === presetAction.profileId
                      ? {
                          ...p,
                          presets: (p.presets || []).filter(
                            (pr) => pr.id !== presetAction.preset.id
                          ),
                        }
                      : p
                  )
                );
                setPresetAction(null);
                showToast('已删除预设');
              }}
              className="w-full h-[44px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-3)]"
            >
              删除预设
            </button>
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!deleteTarget}
        title="删除 API 配置？"
        description={`确定要删除「${deleteTarget?.name || ''}」吗？`}
        confirmLabel="确认删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            const next = apiProfiles.filter((p) => p.id !== deleteTarget.id);
            if (deleteTarget.isDefault && next.length > 0) {
              next[0].isDefault = true;
            }
            setApiProfiles(next);
            setDeleteTarget(null);
            showToast('已删除 API 配置');
          }
        }}
      />
    </div>
  );
};
