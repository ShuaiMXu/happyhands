import { spawn, execFile } from 'node:child_process';

export function runLocal(command, args, { cwd, input = '', signal, timeoutMs = 600000, onOutput = () => {}, stdoutOnly = false } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(command, args, { cwd, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    let tail = '', stdout = '', timedOut = false;
    const kill = () => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        // Restricted Windows environments may refuse to launch taskkill. Stop
        // the process we own immediately, then use taskkill to clean descendants.
        try { child.kill('SIGKILL'); } catch {}
        execFile('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {});
      }
      else { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    const clean = () => { clearTimeout(timer); signal?.removeEventListener('abort', kill); };
    const output = (data, stream) => {
      tail = (tail + data).slice(-16000);
      onOutput(String(data), stream);
    };
    child.stdout.on('data', data => {
      stdout = (stdout + data).slice(-16000);
      output(data, 'stdout');
    });
    child.stderr.on('data', data => output(data, 'stderr'));
    child.stdin.on('error', () => {});
    child.on('error', error => { clean(); reject(error); });
    child.on('close', code => { clean(); if (signal?.aborted) reject(new Error('Cancelled')); else if (timedOut) reject(new Error('Execution timed out')); else if (code !== 0) reject(new Error(`Process exited ${code}: ${tail.slice(-2000)}`)); else resolve(stdoutOnly ? stdout : tail); });
    child.stdin.end(input);
  });
}
