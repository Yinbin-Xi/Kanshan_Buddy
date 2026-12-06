const { randomUUID } = require('node:crypto');

function endpoint(value, secure, local) {
  const url = new URL(String(value || '').trim());
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.hash || url.search ||
    !(url.protocol === secure || (loopback && url.protocol === local))) throw new Error('公网地址需要使用 HTTPS 和 WSS');
  return url.href;
}

function createTransport({ onState, onEvent }) {
  let config = null;
  let socket = null;
  let reconnect = null;
  let handshake = null;
  let attempt = 0;
  let mode = 'local';
  const completions = new Map();

  function publish(next, detail) {
    mode = next;
    onState({ mode, detail, session: config?.session || '' });
  }

  function send(event) {
    if (mode !== 'online' || socket?.readyState !== WebSocket.OPEN) return false;
    try { socket.send(JSON.stringify(event)); return true; } catch { return false; }
  }

  function closeSocket() {
    clearTimeout(reconnect);
    clearTimeout(handshake);
    const previous = socket;
    socket = null;
    if (previous) previous.close();
  }

  function open() {
    if (!config) return;
    publish('connecting', '正在连接联调服务…');
    const current = new WebSocket(config.ws);
    socket = current;
    handshake = setTimeout(() => { if (socket === current) current.close(); }, 6000);
    current.addEventListener('open', () => {
      if (socket !== current) return;
      current.send(JSON.stringify({
        v: 1, id: randomUUID(), type: 'client.hello', source: 'desktop',
        payload: { session: config.session, credential: config.credential, role: 'desktop', caps: ['motion', 'voice'] }
      }));
    });
    current.addEventListener('message', ({ data }) => {
      if (socket !== current || typeof data !== 'string' || data.length > 65536) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event?.v !== 1) return;
      if (event.type === 'state.snapshot' && event.source === 'server') {
        if (Array.isArray(event.targets) && !event.targets.includes('desktop')) return;
        clearTimeout(handshake);
        attempt = 0;
        publish('online', '已连接联调会话');
        for (const [id, done] of completions) if (send(done)) completions.delete(id);
      }
      if (mode === 'online') onEvent(event);
    });
    current.addEventListener('close', () => {
      if (socket !== current || !config) return;
      socket = null;
      clearTimeout(handshake);
      publish('offline', '连接未就绪，本地互动可用');
      reconnect = setTimeout(open, Math.min(15000, 1200 * 2 ** attempt++));
    });
    current.addEventListener('error', () => {
      if (socket === current) current.close();
    });
  }

  async function post(route, input) {
    if (!config || mode !== 'online') return { ok: false, message: '联调服务未连接' };
    const connection = config;
    try {
      const base = connection.http.endsWith('/') ? connection.http : connection.http + '/';
      const response = await fetch(new URL(route.slice(1), base), {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + connection.credential },
        body: JSON.stringify({ ...input, session: connection.session }),
        signal: AbortSignal.timeout(4800), redirect: 'error'
      });
      if (config !== connection) return { ok: false, message: '会话已变更' };
      if (!response.ok) return { ok: false, message: '服务返回 ' + response.status };
      const data = await response.json().catch(() => ({}));
      return { ok: true, replyText: typeof data?.reply_text === 'string' ? data.reply_text.slice(0, 500) : '', mode: data?.mode };
    } catch { return { ok: false, message: '服务没有及时响应' }; }
  }

  return {
    connect(input) {
      let next;
      try {
        next = { http: endpoint(input.http, 'https:', 'http:'), ws: endpoint(input.ws, 'wss:', 'ws:'),
          session: String(input.session || '').trim(), credential: String(input.credential || '').trim() };
        if (!next.session || next.session.length > 128 || !next.credential || next.credential.length > 2048) throw new Error('请填写会话编号和配对凭证');
      } catch (error) { return { ok: false, message: error.message === 'Invalid URL' ? '请输入完整的服务地址' : error.message }; }
      if (config?.session !== next.session || config?.http !== next.http || config?.ws !== next.ws) completions.clear();
      closeSocket();
      config = next;
      attempt = 0;
      open();
      return { ok: true };
    },
    disconnect() {
      config = null;
      completions.clear();
      closeSocket();
      publish('local', '本地模式');
    },
    action(input) { return post('/v1/actions', input); },
    dialogue(input) { return post('/v1/dialogue', input); },
    report(type, payload) {
      const event = { v: 1, id: randomUUID(), type, source: 'desktop', payload };
      if (send(event)) return;
      if (config && type === 'focus.done' && typeof payload.focus_id === 'string') {
        completions.set(payload.focus_id, event);
        if (completions.size > 32) completions.delete(completions.keys().next().value);
      }
    }
  };
}

module.exports = { createTransport };
