import { execFile, spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';

// Keep the save server and Next's development build in one local session.
// Next's file watcher picks up edits written to app/canvas/intro.ts.
const host = '127.0.0.1';
const port = '3148';
const url = `http://${host}:${port}/`;
const editor = spawn('animejs-editor', ['serve'], { stdio: 'inherit' });
const app = spawn('next', ['dev', '--hostname', host, '--port', port], {
  stdio: 'inherit',
  env: { ...process.env, NEXT_PUBLIC_INTRO_EDITOR: '1', NEXT_DIST_DIR: '.next-editor' },
});

let closing = false;
function stop(code) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  editor.kill();
  app.kill();
}
for (const child of [editor, app]) {
  child.once('error', (error) => { console.error(error); stop(1); });
  child.once('exit', (code) => stop(code ?? 0));
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

while (!closing) {
  const response = await fetch(url).catch(() => null);
  if (response) {
    await response.body?.cancel();
    if (closing) break;
    console.log(`Open the Anime.js timeline at ${url}`);
    if (process.env.BROWSER !== 'none') {
      const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
      execFile(opener, [url], (error) => {
        if (error) console.error(`Could not open a browser. Visit ${url}`);
      });
    }
    break;
  }
  await setTimeout(250);
}
