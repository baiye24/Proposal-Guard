// https://allenai.org/asta/resources/mcp — snippet_search can match a title, abstract or body.
const endpoint = 'https://asta-tools.allen.ai/mcp/v1';
const protocolVersion = '2025-06-18';

export interface SnippetBatch {
  query: string;
  snippets: string[];
  metadata: { paper_id?: string; corpus_id?: string; title?: string; kind?: string; section?: string }[];
  error?: string;
}

type Fields = Record<string, unknown>;
function object(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Never persist transport errors, server diagnostics or headers, which can include credentials.
class AstaError extends Error {}
function diagnostic(error: unknown) {
  if (error instanceof AstaError) return error.message;
  if (error instanceof Error && error.name === 'TimeoutError') return 'Asta 请求超时';
  return error instanceof SyntaxError ? 'Asta 返回无效 JSON' : 'Asta 请求失败';
}

// The server may send notifications before the reply and keep the stream open afterwards.
async function readReply(response: Response, id: number): Promise<unknown> {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) return response.json();
  const reader = response.body?.getReader();
  if (!reader) throw new AstaError('Asta 缺少事件流');
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const events = pending.split(/\r?\n\r?\n/);
      pending = done ? '' : events.pop()!;
      for (const event of events) {
        const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const message: unknown = JSON.parse(data);
        if (object(message) && message.id === id) return message;
      }
      if (done) throw new AstaError('Asta 事件流缺少对应回复');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function collect(result: Fields, batch: SnippetBatch, limit: number) {
  if (result.isError) throw new AstaError('Asta snippet_search 调用失败');
  function add(value: unknown): void {
    if (batch.snippets.length >= limit) return;
    if (Array.isArray(value)) {
      for (const row of value) add(row);
      return;
    }
    if (!object(value)) throw new AstaError('Asta 片段格式无效');
    if ('data' in value || 'result' in value) return add(value.data ?? value.result);
    const snippet = object(value.snippet) ? value.snippet : value;
    const text = typeof value.snippet === 'string' ? value.snippet : snippet.text;
    if (typeof text !== 'string' || !text.trim()) throw new AstaError('Asta 响应缺少片段文本');
    const paper = object(value.paper) ? value.paper : value;
    batch.snippets.push(text.trim());
    batch.metadata.push({
      ...(typeof paper.paperId === 'string' && { paper_id: paper.paperId }),
      ...((typeof paper.corpusId === 'string' || typeof paper.corpusId === 'number') && { corpus_id: String(paper.corpusId) }),
      ...(typeof paper.title === 'string' && { title: paper.title }),
      ...(typeof snippet.snippetKind === 'string' && { kind: snippet.snippetKind }),
      ...(typeof snippet.section === 'string' && { section: snippet.section }),
    });
  }
  if (result.structuredContent != null) return add(result.structuredContent);
  if (!Array.isArray(result.content)) throw new AstaError('Asta 响应缺少结果列表');
  for (const block of result.content) {
    if (batch.snippets.length >= limit) break;
    if (block?.type !== 'text' || typeof block.text !== 'string') throw new AstaError('Asta 片段格式无效');
    add(JSON.parse(block.text));
  }
}

// Only caller-supplied public keywords go to Asta. These leads never create read or evidence events.
export async function searchSnippets(queries: string[], limit: number, request: typeof fetch = fetch): Promise<SnippetBatch[]> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Asta 每式片段上限需要正整数');
  const batches: SnippetBatch[] = queries.map(q => q.trim()).filter(Boolean).map(query => ({ query, snippets: [], metadata: [] }));
  if (!batches.length) return [];
  const headers = new Headers({ accept: 'application/json, text/event-stream', 'content-type': 'application/json' });
  let nextId = 1;
  async function send(method: string, params: Fields, id?: number): Promise<Fields> {
    const response = await request(endpoint, { method: 'POST', headers: new Headers(headers), redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: AbortSignal.timeout(20_000) });
    if (!response.ok || id === undefined) {
      await response.body?.cancel();
      if (!response.ok) throw new AstaError('HTTP ' + response.status);
      return {};
    }
    const session = response.headers.get('mcp-session-id');
    if (method === 'initialize' && session) headers.set('mcp-session-id', session);
    const reply = await readReply(response, id);
    if (!object(reply) || reply.id !== id || reply.error || !object(reply.result)) throw new AstaError('Asta MCP 回复异常');
    return reply.result;
  }
  async function initialize() {
    headers.delete('mcp-session-id');
    headers.delete('mcp-protocol-version');
    const result = await send('initialize', {
      protocolVersion, capabilities: {}, clientInfo: { name: 'proposal-guard', version: '0.8.0' },
    }, nextId++);
    if (typeof result.protocolVersion !== 'string') throw new AstaError('Asta 初始化缺少协议版本');
    headers.set('mcp-protocol-version', result.protocolVersion);
    await send('notifications/initialized', {});
  }
  try {
    const key = process.env.ASTA_API_KEY?.trim();
    if (key) headers.set('x-api-key', key);
    await initialize();
    for (const batch of batches) {
      const call = () => send('tools/call', { name: 'snippet_search', arguments: { query: batch.query, limit } }, nextId++);
      try {
        const result = await call().catch(async error => {
          if (!(error instanceof AstaError && error.message === 'HTTP 404' && headers.has('mcp-session-id'))) throw error;
          await initialize();
          return call();
        });
        collect(result, batch, limit);
      } catch (error) { batch.error = diagnostic(error); }
    }
  } catch (error) {
    for (const batch of batches) batch.error = diagnostic(error);
  } finally {
    if (headers.has('mcp-session-id')) {
      try {
        const response = await request(endpoint, { method: 'DELETE', headers, redirect: 'error', signal: AbortSignal.timeout(3_000) });
        await response.body?.cancel();
      } catch { /* Session cleanup is optional and cannot invalidate completed searches. */ }
    }
  }
  return batches;
}
