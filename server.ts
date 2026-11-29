import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const MAX_CONTEXT_CHARS = 180000;

function getApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return key;
}

function createGeminiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/ai/status', (_req, res) => {
    const apiKey = getApiKey();
    res.json({
      configured: Boolean(apiKey),
      model: DEFAULT_MODEL,
      maxContextChars: MAX_CONTEXT_CHARS,
    });
  });

  app.post('/api/ai/generate-chapter', async (req, res) => {
    const apiKey = getApiKey();
    if (!apiKey) {
      res.status(503).json({
        status: 503,
        error: 'API_NOT_CONFIGURED',
        message: '未配置服务端 GEMINI_API_KEY，请在环境 Secrets 中配置后重试。',
      });
      return;
    }

    const {
      systemInstruction,
      prompt,
    } = req.body as {
      systemInstruction?: string;
      prompt?: string;
    };

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({
        status: 400,
        error: 'INVALID_PROMPT',
        message: '生成指令不能为空。',
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const sendEvent = (payload: Record<string, unknown>) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const ai = createGeminiClient(apiKey);
      const stream = await ai.models.generateContentStream({
        model: DEFAULT_MODEL,
        contents: prompt,
        config: systemInstruction
          ? { systemInstruction }
          : undefined,
      });

      let promptTokens = 0;
      let outputTokens = 0;

      for await (const chunk of stream) {
        if (closed) break;
        const text = chunk.text;
        if (text) {
          sendEvent({ type: 'chunk', text });
        }
        if (chunk.usageMetadata) {
          promptTokens = chunk.usageMetadata.promptTokenCount ?? promptTokens;
          outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
        }
      }

      if (!closed) {
        sendEvent({
          type: 'usage',
          promptTokens,
          outputTokens,
          model: DEFAULT_MODEL,
        });
        sendEvent({ type: 'done' });
        res.end();
      }
    } catch (err: unknown) {
      const errorObj = err as { status?: number; code?: number; message?: string };
      const status = Number(errorObj?.status || errorObj?.code || 500);
      const message =
        errorObj?.message || '模型生成过程中发生未知错误，请稍后重试。';
      if (!closed) {
        sendEvent({
          type: 'error',
          status,
          message,
        });
        res.end();
      }
    }
  });

  const isProduction = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(__dirname, 'dist'));

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
