import { createServer } from 'node:http';
import { randomUUID, randomInt, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createState, advance, apply, snapshot, deliver } from '../frontend/engine.mjs';
import { hasZhihu, hasModel, writePostcard, respond, fetchHot } from './providers.mjs';
import { HOT_PREVIEW } from '../frontend/content.mjs';

const frontend = fileURLToPath(new URL('../frontend/',import.meta.url));
const cookieName = process.env.SECURE_COOKIE === '1' ? '__Host-kanshan' : 'kanshan';
const secure = process.env.SECURE_COOKIE === '1' ? '; Secure' : '';
const caps = {demoChat:!hasModel,liveSearch:hasZhihu,zhihuHot:hasZhihu,device:true,storageAvailable:true};
const db = new DatabaseSync(process.env.DB_PATH || './kanshan.sqlite');
db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS cottages(id TEXT PRIMARY KEY, state TEXT NOT NULL, seen TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS pairing(code TEXT PRIMARY KEY, cottage TEXT NOT NULL UNIQUE, expiry INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS devices(token TEXT PRIMARY KEY, cottage TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS zhihu_cache(name TEXT PRIMARY KEY, value TEXT NOT NULL, refreshed INTEGER NOT NULL);
`);
const find = db.prepare('SELECT state, seen FROM cottages WHERE id = ?');
const put = db.prepare('INSERT INTO cottages VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, seen = excluded.seen');
const desktopId = process.env.DESKTOP_COTTAGE_ID;
if (desktopId && /^[a-f0-9-]{36}$/.test(desktopId) && !find.get(desktopId)) {
  put.run(desktopId, JSON.stringify(createState(Date.now())), '[]');
}
const findHot = db.prepare("SELECT value FROM zhihu_cache WHERE name = 'hot'");
const saveHot = db.prepare(`INSERT INTO zhihu_cache VALUES ('hot',?,?)
  ON CONFLICT(name) DO UPDATE SET value = excluded.value, refreshed = excluded.refreshed
  WHERE zhihu_cache.refreshed < excluded.refreshed`);
const findDevice = db.prepare('SELECT cottage FROM devices WHERE token = ?');
const hash = key => createHash('sha256').update(key).digest('hex');
const delivery = new Set();
const limits = new Map();
const mime = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json','.mp3':'audio/mpeg','.wav':'audio/wav'};
const origin = process.env.APP_ORIGIN;
const actions = new Set(['touch','feed','start','pause','resume','cancel','pack','depart','claim','retry-post','read','save','settings','reset']);
const deviceActions = new Set(['touch','feed','start','pause','resume','cancel']);
const rateError = () => Object.assign(new Error('操作有点频繁，请稍后再试。'),{status:429});
const identityError = () => Object.assign(new Error('设备配对已失效，请重新配对。'),{status:401});

function throttle(key, count, window) {
  const now = Date.now();
  const limit = limits.get(key);
  if (!limit || now >= limit.end) {
    limits.set(key,{uses:1,end:now+window});
    return;
  }
  if (limit.uses >= count) throw rateError();
  limit.uses++;
}
setInterval(()=>{
  const now = Date.now();
  for (const [key, value] of limits) if (value.end <= now) limits.delete(key);
  db.prepare('DELETE FROM pairing WHERE expiry < ?').run(now);
},60000).unref();

function json(res,status,data) {
  res.writeHead(status,{'Content-Type':mime['.json'],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
}
function readCottage(id) {
  const row = find.get(id);
  return row ? {state:JSON.parse(row.state),seen:JSON.parse(row.seen)} : null;
}
function save(id, state, seen) {
  put.run(id,JSON.stringify(state),JSON.stringify(seen));
}
function identify(req,res) {
  if (req.headers.authorization) {
    const token = /^Bearer ([a-f0-9-]{36})$/i.exec(req.headers.authorization)?.[1];
    const device = token && findDevice.get(hash(token));
    if (!device) throw identityError();
    return {id:device.cottage,device:true};
  }
  const cookie = (req.headers.cookie || '').split(';').map(item=>item.trim()).find(item=>item.startsWith(cookieName+'='));
  const id = cookie?.slice(cookieName.length+1);
  if (id && /^[a-f0-9-]{36}$/.test(id) && find.get(id)) return {id,device:false};
  throttle(`new:${req.socket.remoteAddress}`,50,60000);
  const created = randomUUID();
  save(created,createState(Date.now()),[]);
  res.setHeader('Set-Cookie',`${cookieName}=${created}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`);
  return {id:created,device:false};
}

function advanceCottage(id) {
  const data = readCottage(id);
  if (!data) throw identityError();
  if (advance(data.state,Date.now(),{hasZhihu})) save(id,data.state,data.seen);
  const {trip} = data.state;
  if (hasZhihu && trip.delivery === 'pending') {
    const job = `${id}:${trip.id}`;
    if (!delivery.has(job)) {
      delivery.add(job);
      writePostcard(trip.topic).catch(()=>({error:true})).then(postcard => {
        const latest = readCottage(id);
        if (latest && deliver(latest.state,trip.id,Date.now(),postcard)) save(id,latest.state,latest.seen);
      }).catch(error=>console.error('投递状态保存失败',error.message)).finally(()=>delivery.delete(job));
    }
  }
  return data;
}

async function readBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw new Error('请发送 JSON。');
  let raw = '';
  for await (const chunk of req.setEncoding('utf8')) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 26000) throw Object.assign(new Error('请求内容太长。'),{status:413});
  }
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new Error('请求内容格式不正确。');
  }
}
function issueCode(id) {
  db.prepare('DELETE FROM pairing WHERE cottage = ? OR expiry < ?').run(id,Date.now());
  const expiresAt = Date.now()+300000;
  const insert = db.prepare('INSERT OR IGNORE INTO pairing VALUES (?, ?, ?)');
  for (let attempt=0;attempt<5;attempt++) {
    const code = String(randomInt(100000,1000000));
    if (insert.run(code,id,expiresAt).changes) return {code,expiresAt};
  }
  throw new Error('暂时无法生成配对码。');
}
function redeem(code) {
  const used = typeof code === 'string' && /^\d{6}$/.test(code) &&
    db.prepare('DELETE FROM pairing WHERE code = ? AND expiry >= ? RETURNING cottage').get(code,Date.now());
  if (!used) throw new Error('配对码无效或已过期。');
  const token = randomUUID();
  db.prepare('INSERT INTO devices VALUES (?, ?)').run(hash(token),used.cottage);
  return {token};
}
function view(state, id, device = false) {
  const response = snapshot(state,Date.now(),caps);
  response.pet_id = hash(id).slice(0,16);
  if (device) {
    delete response.postcards;
    delete response.trail;
    delete response.journeys;
    delete response.interests;
  }
  return response;
}

async function hotForPreview() {
  if (!hasZhihu) return HOT_PREVIEW;
  try {
    const feed = await fetchHot();
    if (feed.status === 'live') saveHot.run(JSON.stringify(feed),feed.updatedAt);
    return feed;
  } catch (error) {
    const cached = findHot.get();
    if (cached) return {...JSON.parse(cached.value),status:'stale'};
    return {...HOT_PREVIEW,status:'fallback',reason:error.code === 'ZHIHU_FREE_QUOTA' ? 'quota' : 'unavailable'};
  }
}

async function api(req,res,path) {
  if (req.method === 'POST' && req.headers.origin && req.headers.origin !== (origin || `http://${req.headers.host}`))
    return json(res,403,{error:'请在小屋内进行这项操作。'});
  if (path === '/api/device/pair' && req.method === 'POST') {
    throttle('replies:'+req.socket.remoteAddress,15,60000);
    const body = await readBody(req);
    return json(res,200,redeem(body.code));
  }
  const {id,device} = identify(req,res);
  if (path === '/api/state' && req.method === 'GET') {
    const {state} = advanceCottage(id);
    return json(res,200,view(state,id,device));
  }
  if (path === '/api/zhihu/hot' && req.method === 'GET' && !device) {
    throttle('hot:'+id,20,60000);
    return json(res,200,await hotForPreview());
  }
  if (req.method !== 'POST') return json(res,404,{error:'这个入口不存在。'});
  const body = await readBody(req);
  if (path === '/api/device/code' && !device) {
    throttle('pairing:'+id,6,60000);
    return json(res,200,issueCode(id));
  }
  if (path === '/api/action') {
    if (!actions.has(body.type) || (device && !deviceActions.has(body.type))) return json(res,403,{error:'当前终端不能进行这项操作。'});
    if (typeof body.requestId !== 'string' || !/^[\w-]{12,80}$/.test(body.requestId)) throw new Error('缺少请求编号。');
    throttle('action:'+id,90,60000);
    const {state,seen} = advanceCottage(id);
    if (seen.includes(body.requestId)) return json(res,200,view(state,id,device));
    const result = apply(state,body,Date.now());
    if (body.type === 'reset') db.prepare('DELETE FROM pairing WHERE cottage = ?').run(id);
    save(id,result,[...seen.slice(-159),body.requestId]);
    return json(res,200,view(result,id,device));
  }
  if (path === '/api/chat' && !device) {
    throttle('chat:'+id,10,60000);
    throttle('total-chat',60,60000);
    const {state} = advanceCottage(id);
    return json(res,200,await respond(body,state,{getHot:hotForPreview}));
  }
  return json(res,404,{error:'这个入口不存在。'});
}

const server = createServer(async (req,res) => {
  try {
    const path = new URL(req.url,'http://localhost').pathname;
    if (path.startsWith('/api/')) return await api(req,res,path);
    if (!['GET','HEAD'].includes(req.method)) return json(res,405,{error:'不支持这个操作。'});
    const file = resolve(frontend,'.'+(path === '/' ? '/index.html' : decodeURIComponent(path)));
    const type = mime[extname(file)];
    if (!file.startsWith(frontend.endsWith(sep) ? frontend : frontend+sep) || !type || !(await stat(file).catch(()=>null))?.isFile())
      return json(res,404,{error:'没有找到这个页面。'});
    res.writeHead(200,{
      'Content-Type':type,'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':path.startsWith('/scene/')
        ? "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com; media-src 'self' data: blob:; connect-src 'self' http: https://zh.wikipedia.org https://upload.wikimedia.org; object-src 'none'; base-uri 'none'; frame-ancestors 'self'"
        : "default-src 'self'; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com; frame-src 'self' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Cache-Control':file.endsWith('.webp') ? 'public, max-age=3600' : 'no-cache'
    });
    res.end(req.method === 'HEAD' ? undefined : await readFile(file));
  } catch (error) {
    if (!res.headersSent) json(res,error.status || 400,{error:error.message || '小屋暂时不可用。'});
    else res.end();
  }
});
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
server.listen(port,host,()=>console.log(`看山的小屋已打开：http://${host}:${server.address().port}`));
