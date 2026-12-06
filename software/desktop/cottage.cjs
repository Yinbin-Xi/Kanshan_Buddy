const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// A single service and identity back both the native pet and its cottage window.
function createCottage({ app, BrowserWindow, safeStorage, shell, onSnapshot }) {
  const directory = app.getPath('userData');
  fs.mkdirSync(directory, { recursive: true });
  const identityPath = path.join(directory, 'cottage-id');
  let id = fs.existsSync(identityPath) ? fs.readFileSync(identityPath, 'utf8').trim() : '';
  if (!/^[a-f0-9-]{36}$/.test(id)) { id = randomUUID(); fs.writeFileSync(identityPath, id); }
  const secretPath = path.join(directory, 'zhihu-secret');
  let child, starting, base, house, polling, previous;
  let stopped = false;
  let busy = false;
  const logPath = path.join(directory, 'cottage-service.log');
  function secret() {
    if (!fs.existsSync(secretPath)) return process.env.ZHIHU_ACCESS_SECRET || '';
    return safeStorage.decryptString(fs.readFileSync(secretPath));
  }
  async function start() {
    if (base) return base;
    if (starting) return starting;
    stopped = false;
    starting = new Promise((resolve, reject) => {
      const runtime = process.env.KANSHAN_NODE || path.join(__dirname, 'runtime', 'node.exe');
      const project = path.join(__dirname, 'cottage');
      let settled = false;
      let output = '';
      function fail(error) {
        if (settled) return;
        settled = true; clearTimeout(timeout); reject(error);
      }
      const timeout = setTimeout(() => { fail(new Error('小屋启动超时，请重新打开桌宠。')); child?.kill(); }, 15000);
      child = spawn(runtime, [path.join(project, 'backend', 'server.mjs')], {
        cwd: project, windowsHide: true,
        env: { ...process.env, HOST: '127.0.0.1', PORT: '0', SECURE_COOKIE: '0', APP_ORIGIN: '',
          DB_PATH: path.join(directory, 'cottage.sqlite'), DESKTOP_COTTAGE_ID: id,
          ZHIHU_ACCESS_SECRET: secret() }
      });
      child.on('error', fail);
      child.stderr.on('data', chunk => fs.appendFileSync(logPath, chunk));
      child.stdout.on('data', chunk => {
        output += chunk.toString();
        const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (address && !settled) { settled = true; clearTimeout(timeout); base = address; resolve(base); }
      });
      child.on('exit', () => {
        base = undefined; starting = undefined;
        fail(new Error('小屋服务已退出，请重试。'));
        if (!stopped && house && !house.isDestroyed()) house.setTitle('看山的小屋 · 服务断开，点击桌宠重试');
      });
    });
    try { return await starting; }
    catch (error) { starting = undefined; throw error; }
  }
  async function request(route, body) {
    const address = await start();
    const response = await fetch(address + '/api/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: 'kanshan=' + id, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(route === 'chat' ? 35000 : 10000)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '小屋暂时无法连接。');
    return result;
  }
  async function poll() {
    if (busy || stopped) return;
    busy = true;
    try {
      const state = await request('state');
      previous = state;
      onSnapshot(state);
    } catch (error) { onSnapshot({ error: error.message }); }
    finally { busy = false; }
  }
  async function open(route = 'home') {
    const address = await start();
    if (!['home', 'chat', 'travel', 'focus', 'mail', 'settings', 'device'].includes(route)) route = 'home';
    if (!house || house.isDestroyed()) {
      const iconPath = path.join(__dirname, 'ui', 'assets', 'app-icon.png');
      house = new BrowserWindow({ width: 1280, height: 900, minWidth: 740, minHeight: 620,
        title: '看山的小屋 · 赛博刘看山', backgroundColor: '#F7F8FA', autoHideMenuBar: true,
        ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
        webPreferences: { preload: path.join(__dirname, 'cottage-preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
      house.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https:\/\/(?:[\w-]+\.)?zhihu\.com\//.test(url)) void shell.openExternal(url);
        return { action: 'deny' };
      });
      house.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== base) event.preventDefault(); });
      house.on('closed', () => { house = undefined; });
    }
    await house.webContents.session.cookies.set({ url: address, name: 'kanshan', value: id, path: '/', httpOnly: true, sameSite: 'lax' });
    const target = address + '/#' + route;
    if (house.webContents.getURL() !== target) await house.loadURL(target);
    if (house.isMinimized()) house.restore();
    house.show(); house.focus();
  }
  return {
    open, request,
    ownsFrame(event) {
      return !!house && !house.isDestroyed() && !!base &&
        event.sender === house.webContents && event.senderFrame === house.webContents.mainFrame &&
        event.senderFrame.url.split('#')[0] === base + '/';
    },
    async boot() { await start(); await poll(); polling = setInterval(poll, 1500); },
    async action(type, data = {}, requestId = randomUUID()) {
      const state = await request('action', { type, data, requestId });
      previous = state; onSnapshot(state); return state;
    },
    async dialogue(text) {
      const result = await request('chat', { messages: [{ role: 'user', text }], mode: 'zhihu' });
      return { ok: true, replyText: result.text, sources: result.sources || [], kind: result.kind || '' };
    },
    async configure(value) {
      const key = String(value || '').trim();
      if (!/^[a-f0-9]{40}$/i.test(key)) return { ok: false, message: '请输入 40 位知乎 Access Secret。' };
      if (!safeStorage.isEncryptionAvailable()) return { ok: false, message: '系统密钥保护尚未就绪，请稍后重试。' };
      fs.writeFileSync(secretPath, safeStorage.encryptString(key));
      const route = house && !house.isDestroyed() ? new URL(house.webContents.getURL()).hash.slice(1) : '';
      stopped = true;
      if (child) await new Promise(resolve => { child.once('exit', resolve); child.kill(); });
      starting = undefined; base = undefined;
      await start();
      if (route) await open(route);
      await poll();
      return { ok: true, message: '知乎已配置，可以开始提问了。' };
    },
    get snapshot() { return previous; },
    stop() { stopped = true; clearInterval(polling); child?.kill(); }
  };
}
module.exports = { createCottage };
