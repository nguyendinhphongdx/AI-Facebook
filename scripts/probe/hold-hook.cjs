// A hook that logs every event, and holds a permission question open until the file `decision` appears.
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
const log = (line) => fs.appendFileSync(path.join(dir, 'hook.log'), `${line}\n`);
let raw = '';
process.stdin
  .on('data', (d) => (raw += d))
  .on('end', () => {
    const event = JSON.parse(raw).hook_event_name;
    log(`${event} ${process.pid}`);
    if (event !== 'PermissionRequest') return;
    const decision = path.join(dir, 'decision');
    setInterval(() => {
      if (!fs.existsSync(dir)) process.exit(0); // The probe is over.
      if (!fs.existsSync(decision)) return;
      const text = fs.readFileSync(decision, 'utf8');
      fs.unlinkSync(decision);
      process.stdout.write(text, () => process.exit(0));
    }, 50);
  });
