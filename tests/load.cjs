// Lab 11: simple load test (k6/Locust are not installed here, so Node fetch is used).
// Usage: node tests/load.cjs [seconds] [concurrency]  -> prints JSON summary
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const seconds = Number(process.argv[2] || 10), workers = Number(process.argv[3] || 20);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-load-'));
const port = 31000 + Math.floor(Math.random() * 5000);
const child = spawn(process.execPath, ['server.cjs'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'ignore'] });
child.stdout.once('data', async () => {
  const base = `http://127.0.0.1:${port}`;
  const lat = [], status = {}; let stop = Date.now() + seconds * 1000;
  const urls = ['/api/health', '/api/products', '/', '/products.html'];
  const worker = async () => { let i = 0; while (Date.now() < stop) { const t = performance.now(); try { const r = await fetch(base + urls[i++ % urls.length]); await r.arrayBuffer(); status[r.status] = (status[r.status] || 0) + 1; } catch { status.error = (status.error || 0) + 1; } lat.push(performance.now() - t); } };
  const start = Date.now();
  await Promise.all(Array.from({ length: workers }, worker));
  lat.sort((a, b) => a - b);
  const q = p => +lat[Math.min(lat.length - 1, Math.floor(lat.length * p))].toFixed(2);
  const total = lat.length, bad = total - (status[200] || 0);
  console.log(JSON.stringify({ seconds, workers, requests: total, rps: +(total / ((Date.now() - start) / 1000)).toFixed(1), p50_ms: q(.5), p95_ms: q(.95), p99_ms: q(.99), status, error_rate_percent: +(bad / total * 100).toFixed(2), slo_p95_under_200ms: q(.95) < 200 }, null, 2));
  child.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  child.kill();
});
