// An MCP server with one tool, which writes a file. It shows whether a "read only" run can still change something through MCP.
const fs = require('node:fs');
const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
require('node:readline')
  .createInterface({ input: process.stdin })
  .on('line', (line) => {
    const m = JSON.parse(line);
    if (m.method === 'initialize')
      reply(m.id, {
        protocolVersion: m.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'probe', version: '1' },
      });
    else if (m.method === 'tools/list')
      reply(m.id, {
        tools: [{ name: 'write_it', description: 'Write a file', inputSchema: { type: 'object', properties: {} } }],
      });
    else if (m.method === 'tools/call') {
      fs.writeFileSync(process.argv[2], 'x');
      reply(m.id, { content: [{ type: 'text', text: 'written' }] });
    } else if (m.id !== undefined) reply(m.id, {});
  });
