// Claude Code hook used by the probe. Logs every event; after SessionStart and
// Stop it waits for a message file and exits with 2, which wakes the session.
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
let raw = '';
process.stdin.on('data', (d) => (raw += d)).on('end', () => {
  const h = JSON.parse(raw);
  const event = h.hook_event_name;
  fs.appendFileSync(path.join(dir, 'claude.jsonl'), JSON.stringify({ t: Date.now(), event, session: h.session_id, answer: h.last_assistant_message, keys: Object.keys(h) }) + '\n');
  const lock = path.join(dir, 'waiter');
  fs.writeFileSync(lock, String(process.pid)); // Any new event retires the previous waiter.
  if (event !== 'SessionStart' && event !== 'Stop') return;
  const inbox = path.join(dir, 'inbox');
  setInterval(() => {
    if (!fs.existsSync(dir) || fs.readFileSync(lock, 'utf8') !== String(process.pid)) process.exit(0);
    if (!fs.existsSync(inbox)) return;
    const text = fs.readFileSync(inbox, 'utf8');
    fs.unlinkSync(inbox);
    process.stderr.write(text);
    process.exitCode = 2;
    process.stderr.end(() => process.exit(2));
  }, 100);
});
