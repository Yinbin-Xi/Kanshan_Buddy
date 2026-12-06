'use strict';

const api = window.companion;
const { classifyEvent, createFocusClock, createReceiptBook, interpret, isDrag, lines, lineVariants, runDestination, touchMotion } = window.CompanionCore;
const { drawKanshanGait } = window.KanshanGait;
const $ = (id) => document.getElementById(id);
const body = document.body;
const canvas = $('sprite');
const ctx = canvas.getContext('2d');
const previousFrame = document.createElement('canvas');
previousFrame.width = canvas.width;
previousFrame.height = canvas.height;
const previousContext = previousFrame.getContext('2d');
const focus = createFocusClock();

let cottageState;
let cottageLastTrip;
let cottageLastMail;
let linked = false;
const receipts = createReceiptBook();
const localTurns = createReceiptBook();

const poseBoxes = {
  idle: ['front', 106, 27, 415, 595, 317], wave: ['front', 730, 27, 418, 595, 928],
  bounce: ['front', 90, 645, 449, 597, 316], focus: ['front', 749, 646, 357, 596, 929],
  surprise: ['emotions', 143, 42, 380, 576, 333], comfort: ['emotions', 735, 84, 336, 523, 897],
  sleep: ['emotions', 161, 681, 340, 537, 334], curious: ['emotions', 700, 640, 354, 590, 895],
  runStart: ['run', 57, 153, 345, 407, 182], runPlant: ['run', 474, 139, 308, 421, 620],
  runAir: ['run', 881, 117, 301, 411, 1015], runOtherPlant: ['run', 71, 727, 297, 416, 212],
  runOtherAir: ['run', 480, 710, 288, 403, 621], runBrake: ['run', 862, 736, 311, 408, 1027],
  nuzzle: ['activity', 134, 648, 341, 565, 308], stretch: ['activity', 739, 648, 386, 565, 937],
  backA: ['mail', 113, 42, 403, 572, 314], backB: ['mail', 742, 42, 402, 572, 942],
  returnMail: ['mail', 108, 661, 419, 566, 304], envelope: ['mail', 765, 652, 351, 578, 941]
};
const poseOrder = { nod: 'focus', celebrate: 'bounce', quiet: 'idle', seated: 'comfort' };
const images = {};
const frames = {};
const poseSlices = {};

const response = {
  greet: ['wave', 'greet_01', 'greet'], tap: ['wave', 'tap_01', 'tap'], praise: ['bounce', 'praise_01', 'praise'], chat: ['wave', 'listen_01', 'listen']
};
const expressions = {
  wave: ['happy', lines.tap_01, 'tap_01'], bounce: ['happy', lines.praise_01, 'praise_01'],
  surprise: ['surprised', '咦？什么什么？', ''], comfort: ['comfort', lines.comfort_01, 'comfort_01'],
  curious: ['curious', '嗯？让我看看嘛～', ''], sleep: ['sleepy', '我先眯一小会儿，就一小会儿…', ''],
  nuzzle: ['happy', '', '']
};
const poseTime = { wave: 2850, bounce: 3300, surprise: 2400, comfort: 3350, curious: 2600, sleep: 5900, nuzzle: 1350, stretch: 3200, envelope: 3000, nod: 3000 };

function pickLine(name) {
  const ids = lineVariants?.[name];
  if (!ids || !ids.length) return null;
  const voice = ids[Math.floor(Math.random() * ids.length)];
  return { text: lines[voice], voice };
}

let state = { mode: 'local', session: '' };
let workingMode = 'pet';
let menuReturnMode = 'pet';
let settingsReturnMode = 'pet';
let petScale = 100;
let muted = false;
let pinned = true;
let clipWatch = true;
let spriteTimer;
let captionTimer;
let clipPillTimer;
let pendingClipQuery = '';
let typeTimer;
let currentAudio;
let pendingFocus;
let focusSession = '';
let clockOfferUntil = 0;
let fixture;
let samples = 0;
let cardUrl = '';
let paintedPose;
let paintedMirror = false;
let frameRequest;
let touches = 0;
let sitting = false;
let actorX = 0;
let actorLift = 0;
let movement;
let activeTrip;
let dragPress;
let dragFrame;
let suppressedClick;
let inputFrame;
let lastInputRegions = '';

const demoCard = { title: '知乎黑客松 S3 · 湾区共创季', url: 'https://hackathon-s3.event.zhihu.com/' };
const sprintPoses = ['runPlant', 'runAir', 'runOtherPlant', 'runOtherAir'];
const pointerTargets = [
  ['pet-base', 0, 0], ['base-controls', 0, 0], ['card-shortcut', 0, 0], ['clock-find', 0, 0], ['clip-pill', 0, 0],
  ['menu-panel', 0, 0], ['chat-panel', 0, 0], ['settings-panel', 0, 0]
];

// Compute 5 horizontal alpha-silhouette scanline bands for pixel-accurate click-through around ears/waist
function computePoseSlices(key, frameCanvas) {
  if (poseSlices[key]) return poseSlices[key];
  const w = frameCanvas.width, h = frameCanvas.height;
  const data = frameCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const bands = 5;
  const out = [];
  for (let b = 0; b < bands; b++) {
    const y0 = Math.floor(b * h / bands), y1 = Math.floor((b + 1) * h / bands);
    let minX = w, maxX = -1, minY = h, maxY = -1;
    for (let y = y0; y < y1; y += 2) {
      for (let x = 0; x < w; x += 2) {
        if (data[(y * w + x) * 4 + 3] > 60) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX >= minX && maxY >= minY) {
      out.push([minX / w, minY / h, (maxX - minX + 2) / w, (maxY - minY + 2) / h]);
    }
  }
  poseSlices[key] = out.length ? out : [[0.14, 0.06, 0.72, 0.9]];
  return poseSlices[key];
}

function queueInputRegions() {
  if (inputFrame !== undefined) return;
  inputFrame = requestAnimationFrame(() => {
    inputFrame = undefined;
    const regions = [];
    const mascotEl = $('mascot');
    if (getComputedStyle(mascotEl).visibility !== 'hidden') {
      const mRect = mascotEl.getBoundingClientRect();
      if (mRect.width > 4 && mRect.height > 4) {
        const key = paintedPose || 'idle';
        const slices = frames[key] ? computePoseSlices(key, frames[key]) : [[0.12, 0.04, 0.76, 0.92]];
        const mirror = paintedMirror;
        for (const [rx, ry, rw, rh] of slices) {
          const sx = mirror ? (1 - rx - rw) : rx;
          regions.push({
            x: Math.round(mRect.x + sx * mRect.width),
            y: Math.round(mRect.y + ry * mRect.height),
            width: Math.max(8, Math.round(rw * mRect.width)),
            height: Math.max(8, Math.round(rh * mRect.height))
          });
        }
      }
    }
    for (const [id, horizontal, vertical] of pointerTargets) {
      const element = $(id);
      if (!element || element.hidden) continue;
      const { x, y, width, height } = element.getBoundingClientRect();
      const padX = horizontal * petScale / 100;
      const padY = vertical * petScale / 100;
      if (width <= 2 * padX || height <= 2 * padY || getComputedStyle(element).visibility === 'hidden') continue;
      regions.push({
        x: Math.round(x + padX), y: Math.round(y + padY),
        width: Math.round(width - 2 * padX), height: Math.round(height - 2 * padY)
      });
    }
    const stamp = JSON.stringify(regions);
    if (stamp === lastInputRegions) return;
    lastInputRegions = stamp;
    void api.inputRegions(regions);
  });
}

function loadPicture(name, filename) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => { images[name] = image; resolve(); };
    image.onerror = reject;
    image.src = 'assets/' + filename;
  });
}

function clearAtlasSpecks(context, width, height) {
  const image = context.getImageData(0, 0, width, height);
  const count = width * height;
  const keep = new Uint8Array(count);
  const queue = new Int32Array(count);
  let length = 0;
  const alpha = (i) => image.data[4 * i + 3];
  function visit(pixel) {
    if (!keep[pixel] && alpha(pixel) >= 185) {
      keep[pixel] = 1;
      queue[length++] = pixel;
    }
  }
  visit(Math.floor(height * .53) * width + Math.floor(width / 2));
  if (!length) return;
  for (let i = 0; i < length; i++) {
    const pixel = queue[i];
    const x = pixel % width;
    if (x > 0) visit(pixel - 1);
    if (x + 1 < width) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel + width < count) visit(pixel + width);
  }
  for (let i = 0; i < count; i++) {
    if (!alpha(i) || keep[i]) continue;
    const x = i % width;
    if ((x > 0 && keep[i - 1]) || (x + 1 < width && keep[i + 1]) ||
      (i >= width && keep[i - width]) || (i + width < count && keep[i + width])) continue;
    image.data[4 * i + 3] = 0;
  }
  context.putImageData(image, 0, 0);
}

function frameFor(key) {
  if (frames[key]) return frames[key];
  const [file, x, y, w, h, axis] = poseBoxes[key] || poseBoxes.idle;
  const source = images[file];
  const frame = document.createElement('canvas');
  frame.width = canvas.width;
  frame.height = canvas.height;
  const context = frame.getContext('2d');
  const seated = key === 'comfort' || key === 'sleep';
  const scale = file === 'run' ? .81 : Math.min(357 / w, (seated ? 285 : 351) / h);
  const dh = Math.round(h * scale);
  const left = Math.round(canvas.width / 2 - (axis - x) * scale);
  context.drawImage(source, x, y, w, h, left, 362 - dh, Math.round(w * scale), dh);
  clearAtlasSpecks(context, frame.width, frame.height);
  frames[key] = frame;
  return frame;
}

function paint(pose, immediate = false) {
  if (!images.front || !images.emotions || !images.activity || !images.mail || !images.run) return;
  const key = poseOrder[pose] || pose;
  const mirror = body.dataset.face === 'left';
  if (key === paintedPose && mirror === paintedMirror) return;
  cancelAnimationFrame(frameRequest);
  previousContext.clearRect(0, 0, canvas.width, canvas.height);
  previousContext.drawImage(canvas, 0, 0);
  const useTransition = Boolean(paintedPose) && !immediate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  paintedPose = key;
  paintedMirror = mirror;
  const nextFrame = frameFor(key);
  const startedAt = performance.now();
  function frame(now) {
    const time = useTransition ? Math.min(1, (now - startedAt) / 145) : 1;
    const blend = time * time * (3 - 2 * time);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (blend < 1) {
      // Smooth source-over crossfade (prevents white body overexposure flash)
      ctx.globalAlpha = (1 - blend) * 0.85;
      ctx.drawImage(previousFrame, 0, 0);
    }
    ctx.globalAlpha = blend;
    ctx.save();
    if (mirror) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(nextFrame, 0, 0);
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (time < 1) frameRequest = requestAnimationFrame(frame);
    else {
      canvas.dataset.renderedPose = key;
      queueInputRegions();
    }
  }
  frame(startedAt);
  canvas.dataset.ready = 'true';
}

function setPose(pose, immediate = false) {
  if (body.dataset.pose === pose && !['idle', 'focus'].includes(pose)) {
    delete body.dataset.pose;
    void canvas.offsetWidth;
  }
  body.dataset.pose = pose;
  paint(pose, immediate);
}

function basePose() { return focus.current() ? 'focus' : sitting ? 'seated' : 'idle'; }

function positionActor(x, lift = 0) {
  actorX = x;
  actorLift = lift;
  const left = x.toFixed(1) + 'px';
  $('mascot').style.translate = left + ' ' + (-lift).toFixed(1) + 'px';
  $('contact-shadow').style.translate = $('seat-cushion').style.translate = left + ' 0';
  $('contact-shadow').style.scale = String(1 - lift * .025);
  queueInputRegions();
}

let movementTimer;

function scheduleMovement(stepFn) {
  let done = false;
  movement = requestAnimationFrame(now => {
    if (done) return;
    done = true;
    clearTimeout(movementTimer);
    movementTimer = undefined;
    stepFn(now);
  });
  movementTimer = setTimeout(() => {
    if (done) return;
    done = true;
    if (movement !== undefined) cancelAnimationFrame(movement);
    movement = undefined;
    stepFn(performance.now());
  }, 20);
}

function cancelMovement() {
  if (movement !== undefined) cancelAnimationFrame(movement);
  if (movementTimer !== undefined) clearTimeout(movementTimer);
  movement = undefined;
  movementTimer = undefined;
  body.dataset.face = 'front';
  if (actorLift) positionActor(actorX);
}

function walk({ to, poses, duration, profile = false, finish, sample }) {
  cancelMovement();
  clearTimeout(spriteTimer);
  const start = actorX;
  const startTime = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  body.dataset.face = profile && to < start ? 'left' : 'front';
  let currentPose;
  function step(now) {
    const elapsed = Math.min(duration, now - startTime);
    const progress = reduced ? 1 : elapsed / duration;
    if (progress >= 1) {
      positionActor(to);
      cancelMovement();
      finish();
      return;
    }
    const easing = progress * progress * (3 - 2 * progress);
    const { x, pose, lift } = sample ? sample(elapsed) : {
      x: start + (to - start) * easing,
      pose: poses[Math.floor(elapsed / 110) % poses.length]
    };
    positionActor(x, lift);
    if (pose && pose !== currentPose) {
      currentPose = pose;
      setPose(pose, progress > 0);
    }
    scheduleMovement(step);
  }
  step(startTime);
}

function shortRun(preferred = 0) {
  if (activeTrip) { caption('我去找见闻啦。'); return; }
  cancelMovement();
  cancelAnimationFrame(frameRequest);
  clearTimeout(spriteTimer);
  const start = actorX;
  const to = runDestination(start, preferred);
  const distance = to - start;
  const dir = Math.sign(distance) || 1;
  const setup = 168;
  const stride = 76;
  const cycles = Math.abs(distance) > 65 ? 2 : 1;
  const running = stride * sprintPoses.length * cycles;
  const braking = 160;
  const duration = setup + running + braking;
  const startTime = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  body.dataset.face = to < start ? 'left' : 'front';
  paintedPose = undefined;
  let currentMarker = '';
  let lastSprintStep = -1;

  function setMarker(marker) {
    if (marker === currentMarker) return;
    currentMarker = marker;
    body.dataset.pose = marker;
    canvas.dataset.renderedPose = marker;
  }

  function step(now) {
    const elapsed = Math.min(duration, now - startTime);
    if (reduced || (elapsed >= duration && currentMarker === 'runBrake')) {
      positionActor(to, 0);
      cancelMovement();
      setPose(basePose(), true);
      return;
    }
    if (elapsed < setup) {
      const p = elapsed / setup;
      const recoil = 4 * Math.sin(p * Math.PI) * dir;
      positionActor(start - recoil, 0);
      drawKanshanGait(ctx, canvas.width, canvas.height, { mode: 'prep', progress: p, facing: dir, now });
      setMarker('runStart');
    } else if (elapsed < setup + running) {
      const rt = elapsed - setup;
      const targetStep = Math.floor(rt / stride);
      if (lastSprintStep < targetStep) {
        lastSprintStep++;
      }
      const stepIdx = Math.max(0, lastSprintStep);
      const frameIdx = stepIdx % sprintPoses.length;
      setMarker(sprintPoses[frameIdx]);
      const phase = (rt / (stride * sprintPoses.length)) * Math.PI * 2;
      const lift = frameIdx % 2 ? 7.5 : 0;
      const x = start + distance * .86 * (rt / running);
      positionActor(x, lift);
      drawKanshanGait(ctx, canvas.width, canvas.height, { mode: 'run', phase, facing: dir, now });
    } else if (lastSprintStep < sprintPoses.length - 1) {
      lastSprintStep++;
      const frameIdx = lastSprintStep % sprintPoses.length;
      setMarker(sprintPoses[frameIdx]);
      positionActor(start + distance * .86, frameIdx % 2 ? 7.5 : 0);
    } else {
      const bt = (elapsed - setup - running) / braking;
      const x = to - distance * .14 * (1 - bt) ** 2;
      positionActor(x, 0);
      drawKanshanGait(ctx, canvas.width, canvas.height, { mode: 'brake', progress: bt, facing: dir, now });
      setMarker('runBrake');
    }
    scheduleMovement(step);
  }
  step(startTime);
}

function stroll(preferred = 0) {
  if (activeTrip || focus.current()) return;
  cancelMovement();
  cancelAnimationFrame(frameRequest);
  clearTimeout(spriteTimer);
  const start = actorX;
  const to = runDestination(start, preferred);
  const distance = to - start;
  const dir = Math.sign(distance) || 1;
  const duration = Math.abs(distance) > 65 ? 1480 : 1020;
  const startTime = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  body.dataset.face = to < start ? 'left' : 'front';
  body.dataset.pose = 'walk';
  paintedPose = undefined;

  function step(now) {
    const elapsed = Math.min(duration, now - startTime);
    const p = reduced ? 1 : elapsed / duration;
    if (p >= 1) {
      positionActor(to, 0);
      cancelMovement();
      setPose(basePose(), true);
      return;
    }
    const ease = p < 0.15 ? (p / 0.15) * p : (p > 0.85 ? 1 - ((1 - p) / 0.15) * (1 - p) : p);
    const smooth = p * p * (3 - 2 * p);
    const x = start + distance * (0.35 * ease + 0.65 * smooth);
    const phase = (elapsed / 640) * Math.PI * 2;
    positionActor(x, 0);
    drawKanshanGait(ctx, canvas.width, canvas.height, { mode: 'walk', phase, facing: dir, now });
    canvas.dataset.renderedPose = 'walk';
    scheduleMovement(step);
  }
  step(startTime);
}

function sit(next) {
  sitting = next;
  $('pet-sit').textContent = sitting ? '站起来' : '坐一下';
  $('pet-sit').setAttribute('aria-pressed', String(sitting));
  if (activeTrip || focus.current()) return;
  cancelMovement();
  clearTimeout(spriteTimer);
  setPose(basePose());
}

function caption(text) {
  if (!text) return;
  $('clip-pill').hidden = true;
  $('caption').textContent = text;
  $('caption').hidden = false;
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => { $('caption').hidden = true; }, 3400);
}

const BADGE_NAMES = {
  zhida: '知乎直答', 'zhida-cached': '知乎精选直答', search: '知乎搜索',
  hot: '知乎热榜', 'hot-stale': '知乎热榜缓存', sample: '知乎精选'
};

function reply(text, kind = '', stream = false) {
  if (!text) return;
  clearInterval(typeTimer);
  const badge = $('reply-badge');
  if (kind && BADGE_NAMES[kind]) {
    badge.textContent = BADGE_NAMES[kind];
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
  caption(text.length > 26 ? text.slice(0, 25) + '…' : text);
  if (!stream || text.length < 28 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $('reply').textContent = text;
    return;
  }
  let idx = 4;
  $('reply').textContent = text.slice(0, idx);
  typeTimer = setInterval(() => {
    idx += 3;
    if (idx >= text.length) {
      $('reply').textContent = text;
      clearInterval(typeTimer);
    } else {
      $('reply').textContent = text.slice(0, idx) + '▍';
    }
  }, 24);
}

function silence() {
  currentAudio?.pause();
  currentAudio = null;
}

function applyMute(value) {
  muted = Boolean(value);
  if (muted) silence();
  body.dataset.muted = String(muted);
  $('mute').setAttribute('aria-pressed', String(muted));
  $('menu-mute').setAttribute('aria-pressed', String(muted));
  $('mute').setAttribute('aria-label', muted ? '取消静音' : '静音');
  $('mute').title = muted ? '取消静音' : '静音';
}

function applyPin(value) {
  pinned = Boolean(value);
  $('pin-toggle').setAttribute('aria-pressed', String(pinned));
}

function applyClipWatch(value) {
  clipWatch = Boolean(value);
  $('clip-toggle').setAttribute('aria-pressed', String(clipWatch));
}

function changeMute(value) {
  applyMute(value);
  void api.mute(value);
}

async function play(voiceId) {
  if (muted || !Object.hasOwn(lines, voiceId)) return 'skipped';
  silence();
  const audio = new Audio('assets/voice/' + voiceId + '.wav');
  audio.volume = .7;
  currentAudio = audio;
  try { await audio.play(); return currentAudio === audio ? 'ok' : 'skipped'; }
  catch { return currentAudio === audio ? 'error' : 'skipped'; }
}

async function react(motion, text, voiceId, shouldSpeak = true) {
  cancelMovement();
  clearTimeout(spriteTimer);
  if (motion === 'quiet') changeMute(true);
  setPose(motion === 'idle' || motion === 'quiet' ? basePose() : motion);
  if (!['idle', 'focus', 'quiet'].includes(motion)) {
    spriteTimer = setTimeout(() => setPose(basePose()), poseTime[motion] || 1200);
  }
  reply(text);
  if (!shouldSpeak || muted) return 'skipped';
  const playback = await play(voiceId);
  if (playback === 'ok' && lines[voiceId] !== text) caption(lines[voiceId]);
  return playback;
}

function setMode(mode) {
  if (mode === 'menu' && workingMode !== 'menu') menuReturnMode = workingMode;
  if (mode === 'settings' && workingMode !== 'settings') settingsReturnMode = workingMode;
  workingMode = mode;
  body.dataset.mode = mode;
  if (mode !== 'pet') delete body.dataset.edgeDock;
  $('chat-panel').hidden = mode !== 'chat';
  $('settings-panel').hidden = mode !== 'settings';
  $('menu-panel').hidden = mode !== 'menu';
  $('chat-toggle').setAttribute('aria-expanded', String(mode === 'chat'));
  $('pet-menu-toggle').setAttribute('aria-expanded', String(mode === 'menu'));
  queueInputRegions();
  void api.mode(mode).then((side) => {
    if (workingMode !== mode || !side) return;
    body.dataset.stageSide = side;
    queueInputRegions();
  });
  if (mode === 'chat') $('message').focus();
}

function toggleMenu() {
  setMode(workingMode === 'menu' ? menuReturnMode : 'menu');
}

function startTimer(id, duration, shared, announce = true) {
  const status = focus.start(id, duration, shared);
  if (status === 'ok') {
    clockOfferUntil = 0;
    focusSession = shared ? state.session : '';
    $('card-shortcut').hidden = true;
    if (actorX > 0) positionActor(0);
    if (announce) {
      const picked = pickLine('focus') || { text: lines.focus_01, voice: 'focus_01' };
      void react('nod', picked.text, picked.voice);
    }
    else setPose('focus');
    updateClock();
  }
  return status;
}

function updateClock() {
  if (linked && cottageState) {
    const f = cottageState.focus;
    const active = ['running', 'paused'].includes(f.status);
    const canFind = !active && Date.now() < clockOfferUntil;
    $('timer').hidden = !active && !canFind;
    $('timer').toggleAttribute('data-complete', canFind);
    $('clock-find').hidden = !canFind;
    if (active) {
      const seconds = f.status === 'paused' ? f.remaining_seconds : Math.max(0, Math.ceil((f.endsAt - Date.now()) / 1000));
      $('timer-readout').textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
      $('timer').style.setProperty('--clock-remaining', seconds / (f.duration || 1) * 100 + '%');
    } else if (canFind) {
      $('timer-readout').textContent = '00:00';
      $('timer').style.setProperty('--clock-remaining', '0%');
    }
    queueInputRegions();
    return;
  }
  const current = focus.read();
  if (current) {
    const seconds = Math.ceil(current.remainingMs / 1000);
    const digits = [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
    if ($('timer-readout').textContent !== digits) $('timer-readout').textContent = digits;
    $('timer').style.setProperty('--clock-remaining', (current.remainingMs / current.durationMs * 100) + '%');
    if (current.done) {
      clockOfferUntil = Date.now() + 20000;
      const picked = pickLine('done') || { text: lines.done_01, voice: 'done_01' };
      void react('stretch', picked.text, picked.voice);
      if (current.shared) void api.report({ type: 'focus.done', session: focusSession, payload: { focus_id: current.id } });
    }
  }
  const canFind = Date.now() < clockOfferUntil;
  const hideClock = !current && !canFind;
  if ($('timer').hidden !== hideClock || $('clock-find').hidden === canFind) {
    $('timer').hidden = hideClock;
    $('timer').toggleAttribute('data-complete', canFind);
    $('clock-find').hidden = !canFind;
    queueInputRegions();
  }
}

function sendAck(receipt, fromTest) {
  if (!fromTest && state.mode === 'online') void api.report({ type: 'device.ack', payload: receipt });
  $('last-event').textContent = receipt.ref_id + ' · ' + receipt.status +
    (receipt.motion ? ' · 动作 ' + receipt.motion : '') + (receipt.voice ? ' · 语音 ' + receipt.voice : '');
}

async function receive(raw, fromTest = false) {
  if (!fromTest && raw?.source !== 'server') return;
  const event = classifyEvent(raw);
  if (!event) return;
  if (event.kind === 'snapshot') {
    if (event.id && Number(event.remaining) > 0) startTimer(event.id, event.remaining, true, false);
    return;
  }
  const receiptKey = (fromTest ? 'mock:' : 'wire:') + raw.id;
  if (receipts.has(receiptKey)) {
    const prior = receipts.get(receiptKey);
    if (prior) sendAck(prior, fromTest);
    return;
  }
  receipts.record(receiptKey, null);
  let receipt = { ref_id: raw.id, status: 'ok' };
  if (event.kind === 'focus') {
    if (pendingFocus?.id === event.id) {
      clearTimeout(pendingFocus.timeout); pendingFocus = undefined;
    }
    const start = startTimer(event.id, event.duration, !fromTest);
    if (!['ok', 'duplicate'].includes(start)) receipt = { ...receipt, status: 'error', reason: start };
  } else if (event.kind === 'reaction') {
    const echoed = localTurns.has(raw.payload.turn_id);
    const voice = echoed ? 'skipped' : await react(event.motion, event.text, event.voiceId, event.playVoice);
    receipt = { ...receipt, status: event.supported ? 'ok' : 'unsupported', motion: event.supported ? 'ok' : 'unsupported', voice };
  } else if (event.kind === 'card') {
    showPostcard(event);
  }
  receipts.record(receiptKey, receipt);
  sendAck(receipt, fromTest);
}

function runSample() {
  if (!fixture) return;
  samples += 1;
  const id = samples === 1 ? fixture.id : fixture.id + '-' + samples;
  void receive({ ...fixture, id }, true);
}

function showPostcard({ title, url }, sample = false) {
  clearTimeout(activeTrip?.timeout);
  activeTrip = undefined;
  cardUrl = url;
  $('card').textContent = '✉ 知乎来源 · ' + (sample ? '示例 · ' : '') + title + ' ↗';
  $('card').hidden = false;
  $('card-shortcut').hidden = false;
  queueInputRegions();
  const message = sample ? '这是一张演示明信片。' : '我带了张知乎明信片。';
  if (Math.abs(actorX) < 3) positionActor(-26);
  walk({
    to: 0, poses: ['returnMail'], profile: true, duration: 420,
    finish: () => void react('envelope', message, '', false)
  });
}

function endTrip(trip, message) {
  if (activeTrip !== trip) return;
  clearTimeout(trip.timeout);
  activeTrip = undefined;
  cancelMovement();
  setPose(basePose());
  reply(message);
}

async function explore(text = '帮我找一条关于学习方法的知乎见闻') {
  if (activeTrip) { reply('我还在找见闻。'); return; }
  const trip = { turn: shortId() };
  activeTrip = trip;
  $('card-shortcut').hidden = true;
  queueInputRegions();
  walk({
    to: actorX > 0 ? -27 : 27, poses: ['backA', 'backB'], duration: 520,
    finish: () => { if (activeTrip === trip) setPose('backA'); }
  });
  const online = linked || state.mode === 'online';
  reply(online ? '我去知乎翻翻看…' : '演示一下取信。');
  if (!online) {
    trip.timeout = setTimeout(() => { if (activeTrip === trip) showPostcard(demoCard, true); }, 1180);
    return;
  }
  trip.timeout = setTimeout(() => endTrip(trip, '还没找到合适的见闻，稍后再试。'), 15000);
  const result = await api.dialogue({ turn_id: trip.turn, text });
  if (!result?.ok) {
    endTrip(trip, result?.message || '知乎见闻暂时不可用。');
    return;
  }
  clearTimeout(trip.timeout);
  activeTrip = undefined;
  reply(result.replyText, result.kind, true);
  if (result.sources?.[0]?.url) showPostcard(result.sources[0]);
  else setPose(basePose());
}

function shortId() {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2);
}

async function requestFocus(durationMs) {
  if (linked) {
    if (durationMs < 60000) {
      if (cottageState?.demo) {
        const result = await api.cottageAction({ type: 'start', data: { seconds: 15 } });
        reply(result?.ok ? '好，和小屋一起体验 15 秒专注！' : result?.message);
        return;
      }
      const result = await api.cottageAction({ type: 'start', data: { minutes: 2 } });
      reply(result?.ok ? '和小屋同步开启 2 分钟短专注（小屋开启演示模式可体验 15 秒）。' : result?.message);
      return;
    }
    const result = await api.cottageAction({ type: 'start', data: { minutes: Math.round(durationMs / 60000) } });
    reply(result?.ok ? '好，和小屋一起开始专注。' : result?.message);
    return;
  }
  if (focus.current()) { reply('这一轮还在计时呢。'); return; }
  if (pendingFocus) { reply('还在等这一轮开始。'); return; }
  const id = shortId();
  if (state.mode !== 'online') { startTimer(id, durationMs, false); return; }
  reply('正在和伙伴同步计时…');
  pendingFocus = {
    id, timeout: setTimeout(() => {
      pendingFocus = undefined;
      reply('暂时没收到计时指令。可以到设置切回本地。');
    }, 5400)
  };
  const result = await api.action({ type: 'focus.start', request_id: id, payload: { focus_id: id, duration_ms: durationMs } });
  if (!result?.ok && pendingFocus?.id === id) {
    clearTimeout(pendingFocus.timeout); pendingFocus = undefined;
    reply(result?.message || '计时暂未同步。');
  }
}

function localReply(intent) {
  if (Object.hasOwn(expressions, intent)) { express(intent); return; }
  const [motion, voice, variant] = response[intent] || response.chat;
  const picked = pickLine(variant);
  void react(motion, picked ? picked.text : lines[voice], picked ? picked.voice : voice);
}

async function talk(text) {
  const action = interpret(text);
  switch (action.intent) {
    case 'empty': return;
    case 'quiet': changeMute(true); reply('好，我安静陪你。'); return;
    case 'unmute': changeMute(false); reply('声音回来啦。'); return;
    case 'cancel':
      if (linked) { const result = await api.cottageAction({ type: 'cancel' }); reply(result?.ok ? '这轮专注结束了。' : result?.message); return; }
      if (focus.cancelLocal()) { clearTimeout(spriteTimer); setPose(basePose()); updateClock(); reply('这次本地计时停下了。'); }
      else reply(focus.current() ? '这轮由联调会话计时。' : '现在没有在计时。');
      return;
    case 'clarify': reply('可以试试说「陪我专注十秒」。'); return;
    case 'decline-focus': reply('好，那就先待一会儿。'); return;
    case 'focus': await requestFocus(action.durationMs); return;
    case 'explore':
      if (linked) {
        reply('正在去知乎帮你查…');
        const result = await api.dialogue({ turn_id: shortId(), text });
        if (result?.ok) {
          reply(result.replyText, result.kind, true);
          if (result.sources?.[0]?.url) showPostcard(result.sources[0]);
        } else reply(result?.message);
        return;
      }
      await explore(text); return;
    case 'sit': sit(true); return;
    case 'stand': sit(false); return;
    case 'walk': stroll(); return;
    case 'run': shortRun(); return;
    default:
      if (!linked && state.mode !== 'online') { localReply(action.intent); return; }
  }
  const turn = shortId();
  $('send-message').disabled = true;
  reply('看山正在翻阅知乎…');
  try {
    const answer = await api.dialogue({ turn_id: turn, text });
    if (answer?.ok) {
      reply(answer.replyText, answer.kind, true);
      if (answer.sources?.[0]?.url) showPostcard(answer.sources[0]);
    } else {
      localTurns.record(turn, true);
      localReply(action.intent);
    }
  } finally { $('send-message').disabled = false; }
}

function express(motion, sync = false) {
  if (!Object.hasOwn(expressions, motion)) return;
  const variantName = { wave: 'tap', bounce: 'praise', comfort: 'comfort' }[motion];
  const picked = variantName ? pickLine(variantName) : null;
  const [emotion, text, voiceId] = picked ? [expressions[motion][0], picked.text, picked.voice] : expressions[motion];
  void react(motion, text, voiceId);
  if (!sync || state.mode !== 'online') return;
  const turn = shortId();
  localTurns.record(turn, true);
  void api.action({
    type: 'pet.react', request_id: turn,
    payload: { turn_id: turn, text, emotion, motion, voice_id: voiceId || null, voice_target: 'desktop' }
  });
}

function touch() {
  if (linked && cottageState?.location !== 'traveling') void api.cottageAction({ type: 'touch' });
  express(touchMotion(touches++, body.dataset.pose === 'sleep'), true);
}

function showClipHint(rawText) {
  if (workingMode !== 'pet' || activeTrip || focus.current()) return;
  const short = rawText.length > 10 ? rawText.slice(0, 10) + '…' : rawText;
  pendingClipQuery = `知乎上怎么看「${rawText}」？`;
  $('caption').hidden = true;
  $('clip-pill').textContent = `🔍 去知乎查「${short}」`;
  $('clip-pill').hidden = false;
  setPose('curious');
  clearTimeout(spriteTimer);
  spriteTimer = setTimeout(() => setPose(basePose()), 2800);
  queueInputRegions();
  clearTimeout(clipPillTimer);
  clipPillTimer = setTimeout(() => {
    $('clip-pill').hidden = true;
    queueInputRegions();
  }, 4200);
}

function stateChanged(next) {
  if (next.session) linked = false;
  if (next.session !== state.session) receipts.clear();
  state = next;
  body.dataset.state = next.mode;
  const label = { online: '已连接', offline: '断线 · 本地可用', connecting: '连接中', local: '本地模式' }[next.mode];
  $('chat-state').textContent = label;
  $('settings-state').textContent = label;
  $('connection-detail').textContent = next.detail;
}

function bindDrag(target, tap) {
  const point = (event) => ({ x: event.screenX, y: event.screenY });
  target.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    suppressedClick = null;
    dragPress = { id: event.pointerId, origin: point(event), moved: false };
    target.setPointerCapture(event.pointerId);
    void api.drag({ phase: 'start', ...dragPress.origin });
  });
  target.addEventListener('pointermove', (event) => {
    if (dragPress?.id !== event.pointerId) return;
    const here = point(event);
    if (!dragPress.moved) {
      if (!isDrag(dragPress.origin, here)) return;
      dragPress.moved = true;
      body.dataset.dragging = 'true';
      delete body.dataset.edgeDock;
      cancelMovement();
      clearTimeout(spriteTimer);
      setPose(basePose());
    }
    cancelAnimationFrame(dragFrame);
    dragFrame = requestAnimationFrame(() => void api.drag({ phase: 'move', ...here }));
  });
  function finish(event, dropped) {
    if (dragPress?.id !== event.pointerId) return;
    cancelAnimationFrame(dragFrame);
    if (dragPress.moved) {
      suppressedClick = target;
      if (dropped) void api.drag({ phase: 'move', ...point(event) });
    }
    dragPress = undefined;
    delete body.dataset.dragging;
    void api.drag({ phase: 'end' });
  }
  target.addEventListener('pointerup', (event) => finish(event, true));
  target.addEventListener('pointercancel', (event) => finish(event, false));
  target.addEventListener('lostpointercapture', (event) => finish(event, false));
  target.addEventListener('click', (event) => {
    if (suppressedClick === target) { suppressedClick = null; return; }
    tap(event);
  });
}

const tabs = [...document.querySelectorAll('[data-tab]')];
for (const button of tabs) {
  button.addEventListener('click', () => {
    for (const tab of tabs) {
      const selected = tab === button;
      tab.setAttribute('aria-pressed', String(selected));
      $('tab-' + tab.dataset.tab).hidden = !selected;
    }
  });
}

const themes = [...document.querySelectorAll('[data-theme-choice]')];
function setTheme(theme) {
  if (!themes.some(button => button.dataset.themeChoice === theme)) return;
  body.dataset.theme = theme;
  for (const button of themes) button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme));
  try { localStorage.setItem('base-theme', theme); } catch {}
}
for (const button of themes) button.addEventListener('click', () => setTheme(button.dataset.themeChoice));
try { setTheme(localStorage.getItem('base-theme') || 'sand'); } catch {}

function setScale(next) {
  if (Number.isFinite(next)) petScale = Math.max(40, Math.min(100, Math.round(next)));
  $('size-slider').value = $('size-value').value = String(petScale);
  $('size-slider').setAttribute('aria-valuetext', petScale + '%');
  $('stage-scene').style.setProperty('--pet-scale', petScale / 100);
  try { localStorage.setItem('pet-scale-percent', String(petScale)); } catch {}
  queueInputRegions();
}
$('size-slider').addEventListener('input', () => setScale($('size-slider').valueAsNumber));
$('size-value').addEventListener('change', () => setScale($('size-value').valueAsNumber));
$('size-value').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  setScale($('size-value').valueAsNumber);
});
try { setScale(Number(localStorage.getItem('pet-scale-percent') || 100)); }
catch { setScale(100); }

// Single click ONLY interacts with Kanshan on desktop; double click or dock opens Cottage!
bindDrag($('mascot'), () => touch());
$('mascot').addEventListener('dblclick', () => void api.openCottage('home'));
$('home-dock').addEventListener('click', () => void api.openCottage('home'));
$('pet-home').addEventListener('click', () => void api.openCottage('home'));
$('settings-cottage').addEventListener('click', () => void api.openCottage('settings'));

$('clip-pill').addEventListener('click', () => {
  $('clip-pill').hidden = true;
  clearTimeout(clipPillTimer);
  setMode('chat');
  if (pendingClipQuery) void talk(pendingClipQuery);
});

$('zhihu-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('zhihu-form').querySelector('button[type="submit"]');
  button.disabled = true;
  $('zhihu-status').textContent = '正在加密保存并连接知乎…';
  try {
    const result = await api.configureZhihu($('zhihu-secret').value);
    $('zhihu-status').textContent = result.message;
    if (result.ok) $('zhihu-secret').value = '';
  } finally { button.disabled = false; }
});

bindDrag($('pet-base'), (event) => {
  const rect = $('pet-base').getBoundingClientRect();
  shortRun(event.detail ? event.clientX - rect.x - rect.width / 2 : 0);
});
if ($('pet-wave')) $('pet-wave').addEventListener('click', () => express('wave', true));
$('pet-nuzzle').addEventListener('click', () => express('nuzzle'));
$('pet-walk').addEventListener('click', () => stroll());
$('pet-run').addEventListener('click', () => shortRun());
$('pet-sit').addEventListener('click', () => sit(!sitting));
$('pet-focus').addEventListener('click', () => void requestFocus(1500000));
$('pet-mail').addEventListener('click', () => linked ? void api.openCottage('travel') : void explore());
$('pet-talk').addEventListener('click', () => setMode('chat'));
$('chat-toggle').addEventListener('click', () => setMode(workingMode === 'chat' ? 'pet' : 'chat'));
$('close-chat').addEventListener('click', () => setMode('pet'));
$('open-settings').addEventListener('click', () => setMode('settings'));
$('close-settings').addEventListener('click', () => setMode(settingsReturnMode || 'pet'));
$('mute').addEventListener('click', () => changeMute(!muted));
$('pet-menu-toggle').addEventListener('click', toggleMenu);
$('close-menu').addEventListener('click', toggleMenu);
$('pin-toggle').addEventListener('click', () => { applyPin(!pinned); void api.pin(pinned); });
$('menu-mute').addEventListener('click', () => changeMute(!muted));
$('clip-toggle').addEventListener('click', () => {
  applyClipWatch(!clipWatch);
  void api.clipWatch(clipWatch);
  caption(clipWatch ? '剪贴板伴读已开启' : '剪贴板伴读已关闭');
});
$('menu-settings').addEventListener('click', () => setMode('settings'));
$('hide-pet').addEventListener('click', () => { setMode('pet'); void api.hide(); });
$('quit-pet').addEventListener('click', () => void api.quit());

for (const button of document.querySelectorAll('[data-expression]')) {
  button.addEventListener('click', () => express(button.dataset.expression));
}
$('card').addEventListener('click', () => { if (cardUrl) void api.openCard(cardUrl); });
$('card-shortcut').addEventListener('click', () => setMode('chat'));
$('card-shortcut').addEventListener('animationend', queueInputRegions);
$('clock-find').addEventListener('click', () => {
  clockOfferUntil = 0;
  updateClock();
  void explore('我刚完成一轮专注，帮我找一条关于专注或学习方法的知乎见闻');
});
$('sample').addEventListener('click', runSample);
$('focus-demo').addEventListener('click', () => void requestFocus(linked && cottageState?.demo ? 15000 : 10000));
$('focus-five').addEventListener('click', () => void requestFocus(300000));
$('focus-long').addEventListener('click', () => void requestFocus(1500000));

document.addEventListener('contextmenu', (event) => {
  if (event.target.tagName !== 'INPUT') {
    event.preventDefault();
    if (workingMode !== 'menu') setMode('menu');
  }
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setMode('pet'); });
$('chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('message').value.trim();
  $('message').value = '';
  if (text) void talk(text);
});
$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const result = await api.connect({
    http: $('http-url').value, ws: $('ws-url').value,
    session: $('session-id').value, credential: $('credential').value
  });
  if (result?.ok) $('credential').value = '';
  else $('connection-detail').textContent = result?.message || '暂时无法连接';
});
$('disconnect').addEventListener('click', () => void api.disconnect());

api.onCottage(next => {
  if (next.error) { reply(next.error); return; }
  const first = !cottageState;
  const oldFocus = cottageState?.focus.status;
  const oldBond = cottageState?.care?.bond;
  cottageState = next;
  linked = true;
  body.dataset.cottageLinked = 'true';
  $('chat-state').textContent = next.capabilities.liveSearch ? '小屋同步 · 知乎在线' : '已与小屋同步';
  $('settings-state').textContent = next.capabilities.liveSearch ? '知乎已连接' : '小屋已连接';
  $('focus-demo').textContent = next.demo ? '体验 15s' : '短专注 2 分';
  $('dock-unread').hidden = !(next.unread_postcards > 0);
  $('travel-badge').hidden = next.location !== 'traveling';

  const tripKey = next.trip.id + ':' + next.trip.status;
  if (!first && tripKey !== cottageLastTrip && next.trip.status === 'returned') {
    void react('envelope', '我回来了，见闻放在小屋里。', '', false);
  } else if (next.location === 'traveling') {
    setPose('backA');
    if (tripKey !== cottageLastTrip) caption('我出门走走，路上见闻记在小屋里。');
  } else if (next.focus.status === 'running') {
    setPose('focus');
  } else if (oldFocus === 'running' && next.focus.status === 'completed') {
    clockOfferUntil = Date.now() + 20000;
    const picked = pickLine('done') || { text: '叮咚！小鱼干到账啦，快夸夸我嘛～', voice: 'done_01' };
    void react('stretch', picked.text, picked.voice, true);
  } else if (oldFocus === 'running') {
    setPose('idle');
  }
  if (!first && next.location === 'home' && next.focus.status !== 'running' &&
      next.animation_id === 'happy' && next.care?.bond > oldBond) {
    void react('happy', '', '', false);
  }
  if (!first && next.unread_postcards > cottageLastMail) caption('信箱有新信，双击我拆信吧！');
  cottageLastTrip = tripKey;
  cottageLastMail = next.unread_postcards;
  updateClock();
});

api.onState(stateChanged);
api.onEvent((message) => void receive(message));
api.onCommand(({ type, value, side, text }) => {
  if (type === 'mute') applyMute(value);
  if (type === 'pin') applyPin(value);
  if (type === 'clip-watch') applyClipWatch(value);
  if (type === 'sample') runSample();
  if (type === 'size') setMode('menu');
  if (type === 'chat' || type === 'settings') setMode(type);
  if (type === 'toggle-chat') setMode(workingMode === 'chat' ? 'pet' : 'chat');
  if (type === 'dismiss-menu' && workingMode === 'menu') setMode('pet');
  if (type === 'edge-dock') {
    if (side) body.dataset.edgeDock = side;
    else delete body.dataset.edgeDock;
    queueInputRegions();
  }
  if (type === 'clip-hint' && text) showClipHint(text);
});

setInterval(updateClock, 165);
window.addEventListener('resize', queueInputRegions);
window.desktopReady = Promise.all([
  api.bootstrap(),
  loadPicture('front', 'front-atlas.png'),
  loadPicture('emotions', 'front-emotions.png'),
  loadPicture('activity', 'activity-atlas.png'),
  loadPicture('mail', 'mail-atlas.png'),
  loadPicture('run', 'run-atlas.png')
]).then(([settings]) => {
  fixture = settings.fixture;
  stateChanged(settings.state);
  applyMute(settings.muted);
  applyPin(settings.pinned);
  if (typeof settings.clipWatch === 'boolean') applyClipWatch(settings.clipWatch);
  paint('idle');
  queueInputRegions();
}).catch((error) => { reply('桌宠素材未能加载。'); throw error; });

$('esp32-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('esp32-pair');
  button.disabled = true;
  try {
    const result = await api.esp32Pair({ code: $('esp32-code').value, ip: $('esp32-ip').value.trim() });
    $('esp32-status').textContent = result?.ok ? '已配对，正在同步' : result?.message || '连接失败';
    if (result?.ok) $('esp32-code').value = '';
  } finally {
    button.disabled = false;
  }
});
setInterval(async () => {
  if ($('settings-panel').hidden || $('esp32-pair').disabled) return;
  const state = await api.esp32Status();
  if (state?.ip) $('esp32-status').textContent = state.online ? '已连接 · ' + state.ip : '正在重连 · ' + state.ip;
}, 2500);