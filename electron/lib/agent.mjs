/**
 * Optional agent bridge: talks to an OpenAI-compatible chat endpoint using a key
 * the user supplies. The key lives only in the main process, encrypted with the
 * OS keystore (Electron safeStorage) and never crosses the IPC boundary.
 */
import { app, safeStorage } from 'electron';
import { join } from 'node:path';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { buildAgentMessages, DEFAULT_AGENT, parseSuggestion, sanitiseBaseUrl } from '../../src/shared/agent.js';

const KEY_FILE = 'agent.key';
const REQUEST_TIMEOUT = 60_000;

function keyPath() {
  return join(app.getPath('userData'), KEY_FILE);
}

/** @returns {Promise<string>} the decrypted key, or '' when none is stored. */
export async function readKey() {
  try {
    const buf = await readFile(keyPath());
    if (buf.length === 0) return '';
    if (buf.subarray(0, 5).toString() === 'plain') return buf.subarray(5).toString('utf8');
    if (!safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(buf);
  } catch {
    return '';
  }
}

export async function hasKey() {
  return (await readKey()).length > 0;
}

export async function saveKey(key) {
  const text = String(key ?? '').trim();
  if (!text) return clearKey();
  await mkdir(dirname(keyPath()), { recursive: true });
  const payload = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(text)
    : Buffer.concat([Buffer.from('plain'), Buffer.from(text, 'utf8')]);
  await writeFile(keyPath(), payload, { mode: 0o600 });
  return true;
}

export async function clearKey() {
  await rm(keyPath(), { force: true }).catch(() => {});
  return true;
}

/** Strip anything that could leak the key out of an error message. */
function safeError(status, body, key) {
  const text = String(body ?? '').replaceAll(key, '***').slice(0, 400);
  if (status === 401 || status === 403) return new Error(`鉴权失败（HTTP ${status}），请检查 API Key`);
  if (status === 404) return new Error('接口不存在（HTTP 404），请检查 Base URL 是否带 /v1');
  if (status === 429) return new Error('请求过于频繁或额度不足（HTTP 429）');
  if (status >= 500) return new Error(`服务端错误（HTTP ${status}）`);
  return new Error(`请求失败（HTTP ${status}）：${text}`);
}

/**
 * POST /chat/completions and return the assistant text.
 * `override` lets the settings dialog test unsaved values.
 */
export async function chat({ baseUrl, model, messages, override = {}, temperature = 0.1 }) {
  const url = sanitiseBaseUrl(override.baseUrl ?? baseUrl ?? DEFAULT_AGENT.baseUrl);
  if (!url) throw new Error('Base URL 无效，例如 https://api.openai.com/v1');
  const key = override.apiKey?.trim() ? override.apiKey.trim() : await readKey();
  if (!key) throw new Error('未配置 API Key');
  const payload = {
    model: (override.model ?? model ?? DEFAULT_AGENT.model).trim() || DEFAULT_AGENT.model,
    messages,
    temperature,
    response_format: { type: 'json_object' },
  };

  let res;
  try {
    res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError') throw new Error('请求超时（60 秒），接口无响应');
    throw new Error(`无法连接接口：${err?.message ?? err}`);
  }

  const text = await res.text();
  if (!res.ok) throw safeError(res.status, text, key);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('接口返回的不是 JSON');
  }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('接口没有返回内容');
  return { content, model: data?.model ?? payload.model, usage: data?.usage ?? null };
}

/** Cheap round trip used by the 「测试连接」 button. */
export async function testConnection({ baseUrl, model, apiKey } = {}) {
  const started = Date.now();
  const res = await chat({
    baseUrl,
    model,
    messages: [
      { role: 'system', content: '只输出 JSON。' },
      { role: 'user', content: '{"ok":true}' },
    ],
    override: { baseUrl, model, apiKey },
    temperature: 0,
  });
  return { ok: true, ms: Date.now() - started, model: res.model, sample: res.content.slice(0, 80) };
}

/** Ask the model to organise one projection and validate the answer. */
export async function suggestForProjection(projection, tagsConfig, settings = {}) {
  const res = await chat({
    baseUrl: settings.baseUrl,
    model: settings.model,
    messages: buildAgentMessages(projection, tagsConfig),
  });
  return { ...parseSuggestion(res.content, tagsConfig, projection), model: res.model, usage: res.usage };
}
