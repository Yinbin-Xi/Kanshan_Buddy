const { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, shell, Tray, safeStorage, dialog, globalShortcut, clipboard } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createTransport } = require('./transport.cjs');
const { sizes, fitWindow, dragWindow, cursorHits } = require('./desktop-layout.cjs');
const { validZhihuUrl } = require('./ui/core.js');
const fixture = require('./fixtures/reaction.json');
const { createCottage } = require('./cottage.cjs');
let cottage;
async function openCottage(route = 'home') {
  try { await cottage.open(route); }
  catch (error) { dialog.showErrorBox('小屋暂时没有打开', error.message); }
}

const page = path.join(__dirname, 'ui', 'index.html');
const permittedPage = pathToFileURL(page).href;
const smoke = process.argv.includes('--smoke');
if (process.env.KANSHAN_TEST_PROFILE) app.setPath('userData', process.env.KANSHAN_TEST_PROFILE);
if (smoke) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-smoke-'));
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}
let pet;
let tray;
let pinned = true;
let quitting = false;
let connectionId = '';
let muted = false;
let clipWatchEnabled = true;
let clipTimer;
let lastClipText = '';
let stageSide = 'right';
let windowMode = 'pet';
let dragging;
let inputRegions = [];
let passingThrough = false;
let pointerTimer;
let displayState = { mode: 'local', session: '', detail: '本地模式' };

function push(name, data) {
  if (pet && !pet.isDestroyed()) pet.webContents.send('companion:' + name, data);
}

const backend = createTransport({
  onState(state) { displayState = state; push('state', state); },
  onEvent: (event) => push('event', event)
});

function setMute(value) {
  muted = Boolean(value);
  push('command', { type: 'mute', value: muted });
}

function setPin(value) {
  pinned = Boolean(value);
  pet.setAlwaysOnTop(pinned);
  push('command', { type: 'pin', value: pinned });
}

function setClipWatch(value) {
  clipWatchEnabled = Boolean(value);
  push('command', { type: 'clip-watch', value: clipWatchEnabled });
  return clipWatchEnabled;
}

function openPet() {
  if (!pet || pet.isDestroyed()) return;
  pet.showInactive();
}

function fit(mode) {
  if (!pet || pet.isDestroyed()) return;
  const current = pet.getBounds();
  const { workArea } = screen.getDisplayMatching(current);
  const target = fitWindow(mode, current, workArea, stageSide);
  if (!target) return;
  windowMode = mode;
  stageSide = target.stageSide;
  pet.setBounds(target.bounds);
  return stageSide;
}

function refreshPointerInput() {
  if (!pet || pet.isDestroyed() || !pet.isVisible()) return;
  const passthrough = !dragging && !cursorHits(screen.getCursorScreenPoint(), pet.getContentBounds(), inputRegions);
  if (passthrough === passingThrough) return;
  passingThrough = passthrough;
  pet.setIgnoreMouseEvents(passthrough, { forward: true });
}

function movePet(input) {
  if (input?.phase === 'end') {
    dragging = undefined;
    refreshPointerInput();
    if (!smoke && windowMode === 'pet' && pet && !pet.isDestroyed()) {
      const b = pet.getBounds();
      const { workArea } = screen.getDisplayMatching(b);
      const side = b.x <= workArea.x + 14 ? 'left' : (b.x + b.width >= workArea.x + workArea.width - 14 ? 'right' : '');
      push('command', { type: 'edge-dock', side });
    }
    return;
  }
  if (!Number.isFinite(input?.x) || !Number.isFinite(input.y)) return;
  const point = { x: Math.round(input.x), y: Math.round(input.y) };
  if (input.phase === 'start') {
    dragging = { point, bounds: pet.getBounds() };
    refreshPointerInput();
  } else if (input.phase === 'move' && dragging) {
    const { workArea } = screen.getDisplayNearestPoint(point);
    const [modeWidth, modeHeight] = sizes[windowMode];
    const width = Math.min(modeWidth, workArea.width);
    const height = Math.min(modeHeight, workArea.height);
    const next = dragWindow({ ...dragging.bounds, width, height }, dragging.point, point, workArea);
    // Keep the logical size fixed across Windows' DPI conversions.
    pet.setBounds({ ...next, width, height });
  }
}

function trayMenu() {
  return Menu.buildFromTemplate([
    { label: '回小屋', click: () => void openCottage() },
    { label: '看路上见闻', click: () => void openCottage('travel') },
    { label: '显示桌宠', click: openPet },
    { label: '打开对话 (Alt+K)', click: () => { openPet(); pet?.focus(); push('command', { type: 'chat' }); } },
    { label: '调整桌宠大小', click: () => { openPet(); push('command', { type: 'size' }); } },
    { label: '联调设置', click: () => { openPet(); push('command', { type: 'settings' }); } },
    { type: 'separator' },
    { label: '桌宠置顶', type: 'checkbox', checked: pinned, click: ({ checked }) => setPin(checked) },
    { label: '静音', type: 'checkbox', checked: muted, click: ({ checked }) => setMute(checked) },
    { label: '剪贴板知乎伴读', type: 'checkbox', checked: clipWatchEnabled, click: ({ checked }) => setClipWatch(checked) },
    { label: '暂时隐藏', click: () => pet.hide() },
    { type: 'separator' },
    { label: '注入联调示例', click: () => { openPet(); push('command', { type: 'sample' }); } },
    { label: '退出看山桌宠', click: () => app.quit() }
  ]);
}

function bind(name, handler) {
  ipcMain.handle('companion:' + name, (event, input) => {
    if (!pet || pet.isDestroyed() || event.sender !== pet.webContents || event.senderFrame?.url !== permittedPage) return null;
    return handler(input);
  });
}

let esp32;
function setupIpc() {
  esp32 = require('./esp32.cjs')(path.join(app.getPath('userData'), 'esp32-ip.txt'), () => cottage);
  bind('esp32-pair', input => esp32.pair(input));
  bind('esp32-status', () => esp32.status());
  ipcMain.handle('cottage:esp32-status', event =>
    cottage?.ownsFrame(event) ? esp32.status() : null);
  bind('bootstrap', () => ({ state: displayState, muted, pinned, clipWatch: clipWatchEnabled, fixture, cottage: true }));
  bind('open-cottage', route => openCottage(route));
  bind('cottage-action', async input => {
    try {
      if (!['touch', 'feed', 'start', 'pause', 'resume', 'cancel'].includes(input?.type)) return {ok:false};
      await cottage.action(input.type, input.data);
      return {ok:true};
    } catch (error) { return {ok:false,message:error.message}; }
  });
  bind('configure-zhihu', input => cottage.configure(input).catch(error => ({ok:false,message:error.message})));
  bind('mode', fit);
  bind('drag', movePet);
  bind('input-regions', (input) => {
    if (!Array.isArray(input)) return;
    inputRegions = input.slice(0, 32).filter(rect => rect &&
      [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0);
    refreshPointerInput();
  });
  bind('mute', setMute);
  bind('pin', setPin);
  bind('clip-watch', setClipWatch);
  bind('hide', () => pet.hide());
  bind('quit', () => app.quit());
  bind('connect', (input) => {
    const result = backend.connect(input || {});
    if (result.ok) connectionId = String(input.session || '').trim();
    return result;
  });
  bind('disconnect', () => { connectionId = ''; backend.disconnect(); });
  bind('action', (input) => {
    if (!input || typeof input.request_id !== 'string' || !['focus.start', 'pet.react'].includes(input.type)) return { ok: false };
    return backend.action({ request_id: input.request_id, type: input.type, payload: input.payload });
  });
  bind('dialogue', (input) => !connectionId && typeof input?.text === 'string'
    ? cottage.dialogue(input.text.slice(0,300)).catch(error => ({ok:false,message:error.message}))
    : typeof input?.text === 'string' && typeof input.turn_id === 'string'
    ? backend.dialogue({ turn_id: input.turn_id, text: input.text.slice(0, 300) }) : { ok: false });
  bind('report', (input) => {
    if (input?.type === 'device.ack') backend.report(input.type, input.payload);
    if (input?.type === 'focus.done' && input.session === connectionId) backend.report(input.type, input.payload);
  });
  bind('open-card', (value) => { if (validZhihuUrl(value)) return shell.openExternal(value); });
}

async function createWindow() {
  const [width, height] = sizes.pet;
  const { workArea } = screen.getPrimaryDisplay();
  pet = new BrowserWindow({
    width, height, x: workArea.x + workArea.width - width - 16, y: workArea.y + workArea.height - height - 12,
    show: false, frame: false, transparent: true, backgroundColor: '#00000000', resizable: false,
    alwaysOnTop: pinned, skipTaskbar: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false,
      sandbox: true, backgroundThrottling: false, offscreen: smoke, autoplayPolicy: 'no-user-gesture-required' }
  });
  if (smoke) pet.webContents.setFrameRate(60);
  pet.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  pet.webContents.on('will-navigate', (event) => event.preventDefault());
  pet.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  pet.on('close', (event) => { if (!quitting && !smoke) { event.preventDefault(); pet.hide(); } });
  pet.on('blur', () => push('command', { type: 'dismiss-menu' }));
  pet.on('show', () => {
    refreshPointerInput();
    clearInterval(pointerTimer);
    pointerTimer = setInterval(refreshPointerInput, 36);
  });
  pet.on('hide', () => { clearInterval(pointerTimer); dragging = undefined; });
  pet.on('closed', () => clearInterval(pointerTimer));
  await pet.loadFile(page);
  if (smoke) return;
  const icon = nativeImage.createFromPath(path.join(__dirname, 'ui', 'assets', 'front-atlas.png'))
    .crop({ x: 130, y: 34, width: 370, height: 570 }).resize({ width: 24 });
  tray = new Tray(icon);
  tray.setToolTip('看山桌宠 · 刘看山');
  tray.on('click', openPet);
  tray.on('right-click', () => tray.popUpContextMenu(trayMenu()));
  openPet();
}

async function smokeCheck() {
  const idlePainted = await pet.webContents.executeJavaScript(`(async () => {
    await window.desktopReady;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const sprite = document.querySelector('#sprite');
    return sprite.getContext('2d').getImageData(sprite.width / 2, sprite.height / 2, 1, 1).data[3] > 185;
  })()`);
  if (!idlePainted) throw new Error('The idle pose is missing from the rendered canvas.');
  const initial = pet.getBounds();
  await pet.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const centerOfPet = { x: initial.x + 116, y: initial.y + 151 };
  if (inputRegions.length < 2 || !cursorHits(centerOfPet, initial, inputRegions) ||
    cursorHits({ x: initial.x + 3, y: initial.y + 3 }, initial, inputRegions)) {
    throw new Error('The desktop hit regions included the transparent margins or missed the pet.');
  }
  const pointer = { x: initial.x + 100, y: initial.y + 120 };
  async function sendDrag(phase, x) {
    const detail = JSON.stringify({ phase, x, y: pointer.y });
    await pet.webContents.executeJavaScript('window.companion.drag(' + detail + ')');
  }
  await sendDrag('start', pointer.x);
  await sendDrag('move', pointer.x - 36);
  if (Math.abs(pet.getBounds().x - (initial.x - 36)) > 2) throw new Error('Native drag did not move the window.');
  const firstDrag = pet.getBounds();
  for (let step = 0; step < 28; step++) await sendDrag('move', pointer.x - 36 - step % 4);
  const sustainedDrag = pet.getBounds();
  if (Math.abs(sustainedDrag.width - firstDrag.width) > 2 || Math.abs(sustainedDrag.height - firstDrag.height) > 2) {
    throw new Error('Dragging changes the window size: ' + JSON.stringify({ firstDrag, sustainedDrag }));
  }
  await sendDrag('move', pointer.x);
  await sendDrag('end', pointer.x);
  const afterDrag = pet.getBounds();
  if (process.env.COMPANION_SMOKE_SCREENSHOT) {
    const capture = await pet.webContents.capturePage();
    fs.writeFileSync(process.env.COMPANION_SMOKE_SCREENSHOT, capture.toPNG());
  }
  const result = await pet.webContents.executeJavaScript(
    `(async () => {
      const q = (value) => document.querySelector(value);
      const b = document.body;
      const sprite = q('#sprite');
      const idlePixels = sprite.toDataURL();
      const controlsAtRest = getComputedStyle(q('.base-actions')).opacity;
      q('#mute').click();
      const selected = [];
      for (let i = 0; i < 5; i++) { q('#mascot').click(); selected.push(b.dataset.pose); }
      const loaded = q('#sprite').dataset.ready;
      q('#pet-menu-toggle').click();
      const customMenu = !q('#menu-panel').hidden && b.dataset.mode === 'menu';
      const narrow = q('#menu-panel').getBoundingClientRect().width < 175;
      q('[data-tab="moods"]').click();
      const offered = Array.from(document.querySelectorAll('[data-expression]'));
      const expressions = offered.map(button => { button.click(); return b.dataset.pose; });
      q('[data-expression="surprise"]').click();
      const limit = performance.now() + 1450;
      while (sprite.dataset.renderedPose !== 'surprise' && performance.now() < limit) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      await new Promise(resolve => requestAnimationFrame(resolve));
      const expressionPainted = sprite.dataset.renderedPose === 'surprise' && sprite.toDataURL() !== idlePixels;
      return { selected, loaded, customMenu, narrow, expressions, controlsAtRest, expressionPainted };
    })()`
  );
  if (result.selected.join(',') !== 'nuzzle,wave,bounce,surprise,curious' || result.loaded !== 'true' ||
    !result.customMenu || !result.narrow || !result.expressionPainted || result.expressions.join(',') !== 'wave,bounce,surprise,comfort,curious,sleep' ||
    Number(result.controlsAtRest) !== 0 || !pet.isAlwaysOnTop()) throw new Error(JSON.stringify(result));
  const menuWindow = pet.getBounds();
  const anchorX = stageSide === 'left' ? menuWindow.x : menuWindow.x + menuWindow.width - sizes.pet[0];
  const originalX = afterDrag.x + afterDrag.width - sizes.pet[0];
  const verticalShift = menuWindow.y + menuWindow.height - afterDrag.y - afterDrag.height;
  // Windows quantizes transparent window coordinates through monitor DPI.
  if (menuWindow.height > afterDrag.height + 2 || Math.abs(anchorX - originalX) > 2 || Math.abs(verticalShift) > 2) {
    throw new Error('The side menu moved the actor or grew vertically: ' + JSON.stringify({ initial, afterDrag, menuWindow, stageSide }));
  }
  if (process.env.COMPANION_SMOKE_MENU_SCREENSHOT) {
    const capture = await pet.webContents.capturePage();
    fs.writeFileSync(process.env.COMPANION_SMOKE_MENU_SCREENSHOT, capture.toPNG());
  }
  await sendDrag('start', pointer.x);
  await sendDrag('move', pointer.x - 36);
  const firstMenuDrag = pet.getBounds();
  for (let step = 0; step < 14; step++) await sendDrag('move', pointer.x - 36 - step % 4);
  const sustainedMenuDrag = pet.getBounds();
  if (Math.abs(sustainedMenuDrag.width - firstMenuDrag.width) > 2 || Math.abs(sustainedMenuDrag.height - firstMenuDrag.height) > 2) {
    throw new Error('Dragging changes the menu size: ' + JSON.stringify({ firstMenuDrag, sustainedMenuDrag }));
  }
  await sendDrag('move', pointer.x);
  await sendDrag('end', pointer.x);
  const resizeCheck = await pet.webContents.executeJavaScript(`(async () => {
    const q = (selector) => document.querySelector(selector);
    const slider = q('#size-slider');
    const number = q('#size-value');
    const mascot = q('#mascot');
    const menu = q('#menu-panel');
    const fullWidth = mascot.getBoundingClientRect().width;
    const menuWidth = menu.getBoundingClientRect().width;
    const measure = (value) => Math.abs(mascot.getBoundingClientRect().width - fullWidth * value / 100) < .15 &&
      menu.getBoundingClientRect().width === menuWidth && slider.value === number.value;
    const scales = [40, 55, 82, 100].filter(value => {
      slider.value = String(value);
      slider.dispatchEvent(new Event('input'));
      return measure(value);
    });
    number.value = '64';
    number.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const typed = measure(64) && localStorage.getItem('pet-scale-percent') === '64';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { x, y, width, height } = mascot.getBoundingClientRect();
    return { scales, typed, center: { x: x + width / 2, y: y + height / 2 } };
  })()`);
  const beforeScaledDrag = pet.getBounds();
  const { center } = resizeCheck;
  if (resizeCheck.scales.join(',') !== '40,55,82,100' || !resizeCheck.typed ||
      !cursorHits({ x: beforeScaledDrag.x + center.x, y: beforeScaledDrag.y + center.y }, beforeScaledDrag, inputRegions)) {
    throw new Error('Pet scaling or its input regions failed: ' + JSON.stringify(resizeCheck));
  }
  await sendDrag('start', pointer.x);
  for (let step = 0; step < 28; step++) await sendDrag('move', pointer.x - 28 - step % 4);
  const scaledDrag = pet.getBounds();
  if (Math.abs(scaledDrag.width - beforeScaledDrag.width) > 2 || Math.abs(scaledDrag.height - beforeScaledDrag.height) > 2) {
    throw new Error('Dragging changes the window size after scaling: ' + JSON.stringify({ beforeScaledDrag, scaledDrag }));
  }
  await sendDrag('move', pointer.x);
  await sendDrag('end', pointer.x);
  await pet.webContents.loadFile(page);
  const persistedScale = await pet.webContents.executeJavaScript(`(async () => {
    await window.desktopReady;
    const slider = document.querySelector('#size-slider');
    const restored = slider.value === '64' && document.querySelector('#stage-scene').style.getPropertyValue('--pet-scale') === '0.64';
    slider.value = '100';
    slider.dispatchEvent(new Event('input'));
    document.querySelector('#pet-menu-toggle').click();
    return restored;
  })()`);
  if (!persistedScale) throw new Error('The saved pet size was not restored.');
  const focusCheck = await pet.webContents.executeJavaScript(`(async () => {
    const q = (selector) => document.querySelector(selector);
    const b = document.body;
    const runtimeErrors = [];
    window.addEventListener('error', event => runtimeErrors.push(event.message));
    async function waitFor(check, ms) {
      const until = performance.now() + ms;
      while (performance.now() < until) {
        if (check()) return true;
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      return false;
    }
    q('[data-tab="themes"]').click();
    const themePaints = new Set();
    const dockPaints = new Set();
    const dockIcons = new Set();
    const dockActive = new Set();
    const themes = [...document.querySelectorAll('[data-theme-choice]')];
    for (const button of themes) {
      button.click();
      if (b.dataset.theme !== button.dataset.themeChoice) continue;
      themePaints.add(getComputedStyle(q('.sand-surface')).backgroundImage);
      dockPaints.add(getComputedStyle(q('#base-controls')).backgroundImage);
      dockIcons.add(getComputedStyle(q('#pet-menu-toggle svg')).stroke);
      dockActive.add(getComputedStyle(q('#pet-menu-toggle')).backgroundColor);
    }
    themes[0].click();
    q('[data-tab="activity"]').click();
    q('#pet-sit').click();
    const sat = b.dataset.pose === 'seated' && getComputedStyle(q('#seat-cushion')).visibility === 'visible';
    q('#pet-sit').click();
    const stood = b.dataset.pose === 'idle' && getComputedStyle(q('#seat-cushion')).visibility === 'hidden';
    const gait = [];
    const sprite = q('#sprite');
    async function runTo(direction) {
      const frames = new Set();
      let air = false;
      const began = performance.now();
      function observe() {
        const rendered = sprite.dataset.renderedPose;
        if (rendered?.startsWith('run') && rendered === b.dataset.pose) frames.add(rendered);
        const translate = getComputedStyle(q('#mascot')).translate.split(' ');
        if (parseFloat(translate[1]) < -3 && b.dataset.face === (direction === -1 ? 'left' : 'front')) air = true;
      }
      const observer = new MutationObserver(observe);
      observer.observe(sprite, { attributes: true, attributeFilter: ['data-rendered-pose'] });
      observer.observe(q('#mascot'), { attributes: true, attributeFilter: ['style'] });
      q('#pet-base').click();
      const initialPose = b.dataset.pose;
      while (performance.now() - began < 1800 && b.dataset.pose !== 'idle') {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      observer.disconnect();
      gait.push({ initialPose, frames: [...frames], air, finalPose: b.dataset.pose,
        position: getComputedStyle(q('#mascot')).translate, elapsed: Math.round(performance.now() - began) });
      return air && b.dataset.pose === 'idle' && b.dataset.face === 'front' &&
        parseFloat(getComputedStyle(q('#mascot')).translate) === 43 * direction &&
        [...frames].join(',') === 'runStart,runPlant,runAir,runOtherPlant,runOtherAir,runBrake';
    }
    const ran = await runTo(1) && await runTo(-1);
    q('#pet-mail').click();
    const turned = b.dataset.pose === 'backA';
    const postcard = turned && await waitFor(() => b.dataset.pose === 'envelope' && !q('#card-shortcut').hidden && q('#card').textContent.includes('示例'), 3500);
    q('#card-shortcut').click();
    const chatVisible = !q('#chat-panel').hidden;
    q('#mute').click();
    q('#message').value = '不要开始专注十秒';
    q('#chat-form').requestSubmit();
    const declinedLocally = q('#mute').getAttribute('aria-pressed') === 'false' && q('#timer').hidden && q('#reply').textContent.includes('待一会儿');
    q('#mute').click();
    const audio = new Audio('assets/voice/focus_01.wav');
    const duration = await new Promise((resolve, reject) => {
      audio.addEventListener('loadedmetadata', () => resolve(audio.duration), { once: true });
      audio.addEventListener('error', () => reject(new Error('Offline voice could not be decoded')), { once: true });
    });
    q('#focus-demo').click();
    const started = q('#timer-readout').textContent === '00:10' && !q('#timer').hidden && q('#clock-find').hidden;
    q('#close-chat').click();
    return { chatVisible, declinedLocally, started, duration, themes: themePaints.size, dockPaints: dockPaints.size,
      dockIcons: dockIcons.size, dockActive: dockActive.size, sat, stood, ran, gait, postcard, runtimeErrors };
  })()`);
  if (!focusCheck.chatVisible || !focusCheck.declinedLocally || !focusCheck.started || focusCheck.duration < 1 ||
    focusCheck.themes !== 6 || focusCheck.dockPaints !== 6 || focusCheck.dockIcons !== 6 || focusCheck.dockActive !== 6 ||
    !focusCheck.sat || !focusCheck.stood || !focusCheck.ran || !focusCheck.postcard) throw new Error(JSON.stringify(focusCheck));
  if (process.env.COMPANION_SMOKE_FOCUS_SCREENSHOT) {
    await pet.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 800))');
    const capture = await pet.webContents.capturePage();
    fs.writeFileSync(process.env.COMPANION_SMOKE_FOCUS_SCREENSHOT, capture.toPNG());
  }
  const clockCheck = await pet.webContents.executeJavaScript(`(async () => {
    const timer = document.querySelector('#timer');
    const digits = document.querySelector('#timer-readout');
    const find = document.querySelector('#clock-find');
    let ticked = false;
    const end = performance.now() + 11500;
    while (performance.now() < end) {
      await new Promise(resolve => setTimeout(resolve, 80));
      if (!timer.hidden && !['00:00', '00:10'].includes(digits.textContent) &&
          parseFloat(timer.style.getPropertyValue('--clock-remaining')) < 100) ticked = true;
      if (timer.hidden || find.hidden || digits.textContent !== '00:00' || document.body.dataset.pose !== 'stretch') continue;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      find.click();
      return { ticked, finished: true, found: timer.hidden && document.body.dataset.pose === 'backA' };
    }
    return { ticked, finished: false };
  })()`);
  if (!clockCheck.ticked || !clockCheck.finished || !clockCheck.found) throw new Error(JSON.stringify(clockCheck));
  console.log(JSON.stringify({ firstDrag, sustainedDrag, firstMenuDrag, sustainedMenuDrag, beforeScaledDrag, scaledDrag, gait: focusCheck.gait }));
  console.log('Desktop smoke passed: fixed-size drag, 1–100% sizing and persistence, six running poses both ways, six coordinated stage and dock themes, cushion, postcard, and tomato countdown.');
}

if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', openPet);
  app.on('before-quit', () => { quitting = true; clearInterval(clipTimer); backend.disconnect(); cottage?.stop(); });
  app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch {} });
  app.whenReady().then(async () => {
    cottage = createCottage({ app, BrowserWindow, safeStorage, shell, onSnapshot: state => { if (!connectionId) push('cottage', state); } });
    setupIpc();
    esp32.restore();
    await createWindow();
    if (!smoke) {
      try {
        globalShortcut.register('Alt+K', () => {
          if (!pet || pet.isDestroyed()) return;
          if (!pet.isVisible()) openPet();
          pet.focus();
          push('command', { type: 'toggle-chat' });
        });
      } catch {}
      try { lastClipText = clipboard.readText().trim(); } catch {}
      clipTimer = setInterval(() => {
        if (!clipWatchEnabled || !pet || pet.isDestroyed() || !pet.isVisible()) return;
        let text = '';
        try { text = clipboard.readText().trim(); } catch { return; }
        if (!text || text === lastClipText) return;
        lastClipText = text;
        if (text.length < 2 || text.length > 36 || text.includes('\n')) return;
        if (!/[a-zA-Z\u4e00-\u9fa5]{2,}/.test(text)) return;
        if (/^(?:https?:|[a-f0-9]{32,}|[\d\s.,+-]+$|[A-Za-z]:\\|\/)/i.test(text)) return;
        push('command', { type: 'clip-hint', text });
      }, 1900);
      void cottage.boot().catch(error => push('cottage', {error:error.message}));
    }
    if (smoke) { await smokeCheck(); app.exit(0); }
  }).catch((error) => { console.error(error); app.exit(1); });
}
