import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';

async function request(base, path, options = {}) {
  const response = await fetch(new URL(path, base), {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) {
    const error = new Error(`${path}: HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  if (response.headers.get('content-type')?.includes('application/json')) return response.json();
  await response.text();
}

async function main() {
  const [cottageArgument, espArgument] = process.argv.slice(2);
  if (!cottageArgument || !espArgument) {
    throw new Error('用法：node cottage-bridge.mjs http://127.0.0.1:4173 http://ESP32局域网IP');
  }
  const cottage = new URL(cottageArgument), esp = new URL(espArgument);
  if (!['http:', 'https:'].includes(cottage.protocol) || esp.protocol !== 'http:') {
    throw new Error('小屋地址须为 HTTP(S)，ESP32 地址须为 HTTP。');
  }
  let device = await request(esp, '/api/state');
  if (!Number.isInteger(device?.patRequest)) throw new Error('ESP32 未运行支持配对的固件。');

  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  let code;
  try { code = (await prompt.question('小屋「桌面屏预览」里的六位配对码：')).trim(); }
  finally { prompt.close(); }
  if (!/^\d{6}$/.test(code)) throw new Error('配对码必须是六位数字。');
  const pair = await request(cottage, '/api/device/pair', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code })
  });
  if (!pair?.token) throw new Error('小屋服务没有返回设备令牌。');
  const headers = { Authorization: `Bearer ${pair.token}` };
  const control = query => request(esp, '/api/control?' + query, { method: 'POST' });
  let seenPat = device.patRequest, pendingPat;
  let lastLocation, lastAnimation, lastFocus;
  let disconnected = false;
  console.log('已配对。运行期间，小屋会同步到 TFT；关闭窗口即可停止同步。');

  for (;;) {
    try {
      device = await request(esp, '/api/state');
      if (device.patRequest < seenPat && !pendingPat) seenPat = device.patRequest;
      if (!pendingPat && device.patRequest > seenPat) {
        pendingPat = { counter: device.patRequest, id: randomUUID() };
      }
      let localPat = false;
      if (pendingPat) {
        await request(cottage, '/api/action', {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'touch', data: {}, requestId: pendingPat.id })
        });
        seenPat = pendingPat.counter;
        pendingPat = undefined;
        localPat = true;
      }
      const state = await request(cottage, '/api/state', { headers });
      if (state.location !== lastLocation) {
        await control(`page=${state.location === 'traveling' ? 1 : 0}`);
        lastLocation = state.location;
      }
      const focus = state.focus;
      if (focus?.status === 'running' && Number.isFinite(focus.remaining_seconds)) {
        const seconds = Math.max(1, Math.min(3600, Math.ceil(focus.remaining_seconds)));
        if (lastFocus !== 'running' || Math.abs(device.remaining - seconds) > 3) {
          await control(`seconds=${seconds}`);
        }
      } else if (lastFocus === 'running') {
        await control('seconds=0');
      }
      lastFocus = focus?.status;
      if (state.animation_id === 'happy' && lastAnimation !== 'happy' && !localPat) {
        await control('action=sync-pat');
      }
      lastAnimation = state.animation_id;
      if (disconnected) console.log('已恢复同步。');
      disconnected = false;
    } catch (error) {
      if (error.status === 401) throw new Error('配对已失效，请重新生成配对码。');
      if (!disconnected) console.error('暂时无法同步，将自动重试：' + error.message);
      disconnected = true;
    }
    await delay(2000);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
