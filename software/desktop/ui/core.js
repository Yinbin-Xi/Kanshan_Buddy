(function expose(root, build) {
  const core = build();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.CompanionCore = core;
})(globalThis, () => {
  const lines = {
    greet_01: '嘿嘿，我来啦！今天也一起玩哦！', greet_02: '呀，你来啦！我刚刚还在想你呢～', greet_03: '嗨！今天也要开开心心的哦！',
    praise_01: '哇！你太厉害啦，奖励你一朵小红花！', praise_02: '哇塞！你怎么这么棒呀！', praise_03: '嘿嘿，我就知道你最厉害啦！',
    focus_01: '好耶！我陪你专心，偷偷给你加油～', focus_02: '冲呀！我们一起把这件事做完！', focus_03: '我开始认真啦，你也不许偷懒哦～',
    done_01: '叮咚！小鱼干到账啦，快夸夸我嘛～', done_02: '完成啦！我是不是超棒？快摸摸头！', done_03: '耶！休息一下下，然后继续玩吧～',
    comfort_01: '累了就靠过来嘛，我的肚子软乎乎的～', comfort_02: '没关系没关系，我陪你歇一会儿～', comfort_03: '先不着急，慢慢来，我在呢。',
    tap_01: '呀！被你摸到啦，痒痒的～嘻嘻。', tap_02: '嘿嘿，再摸一下下嘛～', tap_03: '唔哇！你的手好暖呀～',
    listen_01: '嗯嗯，我竖着耳朵听呢，你慢慢说～', listen_02: '我在听我在听，你继续说嘛～', listen_03: '好呀好呀，我最喜欢听你说话啦！'
  };
  const lineVariants = {
    greet: ['greet_01', 'greet_02', 'greet_03'],
    tap: ['tap_01', 'tap_02', 'tap_03'],
    praise: ['praise_01', 'praise_02', 'praise_03'],
    focus: ['focus_01', 'focus_02', 'focus_03'],
    done: ['done_01', 'done_02', 'done_03'],
    comfort: ['comfort_01', 'comfort_02', 'comfort_03'],
    listen: ['listen_01', 'listen_02', 'listen_03']
  };
  const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const supportedMotions = new Set(['idle', 'wave', 'bounce', 'nod', 'focus', 'comfort', 'celebrate', 'quiet', 'surprise', 'curious', 'sleep', 'nuzzle', 'stretch']);
  const moodMotions = { happy: 'bounce', comfort: 'comfort', surprised: 'surprise', curious: 'curious', sleepy: 'sleep' };
  const touchMotions = ['nuzzle', 'wave', 'bounce', 'surprise', 'curious'];
  const maxFocusMs = 120 * 60 * 1000;

  function parseNumber(raw) {
    if (/^\d+$/.test(raw)) return Number(raw);
    if (raw.includes('十')) {
      const [tens, ones] = raw.split('十');
      return (tens ? digits[tens] : 1) * 10 + (ones ? digits[ones] : 0);
    }
    return digits[raw];
  }

  function interpret(input) {
    const text = String(input).normalize('NFKC').trim();
    if (!text) return { intent: 'empty' };
    if (/取消静音|解除静音|恢复声音|打开声音|可以说话/.test(text)) return { intent: 'unmute' };
    if (/安静|静音|别说话|不要说话/.test(text)) return { intent: 'quiet' };
    if (/(?:不要|别|先不).{0,5}(?:专注|计时|番茄)/.test(text)) return { intent: 'decline-focus' };
    if (/取消|停止|结束/.test(text) && /专注|计时|番茄/.test(text)) return { intent: 'cancel' };
    if (/知乎|明信片|见闻/.test(text)) return { intent: 'explore' };
    if (/摸头|摸摸头|摸摸你|蹭蹭/.test(text)) return { intent: 'nuzzle' };
    if (/散步|走两步|走一走|慢走/.test(text)) return { intent: 'walk' };
    if (/小跑|跑两步|跑一下|跑一跑/.test(text)) return { intent: 'run' };
    if (/坐下|坐一下|坐一会/.test(text)) return { intent: 'sit' };
    if (/起身|站起来/.test(text)) return { intent: 'stand' };
    if (/专注|计时|番茄钟|陪我.{0,10}(?:秒|分钟)/.test(text)) {
      const amount = text.match(/([\d零一二两三四五六七八九十百]+)\s*(分钟|秒钟|秒|分)/);
      const durationMs = amount ? parseNumber(amount[1]) * (amount[2].startsWith('秒') ? 1000 : 60000) : 25 * 60000;
      return durationMs >= 1000 && durationMs <= maxFocusMs ? { intent: 'focus', durationMs } : { intent: 'clarify' };
    }
    if (/好累|累了|好疲惫|转不动|难过|好烦|撑不住|压力|想休息|不舒服/.test(text)) return { intent: 'comfort' };
    if (/吓一跳|惊讶|吓到|猜不到/.test(text)) return { intent: 'surprise' };
    if (/打个盹|困了|睡个觉|睡觉|小憩/.test(text)) return { intent: 'sleep' };
    if (/好奇|猜猜|想一想/.test(text)) return { intent: 'curious' };
    if (/做完|写完|完成|搞定|通过|成功|交了|好开心|好消息/.test(text)) return { intent: 'praise' };
    if (/摸摸|摸一下|拍拍/.test(text)) return { intent: 'tap' };
    if (/你好|您好|嗨|在吗|早安|早上好|哈喽|^hi\b|^hello\b/i.test(text)) return { intent: 'greet' };
    return { intent: 'chat' };
  }

  function touchMotion(index, waking = false) {
    return waking ? 'wave' : touchMotions[index % touchMotions.length];
  }

  function runDestination(current, preferred = 0) {
    const side = Math.sign(preferred) || (current > 0 ? -1 : 1);
    const end = 43 * side;
    return Math.abs(current - end) < 3 ? -end : end;
  }

  function isDrag(origin, next) {
    return Math.hypot(next.x - origin.x, next.y - origin.y) >= 6;
  }

  function createFocusClock(now = Date.now) {
    let active = null;
    const closed = new Set();
    function close(id) {
      closed.add(id);
      if (closed.size > 128) closed.delete(closed.values().next().value);
      active = null;
    }
    return {
      start(id, durationMs, shared) {
        if (typeof id !== 'string' || !id || id.length > 100 || !Number.isFinite(durationMs) || durationMs < 1 || durationMs > maxFocusMs) return 'invalid';
        if (active?.id === id || closed.has(id)) return 'duplicate';
        if (active) return 'busy';
        active = { id, shared, durationMs, deadline: now() + durationMs };
        return 'ok';
      },
      read() {
        if (!active) return null;
        const reading = { ...active, remainingMs: Math.max(0, active.deadline - now()) };
        if (reading.remainingMs === 0) close(active.id);
        return { ...reading, done: reading.remainingMs === 0 };
      },
      current() { return active; },
      cancelLocal() {
        if (!active || active.shared) return false;
        close(active.id);
        return true;
      }
    };
  }

  function createReceiptBook() {
    const receipts = new Map();
    return {
      has: (id) => receipts.has(id), get: (id) => receipts.get(id), clear: () => receipts.clear(),
      record(id, receipt) {
        receipts.set(id, receipt);
        if (receipts.size > 256) receipts.delete(receipts.keys().next().value);
      }
    };
  }

  function validZhihuUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password &&
        (url.hostname === 'zhihu.com' || url.hostname.endsWith('.zhihu.com'));
    } catch { return false; }
  }

  function classifyEvent(event, now = Date.now()) {
    if (event?.v !== 1 || typeof event.id !== 'string' || !event.id || event.id.length > 100 ||
      (Array.isArray(event.targets) && !event.targets.includes('desktop'))) return null;
    if (Number.isFinite(event.expires_at) && now > event.expires_at) return null;
    const { payload = {} } = event;
    if (!payload || typeof payload !== 'object') return null;
    if (event.type === 'pet.react') {
      const motion = payload.motion || (Object.hasOwn(moodMotions, payload.emotion) ? moodMotions[payload.emotion] : 'idle');
      return {
        kind: 'reaction', text: typeof payload.text === 'string' ? payload.text.slice(0, 400) : '',
        motion: supportedMotions.has(motion) ? motion : 'idle', supported: supportedMotions.has(motion),
        voiceId: Object.hasOwn(lines, payload.voice_id) ? payload.voice_id : '',
        playVoice: payload.voice_target === 'desktop'
      };
    }
    if (event.type === 'focus.start') return { kind: 'focus', id: payload.focus_id, duration: payload.duration_ms };
    if (event.type === 'state.snapshot') return { kind: 'snapshot', id: payload.focus_id, remaining: payload.remaining_ms };
    if (event.type === 'card.ready' && validZhihuUrl(payload.source_url)) {
      return { kind: 'card', url: payload.source_url, title: String(payload.title || '知乎明信片').slice(0, 120) };
    }
    return null;
  }

  return { classifyEvent, createFocusClock, createReceiptBook, interpret, isDrag, lines, lineVariants, runDestination, touchMotion, validZhihuUrl };
});
