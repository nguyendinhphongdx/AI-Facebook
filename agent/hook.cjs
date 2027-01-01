// Claude Code hook. Tells Parley what this window is doing. After SessionStart and
// Stop it stays behind, and exits with 2 when a message arrives, which wakes Claude.
// Whatever goes wrong, it ends quietly: it must never get in the way of the window.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

// Only windows a person can see. `claude -p` and SDK runs must not wait or be woken.
if (/^sdk/.test(process.env.CLAUDE_CODE_ENTRYPOINT || '')) process.exit(0);

let raw = '';
process.stdin
  .on('data', (d) => (raw += d))
  .on('end', () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      process.exit(0);
    }
    const waits = body.hook_event_name === 'SessionStart' || body.hook_event_name === 'Stop';
    body.entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT || '';
    const { session_id, cwd, permission_mode, entrypoint } = body;
    const again = { session_id, cwd, permission_mode, entrypoint, hook_event_name: 'Waiting' };

    // Until Parley has heard it, the answer in the first report is all there is of it.
    let report = body;
    const post = (data) => {
      let local;
      try {
        local = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'local.json'), 'utf8'));
      } catch {
        return retry(); // Parley is not running.
      }
      const req = http.request(
        {
          host: '127.0.0.1',
          port: local.port,
          path: '/hook/claude',
          method: 'POST',
          headers: { Authorization: `Bearer ${local.token}`, 'Content-Type': 'application/json' },
        },
        (res) => {
          let out = '';
          res
            .on('data', (d) => (out += d))
            .on('error', retry)
            .on('end', () => {
              let r = {};
              try {
                r = JSON.parse(out);
              } catch {}
              if (res.statusCode === 200) report = again;
              if (r.wake) {
                process.exitCode = 2;
                return process.stderr.write(r.wake, () => process.exit(2));
              }
              // Lets the person see what woke Claude, not just its answer.
              if (r.show) return process.stdout.write(JSON.stringify({ systemMessage: r.show }), () => process.exit(0));
              if (r.retire || !waits) process.exit(0);
              if (r.again) return post(report);
              retry();
            });
        },
      );
      req.on('error', retry);
      if (!waits) req.setTimeout(3000, () => process.exit(0));
      req.end(JSON.stringify(data));
    };
    let retrying = false;
    const retry = () => {
      if (!waits) process.exit(0);
      if (retrying) return;
      retrying = true;
      // Parley may start later than the window, or restart.
      setTimeout(() => {
        retrying = false;
        post(report);
      }, 4000);
    };
    post(body);
  });
