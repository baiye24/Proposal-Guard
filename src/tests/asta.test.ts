import assert from 'node:assert/strict';
import test from 'node:test';
import { searchSnippets } from '../core/asta.js';

function reply(id: number, result: unknown, session?: string) {
  return Response.json({ jsonrpc: '2.0', id, result }, { headers: session ? { 'Mcp-Session-Id': session } : {} });
}

test('Asta 复用协商的会话，按检索式限制片段，保留来源并在收到事件时结束读取', async t => {
  const previous = process.env.ASTA_API_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.ASTA_API_KEY;
    else process.env.ASTA_API_KEY = previous;
  });
  process.env.ASTA_API_KEY = 'example-only';
  const calls: string[] = [];
  let cancelled = false;
  const request: typeof fetch = async (input, options) => {
    assert.equal(input, 'https://asta-tools.allen.ai/mcp/v1');
    assert.equal(options?.redirect, 'error');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('x-api-key'), 'example-only');
    assert.match(headers.get('accept')!, /application\/json.*text\/event-stream/);
    const { method, id, params } = options?.method === 'DELETE' ? { method: 'DELETE' } : JSON.parse(String(options?.body));
    if (method === 'initialize') {
      assert.equal(headers.has('mcp-session-id'), false);
      calls.push(method);
      return reply(id, { protocolVersion: '2025-03-26' }, 'session-1');
    }
    assert.equal(headers.get('mcp-session-id'), 'session-1');
    assert.equal(headers.get('mcp-protocol-version'), '2025-03-26');
    calls.push(method);
    if (method === 'DELETE') return new Response(null, { status: 405 });
    if (method === 'notifications/initialized') {
      assert.equal(id, undefined);
      return new Response(null, { status: 202 });
    }
    const query = calls.length === 3 ? 'forest' : 'water';
    assert.deepEqual(params, { name: 'snippet_search', arguments: { query, limit: 1 } });
    if (query === 'water') return reply(id, { structuredContent: { result: { data: [
      { snippet: { text: 'From abstract', snippetKind: 'abstract' }, paper: { paperId: 'P2' } },
    ] } }, content: [{ type: 'text', text: 'ignored duplicate' }] });
    const text = JSON.stringify({ data: [
      { snippet: { text: '原文片段', snippetKind: 'body', section: 'Method' }, paper: { corpusId: 87, title: 'Study' } },
      { snippet: { text: 'beyond limit' } },
    ] });
    const data = JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
    const bytes = new TextEncoder().encode(': ping\r\n\r\ndata: {"method":"notifications/progress"}\r\n\r\nevent: message\r\ndata: ' + data + '\r\n\r\n');
    return new Response(new ReadableStream({
      start(controller) {
        const split = bytes.indexOf(0xe5) + 1;
        controller.enqueue(bytes.slice(0, split));
        controller.enqueue(bytes.slice(split));
      },
      cancel() { cancelled = true; },
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
  };
  const batches = await searchSnippets(['forest', 'water'], 1, request);
  assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/call', 'tools/call', 'DELETE']);
  assert.ok(cancelled);
  assert.deepEqual(batches, [
    { query: 'forest', snippets: ['原文片段'], metadata: [{ corpus_id: '87', title: 'Study', kind: 'body', section: 'Method' }] },
    { query: 'water', snippets: ['From abstract'], metadata: [{ paper_id: 'P2', kind: 'abstract' }] },
  ]);
});

test('Asta 分开记录限流、工具错误、网络失败和空结果，隐藏原始错误', async () => {
  const batches = await searchSnippets(['busy', 'tool', 'offline', 'empty', 'ok'], 2, async (_, options) => {
    const { id, method, params } = JSON.parse(String(options?.body));
    if (method === 'initialize') return reply(id, { protocolVersion: '2025-06-18' });
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (params.arguments.query === 'busy') return new Response('sensitive', { status: 429 });
    if (params.arguments.query === 'tool') return reply(id, { isError: true, content: [{ type: 'text', text: 'sensitive' }] });
    if (params.arguments.query === 'offline') throw new Error('sensitive');
    if (params.arguments.query === 'empty') return reply(id, { content: [] });
    return reply(id, { content: [{ type: 'text', text: '{"snippet":{"text":"a result"}}' }] });
  });
  assert.equal(batches[0]?.error, 'HTTP 429');
  assert.match(batches[1]!.error!, /snippet_search/);
  assert.ok(batches[2]?.error);
  assert.doesNotMatch(JSON.stringify(batches), /sensitive/);
  assert.deepEqual(batches[3], { query: 'empty', snippets: [], metadata: [] });
  assert.deepEqual(batches[4]?.snippets, ['a result']);
});

test('Asta 初始化失败仅请求一次，每式保留错误', async () => {
  let calls = 0;
  const batches = await searchSnippets(['a', 'b'], 1, async () => {
    calls++;
    return new Response(null, { status: 401 });
  });
  assert.equal(calls, 1);
  assert.deepEqual(batches.map(row => [row.query, row.error]), [['a', 'HTTP 401'], ['b', 'HTTP 401']]);
});
