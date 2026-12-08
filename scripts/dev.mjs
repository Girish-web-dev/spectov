import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';
const venv = path.join(root, '.venv');
const python = windows ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python');
const pipMarker = path.join(venv, '.trustchain-requirements-installed');
const requirementsFile = path.join(root, 'backend', 'requirements.txt');
let api;
let web;

function runSync(command, args, label) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}.`);
}

function stopChildren() {
  for (const child of [web, api]) {
    if (child && child.exitCode === null) child.kill('SIGTERM');
  }
}

process.on('SIGINT', () => { stopChildren(); process.exit(130); });
process.on('SIGTERM', () => { stopChildren(); process.exit(143); });

try {
  if (!existsSync(python)) {
    const systemPython = windows ? 'python' : 'python3';
    console.log('Creating the local Python environment…');
    runSync(systemPython, ['-m', 'venv', venv], 'Python environment setup');
  }
  const requirementsHash = createHash('sha256').update(readFileSync(requirementsFile)).digest('hex');
  const dependenciesCurrent = existsSync(pipMarker) && readFileSync(pipMarker, 'utf8').trim() === requirementsHash;
  if (!dependenciesCurrent) {
    console.log('Installing or updating the TrustChain API dependencies…');
    runSync(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', requirementsFile], 'API dependency installation');
    writeFileSync(pipMarker, requirementsHash);
  }

  console.log('Starting the TrustChain API on http://127.0.0.1:8000 …');
  api = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', '8000'], { cwd: root, stdio: 'inherit' });
  api.on('exit', (code) => {
    if (web && web.exitCode === null) web.kill('SIGTERM');
    if (code && code !== 0) process.exitCode = code;
  });

  let ready = false;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    if (api.exitCode !== null) throw new Error('The API exited before it became ready.');
    try {
      const response = await fetch('http://127.0.0.1:8000/api/health', { signal: AbortSignal.timeout(1000) });
      if (response.ok) { ready = true; break; }
    } catch { /* The API is still starting. */ }
    await delay(500);
  }
  if (!ready) throw new Error('The API did not become ready within 45 seconds.');

  console.log('Starting the TrustChain web app on http://127.0.0.1:5173 …');
  web = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1'], { cwd: root, stdio: 'inherit' });
  web.on('exit', (code) => {
    if (api && api.exitCode === null) api.kill('SIGTERM');
    if (code && code !== 0) process.exitCode = code;
  });
} catch (error) {
  stopChildren();
  console.error(`\nTrustChain could not start: ${error.message}`);
  console.error('Confirm Python 3.11+ and Node 20+ are installed, then run npm run dev again.');
  process.exitCode = 1;
}
