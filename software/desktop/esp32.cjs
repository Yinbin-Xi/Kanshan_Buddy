const { isIPv4 } = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

module.exports = function createEsp32(file, getCottage) {
  let link, timer;
  async function request(ip, route, options) {
    const response = await fetch('http://' + ip + route, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) throw new Error('设备返回 HTTP ' + response.status);
    return response;
  }
  function connect(ip) {
    clearTimeout(timer);
    const current = { ip };
    link = current;
    async function tick() {
      try {
        const device = await (await request(ip, '/api/state')).json();
        if (link !== current) return;
        if (Number.isInteger(current.pat) && device.patRequest > current.pat) {
          current.pendingPat ??= randomUUID();
          await getCottage().action('touch', {}, current.pendingPat);
          current.pendingPat = undefined;
          current.pat = device.patRequest;
          current.skipPat = true;
        } else {
          current.pat = device.patRequest;
        }
        const state = await getCottage().request('state');
        if (link !== current) return;
        const control = query => request(ip, '/api/control?' + query, { method: 'POST' });
        if (state.location !== current.location) {
          await control('page=' + (state.location === 'traveling' ? 1 : 0));
          current.location = state.location;
        }
        const focus = state.focus;
        if (focus?.status === 'running' && Number.isFinite(focus.remaining_seconds)) {
          const seconds = Math.max(1, Math.min(3600, Math.ceil(focus.remaining_seconds)));
          if (Math.abs(device.remaining - seconds) > 3 || current.focus !== 'running') {
            await control('seconds=' + seconds);
          }
        } else if (current.focus === 'running') {
          await control('seconds=0');
        }
        current.focus = focus?.status;
        if (!current.skipPat && state.animation_id === 'happy' && current.animation !== 'happy') {
          await control('action=sync-pat');
        }
        current.skipPat = false;
        current.animation = state.animation_id;
        current.stats = {
          hunger: device.hunger, happiness: device.happiness, bond: device.bond,
          remaining: device.remaining
        };
        current.online = true;
      } catch {
        current.online = false;
      } finally {
        if (link === current) timer = setTimeout(tick, 1500);
      }
    }
    void tick();
  }
  return {
    restore() {
      try {
        const ip = fs.readFileSync(file, 'utf8').trim();
        if (isIPv4(ip)) connect(ip);
      } catch {}
    },
    status() { return { ip: link?.ip, online: !!link?.online, stats: link?.online ? link.stats : null }; },
    async pair(input) {
      const ip = String(input?.ip || '192.168.4.1').trim();
      const code = String(input?.code || '').trim();
      if (!isIPv4(ip) || !/^\d{6}$/.test(code)) return { ok: false, message: '请输入有效的设备 IP 和六位码。' };
      try {
        await request(ip, '/api/pair', { method: 'POST', headers: { 'X-Kanshan-Pair-Code': code } });
        connect(ip);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, ip);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error.message.includes('403') ? '配对码错误或已过期，请在彩屏重新生成。' : '无法完成连接，请确认设备地址、网络和固件版本。' };
      }
    }
  };
};