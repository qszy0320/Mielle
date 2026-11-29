type WorkerProtocol = 'openai' | 'anthropic' | 'gemini' | 'custom' | 'server-gemini';

interface WorkerInitMessage {
  type: 'init';
  protocol: WorkerProtocol;
}

interface WorkerChunkMessage {
  type: 'chunk';
  bytes: Uint8Array;
}

interface WorkerFlushMessage {
  type: 'flush';
}

type WorkerInboundMessage = WorkerInitMessage | WorkerChunkMessage | WorkerFlushMessage;

interface ExtractedDelta {
  delta: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
  };
  done?: boolean;
  error?: {
    status?: number;
    message: string;
  };
}

let currentProtocol: WorkerProtocol = 'openai';
let sseBuffer = '';
const decoder = new TextDecoder('utf-8');

function extractFromJson(
  protocol: WorkerProtocol,
  json: Record<string, unknown>
): ExtractedDelta {
  if (protocol === 'server-gemini') {
    const type = json.type;
    if (type === 'chunk') {
      return { delta: typeof json.text === 'string' ? json.text : '' };
    }
    if (type === 'usage') {
      return {
        delta: '',
        usage: {
          promptTokens: Number(json.promptTokens || 0),
          completionTokens: Number(json.outputTokens || 0),
        },
      };
    }
    if (type === 'error') {
      return {
        delta: '',
        error: {
          status: Number(json.status || 500),
          message: String(json.message || '服务端流式响应错误'),
        },
      };
    }
    if (type === 'done') {
      return { delta: '', done: true };
    }
    return { delta: '' };
  }

  let delta = '';
  let usage: { promptTokens: number; completionTokens: number } | undefined;

  if (protocol === 'anthropic') {
    const type = json.type;
    if (type === 'content_block_delta') {
      const d = json.delta as Record<string, unknown> | undefined;
      if (d?.type === 'text_delta' && typeof d.text === 'string') {
        delta = d.text;
      }
    } else if (type === 'message_start') {
      const msg = json.message as Record<string, unknown> | undefined;
      const u = msg?.usage as Record<string, unknown> | undefined;
      if (u && typeof u.input_tokens === 'number') {
        usage = {
          promptTokens: Number(u.input_tokens || 0),
          completionTokens: Number(u.output_tokens || 0),
        };
      }
    } else if (type === 'message_delta') {
      const u = json.usage as Record<string, unknown> | undefined;
      if (u) {
        usage = {
          promptTokens: Number(u.input_tokens || 0),
          completionTokens: Number(u.output_tokens || 0),
        };
      }
    }
    return { delta, usage };
  }

  if (protocol === 'gemini') {
    const candidates = json.candidates as Array<Record<string, unknown>> | undefined;
    const first = candidates?.[0];
    const content = first?.content as Record<string, unknown> | undefined;
    const parts = content?.parts as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(parts)) {
      delta = parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
    }
    const meta = json.usageMetadata as Record<string, unknown> | undefined;
    if (meta) {
      usage = {
        promptTokens: Number(meta.promptTokenCount || 0),
        completionTokens: Number(meta.candidatesTokenCount || 0),
      };
    }
    return { delta, usage };
  }

  // openai / custom
  const choices = json.choices as Array<Record<string, unknown>> | undefined;
  const c0 = choices?.[0];
  const dObj = c0?.delta as Record<string, unknown> | undefined;
  const mObj = c0?.message as Record<string, unknown> | undefined;
  if (typeof dObj?.content === 'string') {
    delta = dObj.content;
  } else if (typeof mObj?.content === 'string') {
    delta = mObj.content;
  } else if (typeof c0?.text === 'string') {
    delta = c0.text;
  } else if (typeof json.output_text === 'string') {
    delta = json.output_text;
  }

  const u = json.usage as Record<string, unknown> | undefined;
  if (u) {
    usage = {
      promptTokens: Number(u.prompt_tokens || u.input_tokens || 0),
      completionTokens: Number(u.completion_tokens || u.output_tokens || 0),
    };
  }
  return { delta, usage };
}

function processLines(flushAll: boolean) {
  const normalized = sseBuffer.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (!flushAll) {
    sseBuffer = lines.pop() ?? '';
  } else {
    sseBuffer = '';
  }

  let deltaBatch = '';
  let lastUsage: { promptTokens: number; completionTokens: number } | undefined;
  let sawDone = false;
  let streamError: { status?: number; message: string } | undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(':')) continue;
    let payloadStr = '';
    if (line.startsWith('data:')) {
      payloadStr = line.slice(5).trim();
    } else if (line.startsWith('{')) {
      payloadStr = line;
    } else {
      continue;
    }

    if (!payloadStr) continue;
    if (payloadStr === '[DONE]') {
      sawDone = true;
      continue;
    }

    try {
      const json = JSON.parse(payloadStr) as Record<string, unknown>;
      const res = extractFromJson(currentProtocol, json);
      if (res.delta) deltaBatch += res.delta;
      if (res.usage) lastUsage = res.usage;
      if (res.done) sawDone = true;
      if (res.error) streamError = res.error;
    } catch {
      // 忽略残缺 JSON 分片
    }
  }

  if (deltaBatch || lastUsage || sawDone || streamError) {
    self.postMessage({
      type: 'parsed',
      delta: deltaBatch,
      usage: lastUsage,
      done: sawDone,
      error: streamError,
    });
  }
}

self.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'init') {
    currentProtocol = msg.protocol;
    sseBuffer = '';
    return;
  }
  if (msg.type === 'chunk') {
    sseBuffer += decoder.decode(msg.bytes, { stream: true });
    processLines(false);
    return;
  }
  if (msg.type === 'flush') {
    sseBuffer += decoder.decode();
    processLines(true);
    self.postMessage({ type: 'flushed' });
  }
};
