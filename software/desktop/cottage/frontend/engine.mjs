import { FOOD, STARTER_FOOD, DESTINATIONS, ENCOUNTERS, WELCOME, selectedPostcard } from './content.mjs';
import { TRAVEL_CITIES } from './cities.mjs';

const HOUR = 3600000;
export const makeId = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,'0')).join('');
const FOOD_IDS = Object.keys(FOOD);
const CITY_IDS = Object.keys(TRAVEL_CITIES);
const select = (items, random) => items[Math.floor(random() * items.length)];
export const activeFocus = state => ['running','paused'].includes(state.focus.status);
export const away = state => state.trip.status === 'traveling';
export const unread = state => state.postcards.filter(card => !card.read).length;
const restUntil = (state, now) => now + (state.demo ? 95000 : HOUR * 12);

export function createState(now, demo = false) {
  const state = {
    demo, auto:true, inventory: {...STARTER_FOOD},
    bag: [], gifts: [], postcards: [{...WELCOME, at: now}],
    focus: {status:'idle'}, trip: {status:'idle'}, stats:{sessions:0, minutes:0},
    care: {hunger:78, joy:82, bond:12},
    trail: [], journeys: [], fragments: {}, interactionUntil:0, version:1, createdAt:now, domesticAt:now
  };
  state.nextTripAt = restUntil(state, now);
  return state;
}

function log(state, text, at, kind) {
  state.trail = [{text, at, kind}, ...state.trail].slice(0, 16);
}

function planEncounters(topic, startAt, endAt, random) {
  const choices = [...(DESTINATIONS[topic]?.encounters || ENCOUNTERS[topic] || ENCOUNTERS.birds)];
  const moments = random() < 0.48 ? [0.25,0.72] : [0.38];
  return moments.map(fraction=>{
    const [title,description] = choices.splice(Math.floor(random()*choices.length),1)[0];
    return {title,description,at:Math.round(startAt+(endAt-startAt)*fraction)};
  });
}

function chooseTravelFood(random) {
  if (random() >= 0.65) return [];
  const first = select(FOOD_IDS,random);
  if (random() >= 0.24) return [first];
  return [first,select(FOOD_IDS.filter(food=>food!==first),random)];
}

function depart(state, now, random, id, automatic) {
  const demo = state.demo;
  const duration = demo ? 24000 : HOUR;
  const unvisited = CITY_IDS.filter(id=>!state.fragments?.[id]);
  const topic = select(unvisited.length ? unvisited : CITY_IDS.filter(id=>id!==state.trip.topic),random);
  const parcel = Object.fromEntries(FOOD_IDS.map(food => [food, state.bag.filter(item => item === food).length]));
  for (const food of FOOD_IDS) state.inventory[food] = Math.max(0, state.inventory[food] - parcel[food]);
  state.bag = [];
  state.trip = {
    id, status:'traveling', topic, automatic, startAt: now,
    postAt: now + duration * 0.44, endAt: now + duration, delivery:'waiting',
    postOnReturn: !demo && random() < 0.35,
    gifts:chooseTravelFood(random), packed:parcel,
    encounters:planEncounters(topic,now,now+duration,random), notedEncounters:0
  };
  log(state, automatic ? '看山自己出门走走了' : '看山出门了', now, 'bag');
}

export function deliver(state, tripId, now, result) {
  if (state.trip.id !== tripId || state.trip.delivery !== 'pending') return false;
  const trip = state.trip;
  if (result.error) {
    trip.delivery = 'error';
    state.version++;
    return true;
  }
  state.postcards.unshift({
    id:trip.id, at:now, read:false, saved:false, place:DESTINATIONS[trip.topic].place,
    title:DESTINATIONS[trip.topic].title, ...result
  });
  trip.delivery = 'sent';
  log(state, '看山寄来了一张明信片', now, 'mail');
  state.version++;
  return true;
}

export function advance(state, now, {hasZhihu = false, random = Math.random, id = makeId} = {}) {
  let changed = false;
  const {focus, trip} = state;
  for (const food of FOOD_IDS) {
    if (Object.hasOwn(state.inventory,food)) continue;
    state.inventory[food] = STARTER_FOOD[food];
    changed = true;
  }
  if (!state.care) {
    state.care = {hunger:78, joy:82, bond:12};
  }
  if (away(state)) {
    if (!trip.encounters) {
      trip.encounters = planEncounters(trip.topic,trip.startAt,trip.endAt,random);
      changed = true;
    }
    const noted = trip.encounters.filter(event=>event.at<=now).length;
    if (noted > (trip.notedEncounters || 0)) {
      trip.notedEncounters = noted;
      changed = true;
    }
  }
  if (focus.status === 'running' && now >= focus.endsAt) {
    focus.status = 'completed';
    focus.completedAt = focus.endsAt;
    state.inventory.fish++;
    state.stats.sessions++;
    state.stats.minutes += Math.max(1, Math.round(focus.duration / 60));
    state.care ||= {hunger:78, joy:82, bond:12};
    state.care.bond = Math.min(999, (state.care.bond || 0) + 4);
    log(state, '一起专注完毕 · 小鱼干加一', focus.completedAt, 'timer');
    state.nextTripAt = Math.max(state.nextTripAt, now + (state.demo ? 7000 : 300000));
    changed = true;
  }
  if (trip.delivery === 'waiting' && now >= (trip.postOnReturn ? trip.endAt : trip.postAt)) {
    trip.delivery = 'pending';
    changed = true;
    if (!hasZhihu) deliver(state, trip.id, now, selectedPostcard(trip.topic));
  }
  if (away(state) && now >= trip.endAt) {
    trip.status = 'returned';
    trip.returnedAt = trip.endAt;
    state.domesticAt = trip.endAt;
    if (trip.gifts.length) state.gifts.push({id:trip.id, items:trip.gifts});
    const record = {id:trip.id,topic:trip.topic,returnedAt:trip.returnedAt,encounters:trip.encounters,food:trip.gifts};
    state.journeys = [record,...(state.journeys || []).filter(item=>item.id!==trip.id)].slice(0,24);
    if (Object.hasOwn(TRAVEL_CITIES,trip.topic)) {
      state.fragments ||= {};
      state.fragments[trip.topic] ||= {at:trip.returnedAt,tripId:trip.id};
    }
    log(state, trip.gifts.length ? '看山回来了，门口有礼物' : '看山回来了', trip.endAt, 'home');
    state.nextTripAt = restUntil(state, now);
    changed = true;
  }
  if (!away(state) && state.auto && !activeFocus(state) &&
      state.trip.delivery !== 'pending' && now >= state.nextTripAt) {
    depart(state, now, random, id(), true);
    changed = true;
  }
  if (changed) state.version++;
  return changed;
}

const fail = message => {throw new Error(message);};
export function apply(state, action, now, {random = Math.random, id = makeId} = {}) {
  const data = action.data || {};
  const {focus, trip} = state;
  switch (action.type) {
    case 'reset':
      return {...createState(now), version:state.version + 1};
    case 'touch':
      if (away(state)) fail('看山出门了，回来再摸摸它吧。');
      state.interactionUntil = now + 3200;
      state.care ||= {hunger:78, joy:82, bond:12};
      state.care.joy = Math.min(100, (state.care.joy ?? 82) + 4);
      state.care.bond = Math.min(999, (state.care.bond ?? 12) + 2);
      break;
    case 'feed': {
      if (away(state)) fail('看山出门了，回来再投喂它吧。');
      const requested = data.food;
      const food = requested && FOOD_IDS.includes(requested)
        ? requested
        : FOOD_IDS.find(item => (state.inventory[item] ?? 0) - state.bag.filter(b => b === item).length > 0);
      if (!food) fail('食物柜空啦，去「专注」攒一份小鱼干吧。');
      const available = (state.inventory[food] ?? 0) - state.bag.filter(b => b === food).length;
      if (available <= 0) fail(`没有多余的${FOOD[food]}啦，换一样试试。`);
      state.inventory[food]--;
      state.interactionUntil = now + 3600;
      state.care ||= {hunger:78, joy:82, bond:12};
      state.care.hunger = Math.min(100, (state.care.hunger ?? 78) + 18);
      state.care.joy = Math.min(100, (state.care.joy ?? 82) + 10);
      state.care.bond = Math.min(999, (state.care.bond ?? 12) + 5);
      log(state, `投喂了一份${FOOD[food]}`, now, 'heart');
      break;
    }
    case 'start': {
      if (activeFocus(state)) fail('已有一个专注时段。');
      if (state.demo && Number(data.seconds) === 15) {
        state.focus = {id:id(), status:'running', duration:15, endsAt:now+15000};
        break;
      }
      const minutes = Number(data.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180 || (minutes === 1 && !state.demo))
        fail('请输入 2–180 分钟。');
      state.focus = {id:id(), status:'running', duration:minutes*60, endsAt:now+minutes*60000};
      break;
    }
    case 'pause':
      if (focus.status !== 'running') fail('当前没有正在进行的专注。');
      focus.left = Math.max(0, focus.endsAt-now);
      focus.status = 'paused';
      break;
    case 'resume':
      if (focus.status !== 'paused') fail('当前没有暂停的专注。');
      focus.endsAt = now + focus.left;
      focus.status = 'running';
      break;
    case 'cancel':
      if (!activeFocus(state)) fail('当前没有可结束的专注。');
      focus.status = 'cancelled';
      break;
    case 'pack':
      if (away(state)) fail('等看山回来再整理行囊吧。');
      if (!FOOD_IDS.includes(data.food) || !['add','remove'].includes(data.method)) fail('找不到这件食物。');
      if (data.method === 'remove') {
        const index = state.bag.lastIndexOf(data.food);
        if (index >= 0) state.bag.splice(index,1);
      } else {
        if (state.bag.length >= 3) fail('行囊只能放三件食物。');
        if (state.bag.filter(item => item === data.food).length >= state.inventory[data.food])
          fail('这件食物已经都放进去了。');
        state.bag.push(data.food);
      }
      if (['idle','prepared'].includes(trip.status)) trip.status = state.bag.length ? 'prepared' : 'idle';
      break;
    case 'depart':
      if (away(state)) fail('看山已经在路上了。');
      if (activeFocus(state)) fail('先结束这段专注，再送看山出门。');
      if (trip.delivery === 'pending') fail('上一封信还在投递，请稍等。');
      depart(state, now, random, id(), false);
      break;
    case 'claim': {
      const index = state.gifts.findIndex(gift => gift.id === data.id);
      if (index < 0) break;
      for (const item of state.gifts[index].items) state.inventory[item]++;
      state.gifts.splice(index, 1);
      break;
    }
    case 'retry-post':
      if (trip.delivery !== 'error') break;
      trip.delivery = 'pending';
      break;
    case 'read':
    case 'save': {
      const card = state.postcards.find(item => item.id === data.id);
      if (!card) fail('这封信已不在信箱里。');
      if (action.type === 'read') card.read = true;
      else card.saved = data.saved === true;
      break;
    }
    case 'settings':
      if (typeof data.demo === 'boolean' && data.demo !== state.demo) {
        state.demo = data.demo;
        if (!away(state)) state.nextTripAt = restUntil(state, now);
      }
      if (typeof data.auto === 'boolean' && data.auto !== state.auto) {
        state.auto = data.auto;
        if (state.auto && !away(state)) state.nextTripAt = restUntil(state, now);
      }
      break;
    default:
      fail('无法完成该操作。');
  }
  state.version++;
  return state;
}

export function remaining(focus, now) {
  return Math.max(0, Math.ceil((focus.status === 'running' ? focus.endsAt-now : focus.status === 'paused' ? focus.left : 0) / 1000));
}

export function animation(state, now) {
  if (away(state)) return 'traveling';
  if (state.interactionUntil > now) return 'happy';
  if (state.focus.status === 'running') return 'focusing';
  if (state.focus.status === 'paused') return 'paused';
  if (state.focus.status === 'completed' && now - state.focus.completedAt < 10000) return 'celebrating';
  if (state.trip.status === 'returned' && now - state.trip.returnedAt < 36000) return 'returned';
  const index = Math.floor(Math.max(0, now - state.domesticAt) / 27000) % 4;
  return ['idle','exploring','reading','sleeping'][index];
}

export function snapshot(state, now, options = {}) {
  const current = structuredClone(state);
  current.server_time = new Date(now).toISOString();
  current.serverTime = now;
  current.animation_id = animation(state, now);
  current.location = away(state) ? 'traveling' : 'home';
  current.state_version = state.version;
  current.unread_postcards = unread(state);
  current.focus.remaining_seconds = remaining(state.focus,now);
  if (state.focus.endsAt && activeFocus(state)) current.focus.ends_at = new Date(state.focus.endsAt).toISOString();
  current.capabilities = options;
  return current;
}

export function demoReply(text, state) {
  if (/去哪|旅行|出门|回来|在家/.test(text)) {
    return away(state) ? `我在${DESTINATIONS[state.trip.topic]?.place || '外面'}走走。有新见闻就记下来，等回来给你看。` : '我在小屋呢。帘子开着，窗边那一小块地毯还晒得暖暖的。';
  }
  if (/食物|小鱼干|库存|吃啥/.test(text)) {
    const stocks = FOOD_IDS.filter(food=>state.inventory[food]>0).map(food=>FOOD[food]+' '+state.inventory[food]+' 份');
    return stocks.length ? `柜里还有 ${stocks.join('、')}。` : '食物柜暂时空了。';
  }
  if (/专注|学习|工作/.test(text)) return away(state) ? '我还在外面。你可以先从专注页开始，我回去再陪你坐一会儿。' : '你可以先挑一件想做的事。去专注页定个时间，我就在这里翻书。';
  if (/累|难过|烦|忙/.test(text)) return '先坐一会儿也行。我今天在窗边发了好久的呆，茶还温着。';
  if (/信|明信片/.test(text)) return unread(state) ? '门口的信箱还有没拆的信，你想看的时候去拿就好。' : '信箱里的信都拆过啦。下回我遇见什么好玩的，再给你写。';
  return '我在。你想问问我去了哪儿，还是一起坐会儿？';
}
