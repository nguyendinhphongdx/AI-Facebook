import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Stands in for the three model APIs, so that the CLIs can be tried without an
 * account. It obeys `RUN: <command>` by calling the shell tool once, `ESCALATE:` by
 * also asking to leave the sandbox, `CALL: <tool>` by calling an MCP tool, and `SAY: <text>` by answering it.
 */
export interface FakeModel {
  url: string;
  requests: { path: string; body: any }[];
  close(): void;
}

interface Turn {
  /** The newest thing the user said. */
  said: string;
  /** What the shell tool returned, when it was already called for this turn. */
  result: string | null;
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c) => (typeof c === 'string' ? c : (c?.text ?? ''))).join('\n')
      : '';

function readTurn(_path: string, body: any): Turn {
  const items: any[] = body.messages ?? body.input ?? [];
  let said = '';
  let result: string | null = null;
  for (const m of items) {
    const blocks = Array.isArray(m.content) ? m.content : [];
    const toolResult =
      m.role === 'tool'
        ? textOf(m.content)
        : /_call_output$/.test(m.type ?? '')
          ? textOf(m.output) || JSON.stringify(m.output)
          : blocks.some((b: any) => b?.type === 'tool_result')
            ? blocks.map((b: any) => textOf(b.content)).join('\n')
            : null;
    if (toolResult !== null) result = toolResult;
    else if (m.role === 'user' && /RUN:|ESCALATE:|CALL:|SAY:/.test(textOf(m.content))) {
      said = textOf(m.content);
      result = null;
    }
  }
  return { said, result };
}

const SHELL = /^(bash|shell|shell_command|exec_command|run_terminal_(cmd|command)|local_shell)$/i;

export function startFakeModel(): Promise<FakeModel> {
  const requests: FakeModel['requests'] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req
      .on('data', (d) => (raw += d))
      .on('end', () => {
        const path = (req.url ?? '').split('?')[0]!;
        let body: any = {};
        try {
          body = JSON.parse(raw || '{}');
        } catch {
          // Some calls are compressed or empty. They only need a polite reply.
        }
        requests.push({ path, body });
        if (req.method !== 'POST') return json(res, { data: [{ id: 'fake', object: 'model' }], models: [] });
        const turn = readTurn(path, body);
        const tools: any[] = body.tools ?? [];
        const tool = tools.map((t) => t.name ?? t.function?.name).find((n) => SHELL.test(n ?? ''));
        const [, verb, asked] = /(RUN|ESCALATE): ([^\n<]+)/.exec(turn.said) ?? [];
        const command = asked?.trim();
        const wanted = /CALL: (\S+)/.exec(turn.said)?.[1];
        const call =
          turn.result !== null
            ? null
            : command && tool
              ? { tool, input: inputFor(tool, command, verb === 'ESCALATE') }
              : wanted
                ? findTool(tools, wanted)
                : null;
        const say = /SAY: ([^\n<]+)/.exec(turn.said)?.[1]?.trim();
        const text =
          turn.result !== null ? `RESULT(${turn.result.replace(/\s+/g, ' ').slice(0, 300)})` : `ANSWER(${say ?? 'nothing'})`;
        if (path.endsWith('/messages')) return anthropic(res, body, text, call);
        if (path.endsWith('/responses')) return responses(res, text, call);
        if (path.endsWith('/chat/completions')) return chat(res, body, text, call);
        json(res, { input_tokens: 10 });
      });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        requests,
        close: () => {
          server.closeAllConnections();
          server.close();
        },
      }),
    ),
  );
}

type Call = { tool: string; input: object; namespace?: string } | null;

/** An MCP tool is listed by its own name, inside a namespace, or behind a general "use a tool" tool. */
function findTool(tools: any[], wanted: string): Call {
  for (const t of tools) {
    const name = t.name ?? t.function?.name ?? '';
    const inner = (t.tools ?? []).find((x: any) => x.name?.includes(wanted));
    if (inner) return { tool: inner.name, input: {}, namespace: name };
    if (name.includes(wanted)) return { tool: name, input: {} };
  }
  const general = tools.map((t) => t.name ?? t.function?.name).find((n) => n === 'use_tool');
  return general ? { tool: general, input: { tool_name: `probe__${wanted}`, tool_input: {} } } : null;
}

const inputFor = (tool: string, command: string, escalate: boolean): object =>
  tool === 'exec_command'
    ? { cmd: command, ...(escalate ? { sandbox_permissions: 'require_escalated', justification: 'Probe command' } : {}) }
    : tool === 'shell'
      ? { command: ['bash', '-lc', command] }
      : { command, description: 'Probe command' };

function json(res: ServerResponse, data: unknown): void {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function stream(res: ServerResponse, events: { event?: string; data: unknown }[]): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const e of events)
    res.write(`${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`);
  res.end();
}

let ids = 0;
const id = (prefix: string) => `${prefix}_${Date.now()}_${ids++}`;

function anthropic(res: ServerResponse, body: any, text: string, call: Call): void {
  const block = call ? { type: 'tool_use', id: id('toolu'), name: call.tool, input: call.input } : { type: 'text', text };
  const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const message = { id: id('msg'), type: 'message', role: 'assistant', model: body.model ?? 'fake', stop_sequence: null, usage };
  const stop_reason = call ? 'tool_use' : 'end_turn';
  if (!body.stream) return json(res, { ...message, content: [block], stop_reason });
  const ev = (type: string, data: object) => ({ event: type, data: { type, ...data } });
  stream(res, [
    ev('message_start', { message: { ...message, content: [], stop_reason: null } }),
    ev('content_block_start', { index: 0, content_block: call ? { ...block, input: {} } : { type: 'text', text: '' } }),
    ev('content_block_delta', {
      index: 0,
      delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text },
    }),
    ev('content_block_stop', { index: 0 }),
    ev('message_delta', { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } }),
    ev('message_stop', {}),
  ]);
}

function responses(res: ServerResponse, text: string, call: Call): void {
  const item = call
    ? {
        type: 'function_call',
        id: id('fc'),
        call_id: id('call'),
        name: call.tool,
        ...(call.namespace ? { namespace: call.namespace } : {}),
        arguments: JSON.stringify(call.input),
        status: 'completed',
      }
    : {
        type: 'message',
        id: id('msg'),
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text, annotations: [] }],
      };
  const response = {
    id: id('resp'),
    object: 'response',
    status: 'completed',
    output: [item],
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      total_tokens: 15,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens_details: { reasoning_tokens: 0 },
    },
  };
  const ev = (type: string, data: object) => ({ event: type, data: { type, ...data } });
  stream(res, [
    ev('response.created', { response: { ...response, status: 'in_progress', output: [] } }),
    ev('response.output_item.added', { output_index: 0, item }),
    ev('response.output_item.done', { output_index: 0, item }),
    ev('response.completed', { response }),
  ]);
}

function chat(res: ServerResponse, body: any, text: string, call: Call): void {
  const message = call
    ? {
        role: 'assistant',
        content: null,
        tool_calls: [
          { index: 0, id: id('call'), type: 'function', function: { name: call.tool, arguments: JSON.stringify(call.input) } },
        ],
      }
    : { role: 'assistant', content: text };
  const finish_reason = call ? 'tool_calls' : 'stop';
  const base = { id: id('chat'), created: Math.floor(Date.now() / 1000), model: body.model ?? 'fake' };
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
  if (!body.stream)
    return json(res, { ...base, object: 'chat.completion', choices: [{ index: 0, message, finish_reason }], usage });
  const chunk = (delta: object, reason: string | null) => ({
    data: { ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: reason }] },
  });
  stream(res, [
    chunk(message, null),
    chunk({}, finish_reason),
    { data: { ...base, object: 'chat.completion.chunk', choices: [], usage } },
    { data: '[DONE]' },
  ]);
}
