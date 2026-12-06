import { createState, advance, apply, snapshot, demoReply, makeId } from './engine.mjs';
import { HOT_PREVIEW, chatMode, sampleZhihuReply } from './content.mjs';

export const offline = location.protocol === 'file:';
const key = 'kanshan-cottage-v1';
let memory;
let storageAvailable = true;

function read() {
  try {
    return JSON.parse(localStorage.getItem(key)) || memory || createState(Date.now());
  } catch {
    return memory || createState(Date.now());
  }
}
function write(state) {
  memory = state;
  try {
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    storageAvailable = false;
  }
}
function localState(action) {
  const task = () => {
    const now = Date.now();
    let state = read();
    advance(state,now);
    if (action) state = apply(state,action,now);
    write(state);
    return snapshot(state,now,{demoChat:true, liveSearch:false, zhihuHot:false, device:false, storageAvailable});
  };
  return navigator.locks ? navigator.locks.request(key, task) : Promise.resolve().then(task);
}

async function request(path, body) {
  let response;
  try {
    response = await fetch('/api/' + path, {
      ...(body && {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
      cache:'no-store', signal:AbortSignal.timeout(path === 'chat' ? 32000 : 18000)
    });
  } catch {
    throw new Error('暂时连不到小屋，请重试。');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '小屋暂时打不开，请重试。');
  return data;
}

export function pull() {
  return offline ? localState() : request('state');
}
export function send(type, data) {
  return offline ? localState({type,data}) : request('action',{type, data, requestId:makeId()});
}
export function chat(messages, mode) {
  if (!offline) return request('chat',{messages,mode});
  const question = messages.at(-1).text;
  const intent = chatMode(question,mode);
  if (intent !== 'chat') return Promise.resolve(sampleZhihuReply(question,intent));
  return localState().then(state => ({text:demoReply(question,state),sources:[]}));
}
export function getHot() {
  return offline ? Promise.resolve(HOT_PREVIEW) : request('zhihu/hot');
}
export function pair() {
  return request('device/code',{});
}
