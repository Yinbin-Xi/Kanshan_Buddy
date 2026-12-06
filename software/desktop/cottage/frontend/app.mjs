import { FOOD, DESTINATIONS, HOT_PREVIEW, HOT_QUESTION, STARTER_QUESTIONS, chatMode, POSES, COTTAGE_VIEWS, isZhihuArticle } from './content.mjs';
import { TRAVEL_CITIES } from './cities.mjs';
import { activeFocus, away, unread, remaining, animation } from './engine.mjs';
import { icon } from './icons.mjs';
import { offline, pull, send, chat, getHot, pair } from './transport.mjs';

const root = document.querySelector('#app');
const topbarEl = document.querySelector('#topbar');
const drawersEl = document.querySelector('#drawers');
const toastRoot = document.querySelector('#toasts');
const fxLayer = document.querySelector('#fx-layer');
const ROOM = './assets/room.webp';
const TRAIL = './assets/trail.webp';

const SECTION_NAV = [
  { id: 'home', label: '小屋', glyph: 'home' },
  { id: 'focus', label: '专注', glyph: 'timer' },
  { id: 'travel', label: '旅行', glyph: 'bag' },
  { id: 'chat', label: '聊天', glyph: 'chat' }
];
const names = {
  idle:'在家 · 晒太阳', exploring:'在家 · 看风景', reading:'在家 · 翻书', sleeping:'在家 · 打瞌睡',
  happy:'在家 · 蹭蹭你的手', focusing:'在家 · 陪你专注', paused:'在家 · 歇一会儿',
  celebrating:'在家 · 专注完成', returned:'刚刚回到小屋', traveling:'旅行中'
};
const STAMP_TAGS = {
  beijing:'红墙', shanghai:'晚灯', chengdu:'竹椅', xian:'砖纹',
  hangzhou:'湖风', chongqing:'石梯', guangzhou:'檐雨', nanjing:'梧桐',
  suzhou:'水纹', xiamen:'海风', qingdao:'红瓦', dali:'薄云'
};

const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const time = (value, options) => new Intl.DateTimeFormat('zh-CN',options).format(value);
const date = value => time(value,{month:'long',day:'numeric'});
const clock = value => time(value,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const photo = (src, cls = '', alt = '') => `<img class="${cls}" src="${src}" alt="${alt}" draggable="false">`;
const RING_CIRC = 471;
const CITY_VIEW_MAP = Object.fromEntries(COTTAGE_VIEWS.map(v => [v.id, v.image]));
const ALARM_TICKS_SVG = Array.from({ length: 60 }, (_, i) => {
  const major = i % 5 === 0;
  const a = (i * 6 - 90) * Math.PI / 180;
  const r1 = major ? 79 : 83.5, r2 = 87.5;
  const x1 = (130 + Math.cos(a) * r1).toFixed(1), y1 = (154 + Math.sin(a) * r1).toFixed(1);
  const x2 = (130 + Math.cos(a) * r2).toFixed(1), y2 = (154 + Math.sin(a) * r2).toFixed(1);
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,${major ? '0.92' : '0.38'})" stroke-width="${major ? '2.4' : '1.1'}" stroke-linecap="round"/>`;
}).join('');

let state, prevFocusStatus = '', offset = 0, viewVersion = '', drawerVersion = '', actionQueue = Promise.resolve(), polling = false, disconnected = false;
let activeSection = 'home', hotOpen = false, activeDrawer = '', activeMailId = '';
let worldMeta = { name: '草原', sub: '风从山那边来', night: false };
let duration = 25, useQuickSeconds = false, customMinutes = '', filter = 'all', chatDraft = '', messagePending = false;
let messages = [], chatIssue = '', pairing = null;
let hotFeed, hotLoading = false, nextHotFetch = 0;
let toastTimer, scrollSpySetup = false;
let ambientMode = 'off', audioCtx = null, ambientNodes = null, rustleTimer = null;

const now = () => Date.now() + offset;
const petMark = () => `<span class="pet-mark">${photo(POSES.wave, '', '')}</span>`;

function toast(message) {
  toastRoot.innerHTML = `<div>${safe(message)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {toastRoot.innerHTML = '';}, 4200);
}

function spawnSparks(count = 20) {
  if (!fxLayer || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const palette = ['#84C2FF', '#F5CE85', '#FFFFFF', '#FF9B8E', '#8CE0A8'];
  for (let i = 0; i < count; i++) {
    const el = document.createElement('i');
    el.className = 'fx-spark';
    el.style.left = (35 + Math.random() * 30) + 'vw';
    el.style.top = (28 + Math.random() * 18) + 'vh';
    el.style.setProperty('--c', palette[i % palette.length]);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const dist = 70 + Math.random() * 150;
    el.style.setProperty('--dx', Math.round(Math.cos(angle) * dist) + 'px');
    el.style.setProperty('--dy', Math.round(Math.sin(angle) * dist + 90) + 'px');
    fxLayer.appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }
}

function stopAmbientAudio() {
  clearInterval(rustleTimer);
  rustleTimer = null;
  if (ambientNodes) {
    try { ambientNodes.source.stop(); ambientNodes.gain.disconnect(); } catch {}
    ambientNodes = null;
  }
}

function setAmbientSound(mode) {
  ambientMode = mode;
  stopAmbientAudio();
  if (mode === 'off') return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    audioCtx ||= new Ctx();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 3, audioCtx.sampleRate);
    const channel = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < channel.length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.025 * white) / 1.025;
      channel[i] = lastOut * 2.4;
    }
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = audioCtx.createBiquadFilter();
    filter.type = mode === 'breeze' ? 'bandpass' : 'lowpass';
    filter.frequency.value = mode === 'breeze' ? 460 : 320;
    filter.Q.value = mode === 'breeze' ? 0.7 : 0.5;
    const gain = audioCtx.createGain();
    gain.gain.value = mode === 'breeze' ? 0.045 : 0.028;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    source.start();
    ambientNodes = {source, filter, gain};
    if (mode === 'book') {
      rustleTimer = setInterval(() => {
        if (!ambientNodes || !audioCtx) return;
        const t = audioCtx.currentTime;
        ambientNodes.gain.gain.setValueAtTime(0.026, t);
        ambientNodes.gain.gain.linearRampToValueAtTime(0.068, t + 0.14);
        ambientNodes.gain.gain.exponentialRampToValueAtTime(0.026, t + 0.52);
      }, 5400);
    }
  } catch {}
}

function scrollToSection(secId, smooth = true) {
  const target = document.getElementById('sec-' + secId);
  if (!target) return;
  activeSection = secId;
  renderTopbar();
  target.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  syncScrollBackdrop(secId !== 'home');
}

function syncHashRoute(smooth = true) {
  const [base, id] = location.hash.slice(1).split('/');
  if (['mail', 'settings', 'device'].includes(base)) {
    activeDrawer = base;
    activeMailId = base === 'mail' ? (id || '') : '';
    document.body.classList.add('has-drawer');
    if (base === 'mail' && activeMailId && state) {
      const card = state.postcards.find(item => item.id === activeMailId);
      if (card && !card.read) {
        spawnSparks(14);
        action('read', { id: activeMailId });
      }
    }
    renderDrawers(true);
    return;
  }
  if (activeDrawer) {
    activeDrawer = '';
    activeMailId = '';
    document.body.classList.remove('has-drawer');
    renderDrawers(true);
  }
  const sec = ['home', 'focus', 'travel', 'chat'].includes(base) ? base : 'home';
  scrollToSection(sec, smooth);
}

function closeDrawer() {
  activeDrawer = '';
  activeMailId = '';
  document.body.classList.remove('has-drawer');
  history.replaceState(null, '', '#' + activeSection);
  renderDrawers(true);
}

function action(type, data = {}, label = '') {
  actionQueue = actionQueue.then(async () => {
    const value = await send(type, data);
    accept(value, true);
    if (label) toast(label);
    if (type === 'claim') spawnSparks(18);
  }).catch(error => toast(error.message));
}

function accept(value, force = false) {
  if (state && (value.version < state.version || (value.version === state.version && value.serverTime < state.serverTime))) return;
  if (prevFocusStatus === 'running' && value.focus?.status === 'completed') {
    spawnSparks(26);
    toast('专注完成！收获 1 份小鱼干，已放入行囊食物柜');
  }
  prevFocusStatus = value.focus?.status || '';
  state = value;
  syncWorld();
  offset = value.serverTime - Date.now();
  disconnected = false;
  tick(force);
  refreshHot();
}

async function refreshHot() {
  if (!state?.capabilities.zhihuHot || hotLoading || Date.now() < nextHotFetch) return;
  hotLoading = true;
  try {
    hotFeed = await getHot();
    nextHotFetch = Date.now() + 5 * 60000;
  } catch {
    hotFeed = hotFeed?.updatedAt ? {...hotFeed, status:'stale'} : {...HOT_PREVIEW, status:'fallback'};
    nextHotFetch = Date.now() + 2 * 60000;
  } finally {
    hotLoading = false;
    if (hotOpen) renderDrawers(true);
  }
}

async function refresh() {
  if (polling) return;
  polling = true;
  try {
    accept(await pull());
  } catch (error) {
    disconnected = true;
    if (!state) root.innerHTML = `<div class="initial"><p>${safe(error.message)}</p><button class="glow-cta" data-act="reload">重新打开画卷</button></div>`;
    else tick();
  } finally {
    polling = false;
  }
}

function totalFocusSeconds() {
  if (activeFocus(state)) return state.focus.duration || 1500;
  if (useQuickSeconds && state?.demo) return 15;
  const minutes = Number(customMinutes);
  return (Number.isInteger(minutes) && minutes >= 2 && minutes <= 180 ? minutes : duration) * 60;
}

function displayedSeconds() {
  if (activeFocus(state)) return remaining(state.focus, now());
  return totalFocusSeconds();
}

const countdown = seconds => [Math.floor(seconds / 60), seconds % 60].map(v => String(v).padStart(2, '0')).join(':');

function renderTopbar() {
  if (!state || !topbarEl) return;
  const unreadCount = unread(state);
  const travelDot = away(state) || state.gifts.length > 0;
  topbarEl.innerHTML = `
    <div class="nav-capsule">
      <a href="#home" class="brand" data-nav="home">${petMark()}<strong>赛博刘看山</strong></a>
      <nav class="nav-links" aria-label="主导航">
        ${SECTION_NAV.map(item => `
          <a href="#${item.id}" data-nav="${item.id}" aria-current="${activeSection === item.id ? 'true' : 'false'}">
            ${icon(item.glyph)}<span>${item.label}</span>
            ${item.id === 'travel' && travelDot ? '<i class="nav-dot" aria-hidden="true"></i>' : ''}
          </a>`).join('')}
      </nav>
      <button type="button" class="hot-pill-btn" data-act="toggle-hot" aria-expanded="${hotOpen}">
        🔥 <span>热榜</span> ▾
      </button>
    </div>
    <div class="utility-group">
      <a class="utility-circle" href="#mail" aria-label="信箱，${unreadCount} 封未读" title="看山的信箱">
        ${icon('mail')}${unreadCount ? '<i class="nav-dot"></i>' : ''}
      </a>
      <a class="utility-circle" href="#device" aria-label="实体伴侣屏" title="实体桌面伴侣屏">
        ${icon('monitor')}
      </a>
      <a class="utility-circle" href="#settings" aria-label="设置" title="小屋设置">
        ${icon('settings')}
      </a>
    </div>`;
}

function sectionHome() {
  const isAway = away(state);
  const place = DESTINATIONS[state.trip?.topic]?.place || '外面';
  const cur = new Date(now());
  return `
    <section id="sec-home" class="pano-section sec-home" data-section="home" aria-label="看山的小屋">
      <div class="hero-sky-copy">
        <span class="hero-day-tag">${icon('calendar')} ${date(cur)} · ${time(cur, {weekday:'long'})}${state.demo ? ' · ⚡ 路演模式' : ''}</span>
        <h1>看山的小屋</h1>
        ${isAway ? `<div class="home-away-note">我去「${safe(place)}」逛逛啦，路上遇到好文章就寄回信箱给你！<small>—— 刘看山 留</small></div>` : ''}
      </div>
      <button type="button" class="scroll-cue" data-act="scroll-to" data-value="focus">⌄ 向下滑动 · 专注 / 旅行 / 聊天</button>
    </section>`;
}

function sectionFocus(act) {
  const status = state.focus.status;
  const live = activeFocus(state);
  const complete = status === 'completed';
  const speech = away(state) ? '我在旅途上，回来陪你一起结算小鱼干'
    : live ? (status === 'running' ? '你忙你的，看山也在安静翻书' : '书签夹好啦，先歇口气吧')
    : complete ? '小鱼干到手啦！往下滑装进行囊吧' : '你做手头的事，看山捧书陪着你';
  const pose = live ? (status === 'paused' ? POSES.paused : POSES.focusing) : complete ? POSES.celebrating : POSES.reading;
  const presets = [25, 45, 60, ...(state.demo ? [1] : [])];

  return `
    <section id="sec-focus" class="pano-section sec-focus" data-section="focus" aria-label="一起专注">
      <div class="focus-meadow-actor">
        <div class="meadow-speech">${safe(speech)}</div>
        <button type="button" class="meadow-pet-btn" data-act="touch" aria-label="摸摸伴读的刘看山">
          ${photo(pose, '', '捧书伴读的刘看山')}
        </button>
        <div class="meadow-pet-shadow" aria-hidden="true"></div>
      </div>
      <div class="focus-open-stage">
        <h2 class="melted-title">一起专注</h2>
        <p class="melted-sub">每完成一段伴读，收获一份小鱼干 · 累计 ${state.stats.sessions} 次（${state.stats.minutes} 分钟）</p>
        <div class="alarm-clock-wrap ${live && status === 'running' ? 'is-ticking' : ''} ${complete ? 'is-ringing' : ''}">
          <svg class="alarm-clock-svg" viewBox="0 0 260 286" aria-hidden="true">
            <defs>
              <linearGradient id="bellGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#FFF7DF"/>
                <stop offset="55%" stop-color="#F3D38C"/>
                <stop offset="100%" stop-color="#D4A44E"/>
              </linearGradient>
              <linearGradient id="bezelGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="rgba(255,255,255,0.96)"/>
                <stop offset="60%" stop-color="rgba(246,232,198,0.88)"/>
                <stop offset="100%" stop-color="rgba(218,192,140,0.85)"/>
              </linearGradient>
            </defs>
            <ellipse cx="130" cy="274" rx="64" ry="8" fill="rgba(10,20,28,0.32)"/>
            <line x1="84" y1="236" x2="68" y2="267" stroke="url(#bellGrad)" stroke-width="11" stroke-linecap="round"/>
            <line x1="176" y1="236" x2="192" y2="267" stroke="url(#bellGrad)" stroke-width="11" stroke-linecap="round"/>
            <path d="M 86 42 A 46 30 0 0 1 174 42" fill="none" stroke="url(#bellGrad)" stroke-width="5" stroke-linecap="round"/>
            <g class="alarm-hammer">
              <line x1="130" y1="22" x2="130" y2="55" stroke="#F4D794" stroke-width="5" stroke-linecap="round"/>
              <rect x="116" y="14" width="28" height="11" rx="5.5" fill="url(#bellGrad)" stroke="#FFFFFF" stroke-width="1.4"/>
            </g>
            <g class="alarm-bell left" transform="translate(66, 52) rotate(-32)">
              <line x1="0" y1="10" x2="0" y2="28" stroke="#E5C070" stroke-width="5.5" stroke-linecap="round"/>
              <path d="M -28 14 A 28 24 0 0 1 28 14 Z" fill="url(#bellGrad)" stroke="#FFFFFF" stroke-width="2"/>
            </g>
            <g class="alarm-bell right" transform="translate(194, 52) rotate(32)">
              <line x1="0" y1="10" x2="0" y2="28" stroke="#E5C070" stroke-width="5.5" stroke-linecap="round"/>
              <path d="M -28 14 A 28 24 0 0 1 28 14 Z" fill="url(#bellGrad)" stroke="#FFFFFF" stroke-width="2"/>
            </g>
            <circle cx="130" cy="154" r="98" fill="rgba(16, 28, 40, 0.28)" stroke="url(#bezelGrad)" stroke-width="7.5"/>
            <circle cx="130" cy="154" r="90" fill="rgba(255, 255, 255, 0.08)" stroke="rgba(255,255,255,0.45)" stroke-width="1.4"/>
            <path d="M 64 112 A 78 78 0 0 1 184 94" fill="none" stroke="rgba(255,255,255,0.26)" stroke-width="5" stroke-linecap="round"/>
            ${ALARM_TICKS_SVG}
            <circle class="luminous-ring-bg" cx="130" cy="154" r="75"/>
            <circle class="luminous-ring-fg" data-clock-ring cx="130" cy="154" r="75" transform="rotate(-90 130 154)" stroke-dasharray="${RING_CIRC}" stroke-dashoffset="0"/>
            <g data-clock-hand transform="rotate(0 130 154)">
              <circle cx="130" cy="79" r="5.5" fill="#FFE6A3" stroke="#FFFFFF" stroke-width="2"/>
            </g>
          </svg>
          <div class="alarm-readout">
            <span class="alarm-tag">⏰ 伴读闹钟</span>
            <div class="big-clock" data-clock aria-label="剩余专注时间">${countdown(displayedSeconds())}</div>
            <div class="clock-sub">${live ? (status === 'running' ? '正在伴读计时中' : '已暂停') : '桌面番茄钟实时同频'}</div>
          </div>
        </div>
        ${complete ? `<div class="focus-reward-pill">${icon('fish')} 收获 1 份小鱼干！ <a href="#travel" data-nav="travel">往下滑装进行囊 ↓</a></div>` : ''}
        ${!live ? `
          <div class="frosted-pills" role="group" aria-label="专注时长">
            ${state.demo ? `<button type="button" class="frosted-pill" data-act="demo-15s" aria-pressed="${useQuickSeconds}">15秒体验</button>` : ''}
            ${presets.map(v => `<button type="button" class="frosted-pill" data-act="duration" data-value="${v}" aria-pressed="${!useQuickSeconds && duration === v && customMinutes === ''}">${v === 1 ? '1 分钟演示' : v + ' 分钟'}</button>`).join('')}
            <label class="custom-pill"><span>自定义</span><input id="custom-minutes" type="number" min="2" max="180" placeholder="分" value="${safe(customMinutes)}"></label>
          </div>
        ` : ''}
        <div class="frosted-pills" role="group" aria-label="环境伴读音">
          <button type="button" class="frosted-pill" data-act="ambient" data-value="off" aria-pressed="${ambientMode === 'off'}">静音</button>
          <button type="button" class="frosted-pill" data-act="ambient" data-value="book" aria-pressed="${ambientMode === 'book'}">📖 翻书轻响</button>
          <button type="button" class="frosted-pill" data-act="ambient" data-value="breeze" aria-pressed="${ambientMode === 'breeze'}">🍃 微风</button>
        </div>
        <div class="frosted-pills" style="margin-top:6px">
          ${!live
            ? `<button type="button" class="glow-cta" data-act="start">开始伴读专注</button>`
            : `<button type="button" class="glow-cta" data-act="${status === 'running' ? 'pause' : 'resume'}">${status === 'running' ? '暂停休息' : '继续专注'}</button>
               <button type="button" class="frosted-pill" data-act="cancel">提前结束</button>`}
        </div>
      </div>
    </section>`;
}

function travelArtwork(topic) {
  if (!topic) return TRAIL;
  if (topic === 'sky') return COTTAGE_VIEWS.find(view => view.id === 'stars').image;
  return DESTINATIONS[topic]?.picture || TRAIL;
}

function sectionTravel() {
  const onRoad = away(state);
  const returning = state.trip.status === 'returned';
  const tripTopic = DESTINATIONS[state.trip.topic];
  const destLabel = tripTopic ? `${tripTopic.place}${tripTopic.area ? ' · ' + tripTopic.area : ''}` : '十二城随机漫游';
  const bag = state.bag;

  const slotsHtml = [0, 1, 2].map(idx => {
    const item = bag[idx];
    return item
      ? `<button type="button" class="pouch-slot filled" data-act="remove" data-value="${item}" title="点击取出${FOOD[item]}">${icon(item)}<span>${FOOD[item]}</span></button>`
      : `<div class="pouch-slot">${icon('plus')}<span>空位</span></div>`;
  }).join('');

  const foodStrip = Object.entries(FOOD).map(([id, name]) => {
    const stock = (state.inventory[id] ?? 0) - bag.filter(f => f === id).length;
    if (stock <= 0) return '';
    return `<button type="button" class="food-chip" data-act="pack" data-value="${id}" ${onRoad || bag.length >= 3 ? 'disabled' : ''}>+ ${name} ×${stock}</button>`;
  }).filter(Boolean).join('');

  const giftsHtml = state.gifts.map(item =>
    `<div class="focus-reward-pill" style="margin-top:10px">${icon('box')} 伴手礼：${item.items.map(f => FOOD[f]).join('、')} <button type="button" class="frosted-pill" style="color:#1772F6;background:#fff;padding:3px 10px" data-act="claim" data-value="${item.id}">收下</button></div>`
  ).join('');

  const unlocked = state.fragments || {};
  const stampsHtml = Object.entries(TRAVEL_CITIES).map(([id, info]) => {
    const hit = Boolean(unlocked[id]);
    const shortTag = STAMP_TAGS[id] || info.fragment.slice(0, 2);
    const art = CITY_VIEW_MAP[id] || info.picture || TRAIL;
    return `<button type="button" class="postal-stamp ${hit ? 'stamped' : ''}" data-act="preview-city" data-value="${id}" title="${safe(info.place + ' · ' + info.fragment + '（点击在背景预览此城风景）')}">
      <span class="stamp-photo-wrap">
        ${photo(art, 'stamp-photo', info.place)}
        <i class="stamp-badge">${hit ? '✓ 已盖章' : '待访'}</i>
      </span>
      <span class="stamp-label">
        <strong>${safe(info.place)}·${safe(shortTag)}</strong>
      </span>
    </button>`;
  }).join('');

  const latestCard = state.postcards[0];
  const events = (state.trip.encounters || []).filter(e => e.at <= now());
  const cardTitle = onRoad && events.length
    ? `${tripTopic?.place || '旅途'}奇遇 · ${events.at(-1).title}`
    : (latestCard?.title || '给新邻居的一封信');
  const cardBody = onRoad && events.length
    ? events.at(-1).description
    : (latestCard?.body || '装上小鱼干送看山出门，它会从路上寄回明信片与知乎好文。');
  const cardSource = !onRoad && latestCard?.source ? latestCard.source : (returning ? tripTopic?.source : null);

  return `
    <section id="sec-travel" class="pano-section sec-travel" data-section="travel" aria-label="去旅行与路上见闻">
      <h2 class="melted-title">去旅行 · 路上见闻</h2>
      <p class="melted-sub">${onRoad ? `看山正在前往「${safe(destLabel)}」的路上` : returning ? `看山刚从「${safe(tripTopic?.place || '')}」带回见闻` : '装上点心送看山出门，收集十二座城市的漫游印章与知乎好文'}</p>
      <div class="travel-pano-grid">
        <div>
          <div class="pouch-and-trail">
            <div class="pouch-slots" aria-label="旅行行囊">${slotsHtml}</div>
            <div class="curved-trail-box">
              <div class="trail-endpoints"><span>小屋</span><span>${safe(tripTopic?.place || '下一站')}</span></div>
              <svg class="trail-svg" viewBox="0 0 320 54" preserveAspectRatio="none" aria-hidden="true">
                <path d="M 8 36 Q 92 6, 168 28 T 308 22" fill="none" stroke="rgba(255,248,220,0.85)" stroke-width="3" stroke-dasharray="6 9" stroke-linecap="round"/>
                <circle data-trip-dot cx="${onRoad ? '168' : returning ? '304' : '14'}" cy="${onRoad ? '28' : returning ? '22' : '35'}" r="7" fill="#FFF3C4" stroke="#E59B3E" stroke-width="2.5"/>
              </svg>
              <div class="trail-Status-line" data-trip-text>${onRoad ? '🐾 旅途漫步中…' : returning ? `已归来 · 收到 ${unread(state)} 封未拆来信` : '点下方食物芯片即可装入行囊'}</div>
            </div>
          </div>
          ${foodStrip ? `<div class="food-quick-strip">${foodStrip}</div>` : ''}
          ${giftsHtml}
          <div class="depart-and-stamps">
            <button type="button" class="glow-cta warm" data-act="depart" ${onRoad || activeFocus(state) || state.trip.delivery === 'pending' ? 'disabled' : ''}>
              ${onRoad ? '看山正在旅途中…' : '送看山出门'}
            </button>
            <a class="frosted-pill" href="#mail">✉ 拆看信箱 (${state.postcards.length})${unread(state) ? ` · ${unread(state)} 未读` : ''}</a>
          </div>
          <div class="postal-stamps" aria-label="十二城漫游印章">${stampsHtml}</div>
        </div>

        <article class="floating-postcard" aria-label="旅途明信片">
          <span class="crimson-wax" aria-hidden="true">山</span>
          <div class="card-stamp-mark"><span>${safe(latestCard?.place || '小屋')}</span><small>${latestCard ? date(latestCard.at) : ''}</small></div>
          <h3>${safe(cardTitle)}</h3>
          <p class="card-hand-body">${safe(cardBody)}</p>
          ${cardSource ? `<a class="card-zhihu-link" href="${safe(cardSource.url)}" target="_blank" rel="noopener">📖 知乎好文：${safe(cardSource.title)} ↗</a>` : ''}
          <div class="card-footer-actions">
            <span style="font-family:var(--hand);font-weight:700;color:#6E5638">—— 刘看山 寄</span>
            ${latestCard ? `<a class="frosted-pill" style="background:#EDF4FF;color:#1772F6;border-color:#C8DFFF;text-shadow:none" href="#mail/${safe(latestCard.id)}">展开整封信 ↗</a>` : ''}
          </div>
        </article>
      </div>
    </section>`;
}

function formatCitations(escapedText, sources = []) {
  return escapedText.replace(/\[(\d+)\]/g, (_full, num) => {
    const src = sources[Number(num) - 1];
    const tip = src ? `${safe(src.title)}${src.author ? ' — ' + safe(src.author) : ''}` : `参考资料 ${num}`;
    return `<span class="cite-ref" title="${tip}">${num}</span>`;
  });
}

function chatBubbleHtml(msg) {
  const labels = {
    sample:'知乎精选示例', hot:'知乎实时热榜', 'hot-stale':'知乎热榜缓存',
    zhida:'知乎直答 · 可信溯源', 'zhida-cached':'知乎直答 · 路演精选快照', search:'知乎站内搜索'
  };
  const sources = msg.sources || [];
  const textHtml = msg.role === 'assistant' ? formatCitations(safe(msg.text), sources) : safe(msg.text);
  return `<div class="open-msg ${msg.role === 'user' ? 'is-user' : ''}">
    <div class="open-bubble">
      ${labels[msg.kind] ? `<div class="reply-label">${icon('sparkle')} ${labels[msg.kind]}</div>` : ''}
      <div>${textHtml}</div>
      ${sources.length ? `<ul class="reply-sources">${sources.map((item, idx) => `<li>
        <a href="${safe(item.url)}" target="_blank" rel="noopener">
          <span class="source-index">${item.rank || idx + 1}</span>
          <span>${safe(item.title)}${item.author ? ` · ${safe(item.author)}` : ''}</span>
        </a>
      </li>`).join('')}</ul>` : ''}
    </div>
  </div>`;
}

function sectionChat() {
  return `
    <section id="sec-chat" class="pano-section sec-chat" data-section="chat" aria-label="跟看山说说话">
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap">
        <div>
          <h2 class="melted-title">跟看山说说话</h2>
          <p class="melted-sub">${state.capabilities.liveSearch ? '已连通实时知乎搜索与直答 · 句句有真实出处' : '日常陪伴闲聊与知乎精选问答'}</p>
        </div>
        ${messages.length ? `<button type="button" class="frosted-pill" data-act="clear-chat" ${messagePending ? 'disabled' : ''}>清空对话</button>` : ''}
      </div>
      <div class="chat-meadow-stage">
        <div class="chat-pet-figure">${photo(POSES.returned, '', '捧着信封的刘看山')}</div>
        <div class="chat-stream-open">
          <div class="chat-bubbles-scroll" aria-live="polite">
            <div class="open-msg">
              <div class="open-bubble">${away(state) ? '我在旅途路上收到你的传信啦！想聊两句日常，还是让我去知乎帮你查资料？' : '草地上的风好舒服呀！想聊两句，还是直接问我知乎上的问题？'}</div>
            </div>
            ${messages.map(chatBubbleHtml).join('')}
            ${messagePending ? `<div class="open-msg"><div class="open-bubble" style="color:#1772F6;font-weight:650">看山正在翻阅知乎回答并整理笔记…</div></div>` : ''}
            ${chatIssue ? `<div class="open-msg"><div class="open-bubble">${safe(chatIssue)} <button type="button" class="frosted-pill" style="color:#1772F6;background:#EDF4FF;text-shadow:none" data-act="retry-chat">重试</button></div></div>` : ''}
          </div>
          <div class="frosted-pills" style="justify-content:flex-start">
            ${STARTER_QUESTIONS.map(({text, mode}) =>
              `<button type="button" class="frosted-pill" data-act="suggestion" data-value="${safe(text)}" data-mode="${mode}" ${messagePending ? 'disabled' : ''}>${safe(text)}</button>`
            ).join('')}
          </div>
          <form id="chat-form" class="capsule-composer">
            <label class="sr-only" for="chat-input">给看山说句话</label>
            <input id="chat-input" maxlength="500" placeholder="给看山说句话，或直接问知乎…" autocomplete="off" value="${safe(chatDraft)}">
            <button type="submit" class="capsule-send" ${messagePending ? 'disabled' : ''}>发送</button>
          </form>
        </div>
      </div>
    </section>`;
}

function cardArtwork(card) {
  if (card.kind === 'welcome') return ROOM;
  const topic = Object.keys(DESTINATIONS).find(k => DESTINATIONS[k].place === card.place);
  return travelArtwork(topic);
}

function renderHotPopover() {
  if (!hotOpen) return '';
  const feed = state.capabilities.zhihuHot ? hotFeed : HOT_PREVIEW;
  const items = feed?.items.slice(0, 5) || [];
  const detail = feed?.status === 'sample' ? '知乎精选风向标' : feed?.updatedAt ? `${clock(feed.updatedAt)} 更新` : '精选热榜';
  return `<div class="hot-backdrop" data-act="close-hot" aria-hidden="true"></div>
  <aside class="hot-popover" aria-label="看山热榜浮层">
    <div class="hot-popover-head">
      <span class="hot-badge">${icon('trend')} 看山热榜 · ${detail}</span>
      <button type="button" class="close-circle" style="width:28px;height:28px;font-size:16px" data-act="toggle-hot" aria-label="收起热榜">×</button>
    </div>
    <ol class="hot-stories">${items.map((item, idx) => `<li>
      <div class="hot-item-row">
        <span class="hot-index">${item.rank || idx + 1}</span>
        <a class="hot-item-link" href="${safe(item.url)}" target="_blank" rel="noopener">${safe(item.title)}</a>
        <button type="button" class="hot-quick-ask" data-act="quick-hot" data-value="${safe(item.title)}">速读</button>
      </div>
    </li>`).join('')}</ol>
    <button type="button" class="button outlined small" style="width:100%" data-act="ask-hot">${icon('sparkle')}<span>问看山今天大家都在聊什么</span></button>
  </aside>`;
}

function renderModalSheet() {
  if (!activeDrawer) return '';
  if (activeDrawer === 'mail') {
    const card = activeMailId ? state.postcards.find(i => i.id === activeMailId) : null;
    if (card) {
      const inTransit = away(state) && state.trip.id === card.id && isZhihuArticle(card.source);
      return `<div class="drawer-backdrop" data-act="backdrop-close">
        <div class="drawer-sheet" role="dialog" aria-label="拆开明信片">
          <div class="drawer-head">
            <h2>✉ 拆开一封信</h2>
            <div style="display:flex;gap:8px"><a class="button outlined small" href="#mail">返回信箱列表</a><button type="button" class="close-circle" data-act="close-drawer">×</button></div>
          </div>
          <article class="postcard">
            <div class="postcard-image">${photo(cardArtwork(card), '', '')}<span>📍 寄自 · ${safe(card.place)}</span></div>
            <div class="postcard-copy">
              <div class="postmark"><span>看山寄</span><small>${date(card.at)}</small></div>
              <h3 style="font-size:23px;padding-right:64px">${safe(card.title)}</h3>
              <p class="letter-body">${safe(card.body)}</p>
              <p class="sign">刘看山</p>
              ${!inTransit && card.source ? `<a class="source" href="${safe(card.source.url)}" target="_blank" rel="noopener"><small style="color:#1772F6;font-weight:700">知乎随信原文</small><b>${safe(card.source.title)}</b>${icon('external')}</a>` : ''}
              <button type="button" class="button outlined small" data-act="save" data-value="${card.id}">${icon('star')}<span>${card.saved ? '已珍藏进手账' : '收藏这张明信片'}</span></button>
            </div>
          </article>
        </div>
      </div>`;
    }
    const cards = state.postcards.filter(i => filter === 'all' || (filter === 'saved' ? i.saved : !i.read));
    return `<div class="drawer-backdrop" data-act="backdrop-close">
      <div class="drawer-sheet" role="dialog" aria-label="看山的信箱">
        <div class="drawer-head"><h2>看山的信箱</h2><button type="button" class="close-circle" data-act="close-drawer">×</button></div>
        <div class="segments">${Object.entries({all:'全部来信', unread:'未拆火漆', saved:'手账珍藏'}).map(([k, v]) =>
          `<button type="button" data-act="filter" data-value="${k}" aria-pressed="${filter === k}">${v}${k === 'unread' && unread(state) ? ` <i class="count">${unread(state)}</i>` : ''}</button>`
        ).join('')}</div>
        <div class="mail-list">${cards.length ? cards.map(item => `
          <a class="mail-item ${item.read ? '' : 'is-unread'}" href="#mail/${item.id}">
            <span class="mail-thumb">${photo(cardArtwork(item), '', '')}</span>
            <span class="mail-item-title"><small>${safe(item.place)} · ${date(item.at)}</small><strong>${safe(item.title)}</strong><span>${safe(item.body)}</span></span>
            ${item.read ? '' : '<span class="wax-seal">● 火漆未拆</span>'}${icon('chevron')}
          </a>`).join('') : '<p style="padding:32px;text-align:center;color:#6E7D92">暂时没有符合筛选条件的明信片</p>'}</div>
      </div>
    </div>`;
  }

  if (activeDrawer === 'device') {
    const act = animation(state, now());
    const sceneImg = away(state) ? (travelArtwork(state.trip?.topic) || TRAIL) : ROOM;
    return `<div class="drawer-backdrop" data-act="backdrop-close">
      <div class="drawer-sheet" role="dialog" aria-label="实体桌面伴侣屏预览">
        <div class="drawer-head"><h2>🖥 实体桌面伴侣屏 · 三端同频预览</h2><button type="button" class="close-circle" data-act="close-drawer">×</button></div>
        <div class="device-layout">
          <div class="device-case">
            <div class="device-bezel">
              <div class="screen">
                ${photo(sceneImg, 'scene-bg', '')}
                ${away(state) ? '' : `<div class="pet-spot">${photo(POSES[act] || POSES.idle, '', '')}</div>`}
                <div class="screen-label"><span>${names[act]}</span>${activeFocus(state) ? `<strong data-clock>${countdown(displayedSeconds())}</strong>` : ''}</div>
              </div>
            </div>
            <div class="device-chin"><span class="device-led"><i></i>KANSHAN BUDDY · SYNC</span><span>ESP32 TERMINAL</span></div>
          </div>
          <div>
            <p style="color:#5B6B82;font-size:13.5px;margin-bottom:14px">${offline ? '离线版读取本地浏览器存档。' : '在 ESP32 彩屏工具页点 PAIR，然后到 Windows 桌宠的「设置 → 连接 ESP32」输入彩屏上的六位码。这里不生成配对码。'}</p>
            <div id="esp32-preview-status" role="status" style="margin-bottom:14px"></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
              <button type="button" class="button outlined small" data-act="touch" ${away(state) ? 'disabled' : ''}>摸摸看山</button>
              <button type="button" class="button outlined small" data-act="device-feed" ${away(state) ? 'disabled' : ''}>投喂点心</button>
              <button type="button" class="button primary small" data-act="${activeFocus(state) ? (state.focus.status === 'running' ? 'pause' : 'resume') : 'device-start'}">${activeFocus(state) ? (state.focus.status === 'running' ? '暂停专注' : '继续专注') : '发起 25 分专注'}</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  }

  return `<div class="drawer-backdrop" data-act="backdrop-close">
    <div class="drawer-sheet" style="max-width:680px" role="dialog" aria-label="小屋设置">
      <div class="drawer-head"><h2>⚙ 小屋设置</h2><button type="button" class="close-circle" data-act="close-drawer">×</button></div>
      <div class="settings-row"><div><b>自主旅行</b><p>看山在空闲时会自己背起小包出门散步。</p></div><input type="checkbox" id="auto" class="toggle" ${state.auto ? 'checked' : ''}></div>
      <div class="settings-row"><div><b>比赛路演演示模式</b><p>开启后支持 15 秒极速专注、24 秒完整旅行寄信闭环及知乎高保真快照兜底。</p></div><input type="checkbox" id="demo" class="toggle" ${state.demo ? 'checked' : ''}></div>
      <div class="settings-row"><div><b>知乎开放能力状态</b><p>知乎接口：${state.capabilities.liveSearch ? '实时热榜、搜索与直答已连接' : '精选样例态（右键桌面看山 → 设置填入 Access Secret 即可激活）'}</p></div></div>
      <div class="settings-row"><div><b>重置小屋存档</b><p>清空专注统计、食物柜、12 城印章与信箱记录，恢复初始状态。</p></div><button type="button" class="button outlined small danger" data-act="reset">重置小屋</button></div>
    </div>
  </div>`;
}

function renderDrawers(force = false) {
  if (!state || !drawersEl) return;
  const sig = [hotOpen, activeDrawer, activeMailId, filter, state.version, pairing?.code || '', hotFeed?.updatedAt || ''].join(':');
  if (!force && sig === drawerVersion) return;
  drawerVersion = sig;
  drawersEl.innerHTML = renderHotPopover() + renderModalSheet();
  renderTopbar();
}

function setupScrollSpy() {
  if (scrollSpySetup) return;
  const sections = root.querySelectorAll('[data-section]');
  if (!sections.length) return;
  scrollSpySetup = true;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio >= 0.42) {
        const id = entry.target.dataset.section;
        if (id && id !== activeSection) {
          activeSection = id;
          if (!activeDrawer) history.replaceState(null, '', '#' + id);
          renderTopbar();
        }
      }
    }
  }, { threshold: [0.45] });
  sections.forEach(sec => observer.observe(sec));
}

function renderCanvas(act) {
  const input = document.activeElement;
  const inputId = input?.id;
  const sel = inputId === 'chat-input' ? [input.selectionStart, input.selectionEnd] : null;
  const prevScroll = window.scrollY;

  root.innerHTML = sectionHome() + sectionFocus(act) + sectionTravel() + sectionChat();
  scrollSpySetup = false;
  setupScrollSpy();
  renderTopbar();
  renderDrawers();
  window.scrollTo(0, prevScroll);

  if (inputId) {
    const nextInput = document.getElementById(inputId);
    nextInput?.focus({ preventScroll: true });
    if (sel && nextInput) nextInput.setSelectionRange(...sel);
  }
  const chatScroll = root.querySelector('.chat-bubbles-scroll');
  if (chatScroll && messages.length) chatScroll.scrollTop = chatScroll.scrollHeight;
}

function tick(force) {
  if (!state) return;
  const act = animation(state, now());
  const sig = [state.version, act, disconnected, useQuickSeconds, duration, ambientMode, messages.length, messagePending, chatIssue, worldMeta.name].join('/');
  if (force || sig !== viewVersion) {
    viewVersion = sig;
    renderCanvas(act);
    renderDrawers(force);
  }
  const rem = displayedSeconds();
  const tot = Math.max(1, totalFocusSeconds());
  for (const el of document.querySelectorAll('[data-clock]')) el.textContent = countdown(rem);
  const ring = document.querySelector('[data-clock-ring]');
  const hand = document.querySelector('[data-clock-hand]');
  if (ring) {
    const ratio = activeFocus(state) ? Math.max(0, Math.min(1, rem / tot)) : 1;
    ring.style.strokeDashoffset = String((1 - ratio) * RING_CIRC);
    if (hand) hand.setAttribute('transform', `rotate(${((1 - ratio) * 360).toFixed(1)} 130 154)`);
  }
  if (away(state) && state.trip?.startAt && state.trip?.endAt) {
    const p = Math.max(0.05, Math.min(0.98, (now() - state.trip.startAt) / Math.max(1000, state.trip.endAt - state.trip.startAt)));
    const dot = document.querySelector('[data-trip-dot]');
    if (dot) {
      dot.setAttribute('cx', (14 + p * 290).toFixed(1));
      dot.setAttribute('cy', (34 - Math.sin(p * Math.PI) * 14).toFixed(1));
    }
  }
}

async function submitChat(text, preferredMode, retry = false) {
  if (!text || messagePending) return;
  const mode = chatMode(text, preferredMode);
  if (!retry) messages = [...messages, { role: 'user', text, mode }].slice(-20);
  chatDraft = '';
  chatIssue = '';
  messagePending = true;
  tick(true);
  try {
    const context = mode === 'chat' ? messages : messages.slice(-1);
    const result = await chat(context.map(({role, text}) => ({role, text})), mode);
    messages.push({ role: 'assistant', ...result });
  } catch (error) {
    chatIssue = error.message;
  } finally {
    messagePending = false;
    tick(true);
  }
}

document.addEventListener('click', event => {
  const navLink = event.target.closest('[data-nav]');
  if (navLink) {
    event.preventDefault();
    hotOpen = false;
    if (activeDrawer) closeDrawer();
    const targetSec = navLink.dataset.nav;
    history.replaceState(null, '', '#' + targetSec);
    scrollToSection(targetSec, true);
    renderDrawers(true);
    return;
  }

  if (hotOpen && !event.target.closest('.hot-popover') && !event.target.closest('[data-act="toggle-hot"]')) {
    hotOpen = false;
    renderDrawers(true);
  }

  const control = event.target.closest('[data-act]');
  if (!control || control.disabled) return;
  const { act, value } = control.dataset;

  if (act === 'backdrop-close' && event.target !== control) return;
  if (act === 'backdrop-close' || act === 'close-drawer') { closeDrawer(); return; }
  if (act === 'close-hot') { hotOpen = false; renderDrawers(true); return; }
  if (act === 'toggle-hot') { hotOpen = !hotOpen; if (hotOpen) refreshHot(); renderDrawers(true); return; }
  if (act === 'scroll-to') { scrollToSection(value, true); return; }
  if (act === 'preview-city') {
    const info = TRAVEL_CITIES[value];
    document.getElementById('cottage-world')?.contentWindow?.postMessage({ type: 'kanshan-select-world', key: value }, '*');
    if (info) toast(`已切换背景预览「${info.place} · ${STAMP_TAGS[value] || info.fragment}」`);
    return;
  }
  if (act === 'touch') {
    document.getElementById('cottage-world')?.contentWindow?.postMessage({ type: 'kanshan-touch' }, '*');
    return action('touch');
  }

  const simple = { pause: 'pause', resume: 'resume', depart: 'depart', 'retry-post': 'retry-post' };
  if (simple[act]) return action(simple[act]);

  switch (act) {
    case 'reload': return refresh();
    case 'demo-15s': useQuickSeconds = true; customMinutes = ''; return tick(true);
    case 'duration': useQuickSeconds = false; duration = Number(value); customMinutes = ''; return tick(true);
    case 'start':
      if (useQuickSeconds && state.demo) return action('start', { seconds: 15 }, '已开启 15 秒伴读体验！');
      return action('start', { minutes: customMinutes || duration });
    case 'device-start': return action('start', { minutes: 25 });
    case 'device-feed': return action('feed', {}, '已投喂一份点心！');
    case 'ambient': setAmbientSound(value); return tick(true);
    case 'cancel': if (confirm('提前结束这段专注？这次不会获得小鱼干。')) action('cancel'); return;
    case 'pack': return action('pack', { food: value, method: 'add' });
    case 'remove': return action('pack', { food: value, method: 'remove' });
    case 'claim': return action('claim', { id: value }, '伴手礼已收进食物柜！');
    case 'filter': filter = value; return renderDrawers(true);
    case 'save': return action('save', { id: value, saved: !state.postcards.find(i => i.id === value)?.saved });
    case 'reset':
      if (confirm('清除这间小屋的专注、行囊、集章册、信箱和设置？')) {
        pairing = null; if (!messagePending) messages = [];
        action('reset', {}, '小屋已重置。');
      }
      return;
    case 'clear-chat': if (!messagePending) { messages = []; chatIssue = ''; tick(true); } return;
    case 'ask-hot':
      hotOpen = false; renderDrawers(true);
      scrollToSection('chat', true);
      return submitChat(HOT_QUESTION, 'hot');
    case 'quick-hot':
      hotOpen = false; renderDrawers(true);
      scrollToSection('chat', true);
      return submitChat(`知乎上大家是怎么讨论「${value}」的？帮我简要梳理一下`, 'zhihu');
    case 'suggestion': return submitChat(value, control.dataset.mode);
    case 'retry-chat': return submitChat(messages.at(-1)?.text, messages.at(-1)?.mode, true);
    case 'pair': return pair().then(v => { pairing = v; renderDrawers(true); }).catch(err => toast(err.message));
  }
});

document.addEventListener('input', event => {
  if (event.target.id === 'chat-input') chatDraft = event.target.value;
  if (event.target.id === 'custom-minutes') {
    useQuickSeconds = false;
    customMinutes = event.target.value;
    tick();
  }
});

document.addEventListener('change', event => {
  const { target } = event;
  if (['auto', 'demo'].includes(target.id)) {
    if (target.id === 'demo' && !target.checked) {
      useQuickSeconds = false;
      if (duration === 1) duration = 25;
    }
    action('settings', { [target.id]: target.checked });
  }
});

document.addEventListener('submit', event => {
  if (event.target.id !== 'chat-form') return;
  event.preventDefault();
  submitChat(chatDraft.trim(), 'zhihu');
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (hotOpen) { hotOpen = false; renderDrawers(true); }
    else if (activeDrawer) closeDrawer();
  }
});

let lastScrolledState = false;
function syncScrollBackdrop(forceScrolled) {
  const y = window.scrollY || document.documentElement.scrollTop || 0;
  const scrolled = typeof forceScrolled === 'boolean' ? (forceScrolled || y > window.innerHeight * 0.14) : (y > window.innerHeight * 0.14);
  if (scrolled !== lastScrolledState) {
    lastScrolledState = scrolled;
    document.body.classList.toggle('is-scrolled', scrolled);
    document.getElementById('cottage-world')?.contentWindow?.postMessage({ type: 'kanshan-scroll', scrolled }, '*');
  }
}
window.addEventListener('scroll', () => syncScrollBackdrop(), { passive: true });

window.addEventListener('hashchange', () => syncHashRoute(true));
window.addEventListener('storage', () => { if (offline) refresh(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

function syncWorld() {
  const frame = document.getElementById('cottage-world');
  if (frame && state) {
    frame.contentWindow?.postMessage({
      type: 'kanshan-state',
      location: state.location,
      focus: state.focus,
      inventory: state.inventory,
      bag: state.bag,
      care: state.care
    }, '*');
  }
}

addEventListener('message', event => {
  const frame = document.getElementById('cottage-world');
  if (!frame || event.source !== frame.contentWindow) return;
  const data = event.data;
  if (data?.type === 'kanshan-ready') {
    syncWorld();
    frame.contentWindow?.postMessage({ type: 'kanshan-scroll', scrolled: lastScrolledState }, '*');
  }
  if (data?.type === 'kanshan-wheel' && Number.isFinite(data.dy)) {
    window.scrollBy({ top: data.dy, behavior: 'auto' });
  }
  if (data?.type === 'kanshan-world-info') {
    worldMeta = { name: data.name || '草原', sub: data.sub || '', night: Boolean(data.night) };
    document.body.dataset.night = worldMeta.night ? '1' : '0';
  }
  if (data?.type === 'kanshan-scene-overlay') {
    document.body.classList.toggle('has-scene-dialog', Boolean(data.dialogOpen));
    document.body.classList.toggle('has-travel-card', Boolean(data.cardOpen));
  }
  if (data?.type === 'kanshan-navigate' && ['settings', 'travel', 'chat', 'focus', 'device'].includes(data.route)) {
    location.hash = data.route;
  }
  if (data?.type === 'kanshan-pat') action('touch');
  if (data?.type === 'kanshan-feed' && typeof data.food === 'string') {
    action('feed', { food: data.food }, `看山吃掉了${FOOD[data.food] || '点心'}，心情与亲密度提升啦！`);
  }
  if (data?.type === 'kanshan-question' && typeof data.text === 'string' && data.text.trim()) {
    scrollToSection('chat', true);
    void submitChat(data.text.slice(0, 300), 'zhihu');
  }
});

await refresh();
syncHashRoute(false);
setInterval(refresh, 1500);
setInterval(tick, 250);

async function updateEsp32Preview() {
  const panel = document.getElementById('esp32-preview-status');
  if (!panel) return;
  let text = '请在 Windows 桌宠设置中连接 ESP32。';
  try {
    const status = await globalThis.kanshanEsp32?.status();
    if (status?.online) {
      const stats = status.stats ?? {};
      const value = key => Number.isFinite(stats[key]) ? stats[key] : '—';
      const seconds = stats.remaining;
      const timer = seconds > 0 ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : '未计时';
      text = '已连接 · ' + status.ip + '\n实体彩屏：饱食 ' + value('hunger') +
        ' · 心情 ' + value('happiness') + ' · 亲密 ' + value('bond') + ' · ' + timer;
    } else if (status?.ip) {
      text = '正在重连 · ' + status.ip;
    } else if (globalThis.kanshanEsp32) {
      text = 'ESP32 未连接';
    }
  } catch {
    text = '暂时无法读取设备状态';
  }
  if (panel.isConnected && panel.textContent !== text) {
    panel.style.whiteSpace = 'pre-line';
    panel.textContent = text;
  }
}

setInterval(() => void updateEsp32Preview(), 1000);