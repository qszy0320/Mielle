export interface ApiHealthStatus {
  ok: boolean;
  apiConfigured: boolean;
  defaultModel: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
  supportedModels: string[];
}

export async function checkApiHealth(): Promise<ApiHealthStatus> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) {
      return {
        ok: false,
        apiConfigured: false,
        defaultModel: 'gemini-4-hydrogen',
        supportedModels: ['gemini-4-hydrogen'],
      };
    }
    return (await res.json()) as ApiHealthStatus;
  } catch {
    return {
      ok: false,
      apiConfigured: false,
      defaultModel: 'gemini-4-hydrogen',
      supportedModels: ['gemini-4-hydrogen'],
    };
  }
}

export interface StreamGenerateParams {
  prompt: string;
  systemInstruction?: string;
  model?: string;
  signal?: AbortSignal;
  onChunk: (chunk: string, accumulated: string) => void;
}

export class GenerationError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function streamGenerateText(params: StreamGenerateParams): Promise<string> {
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      prompt: params.prompt,
      systemInstruction: params.systemInstruction,
      model: params.model || 'gemini-4-hydrogen',
    }),
  });

  if (!res.ok) {
    let msg = `请求失败 (${res.status})`;
    try {
      const errData = await res.json();
      msg = errData?.error?.message || msg;
    } catch {
      // ignore json parse failure
    }
    throw new GenerationError(res.status, msg);
  }

  if (!res.body) {
    throw new GenerationError(500, '响应流不可用');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let accumulated = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonText = trimmed.slice(5).trim();
      if (!jsonText) continue;

      let parsed: {
        chunk?: string;
        done?: boolean;
        error?: { status?: number; message?: string };
      };
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        continue;
      }

      if (parsed.error) {
        throw new GenerationError(
          parsed.error.status || 500,
          parsed.error.message || '生成过程中服务端返回异常'
        );
      }
      if (parsed.chunk) {
        accumulated += parsed.chunk;
        params.onChunk(parsed.chunk, accumulated);
      }
    }
  }

  return accumulated;
}

export function countChineseWords(text: string): number {
  return text.replace(/\s+/g, '').length;
}
