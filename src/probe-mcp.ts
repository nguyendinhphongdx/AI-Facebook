import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

/** One tool that records how the calling session can be told apart. */
export async function serveProbeMcp(dir: string, tool: string): Promise<void> {
  const server = new McpServer({ name: 'probe', version: '0' });
  server.registerTool('whoami', { description: 'Parley compatibility test. Call once when asked.', inputSchema: {} }, async (_args, extra) => {
    const ids = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => /(SESSION|THREAD|CONVERSATION).*ID$/i.test(k)),
    );
    appendFileSync(join(dir, `${tool}-mcp.jsonl`), JSON.stringify({ t: Date.now(), env: ids, meta: extra._meta ?? {}, ppid: process.ppid }) + '\n');
    return { content: [{ type: 'text', text: 'ok' }] };
  });
  await server.connect(new StdioServerTransport());
}
