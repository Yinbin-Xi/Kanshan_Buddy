import { FOOD, DESTINATIONS, chatMode, sampleZhihuReply, isZhihuArticle, selectedPostcard } from '../frontend/content.mjs';
import { away, demoReply } from '../frontend/engine.mjs';
import { createZhihuClient } from './zhihu.mjs';

export { normalizeZhihu } from './zhihu.mjs';
const zhihu = createZhihuClient({
  secret:process.env.ZHIHU_ACCESS_SECRET,
  freeQuotaOnly:true,model:process.env.ZHIHU_ZHIDA_MODEL
});
export const hasZhihu = zhihu.enabled;
export const hasModel = Boolean(process.env.CHAT_API_URL && process.env.CHAT_MODEL && process.env.CHAT_API_KEY);
export const fetchHot = () => zhihu.hot();

export async function writePostcard(topic, service = zhihu) {
  if (!Object.hasOwn(DESTINATIONS,topic)) throw new Error('还没有选定旅行主题。');
  const destination = DESTINATIONS[topic];
  const results = await service.search(destination.query).catch(() => []);
  const article = results.find(source=>isZhihuArticle(source) &&
    (!destination.fragment || (source.title+' '+source.excerpt).includes(destination.place)));
  if (!article) return selectedPostcard(topic,'selected');
  const {excerpt,...source} = article;
  return {
    kind:'zhihu',source,excerpt,
    body:`路上遇到一个有意思的话题。我想把《${source.title}》带给你，等我回来一起翻翻。`
  };
}

export async function zhihuReply(question, mode, service = zhihu) {
  if (!service.enabled) return sampleZhihuReply(question,mode);
  if (mode === 'hot') {
    const hot = await service.hot();
    if (hot.status === 'sample' || hot.status === 'fallback') {
      return {...sampleZhihuReply(question,mode),text:hot.reason === 'quota'
        ? '今天的热榜更新次数用完了。这里有两篇可以先翻翻。'
        : '这里有两篇看山收着的知乎文章，可以先翻翻。'};
    }
    return {
      text:hot.status === 'stale' ? '这是我上次抄下来的热榜。新榜暂时连不上，你可以先看看这些。'
        : '我抄了几条知乎热榜上的问题和文章。想先翻哪一条？',
      sources:hot.items,kind:hot.status === 'stale' ? 'hot-stale' : 'hot',updatedAt:hot.updatedAt
    };
  }
  const sources = await service.search(question).then(items=>items.slice(0,4)).catch(error=>{
    if (error.code === 'ZHIHU_FREE_QUOTA') return null;
    throw error;
  });
  if (sources === null) return {text:'今天的知乎搜索次数用完了，可以去知乎继续找。',sources:[],kind:'search'};
  if (!sources.length) return {text:'这次没找到带原文链接的知乎回答。换个关键词再找找？',sources:[],kind:'search'};
  try {
    return {text:await service.answer(question,sources),sources,kind:'zhida'};
  } catch {
    return {
      text:'我找到了几条相关的知乎讨论。',
      sources,kind:'search'
    };
  }
}

export async function respond({messages,mode},state,{getHot = fetchHot} = {}) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 20 || messages.at(-1)?.role !== 'user')
    throw new Error('请先给看山写一句话。');
  const context = messages.slice(-10).map(msg => {
    if (!msg || !['user','assistant'].includes(msg.role) || typeof msg.text !== 'string' || !msg.text.trim() || msg.text.length > 2000)
      throw new Error('这段对话格式不正确。');
    return {role:msg.role,content:msg.text.trim().slice(0,850)};
  });
  const question = context.at(-1).content.slice(0,500);
  const intent = chatMode(question,mode);
  if (intent !== 'chat') {
    const reply = await zhihuReply(question,intent,intent === 'hot' ? {...zhihu,hot:getHot} : zhihu);
    if (state?.demo && reply.kind === 'search' && !reply.sources?.length) {
      const backup = sampleZhihuReply(question, intent);
      return {...backup, kind:'zhida-cached'};
    }
    return reply;
  }
  if (!hasModel) return {text:demoReply(question,state),sources:[]};

  const petStatus = away(state) ? `正在去${DESTINATIONS[state.trip.topic].place}旅行` : '在小屋';
  const inventory = Object.entries(FOOD).map(([id, label]) => `${label}${state.inventory[id] ?? 0}份`).join('，');
  const character = [
    '你是知乎的刘看山，一只住在窗边小屋的桌宠。口吻朴素、好奇、温和。用一到三句中文回应。偶尔聊你的日常。不要机械安慰或鼓励依赖。',
    `真实状态：${petStatus}。食物柜有${inventory}。专注状态：${state.focus.status}。你不能执行操作或猜测实际状态。`
  ].join('\n');
  const response = await fetch(process.env.CHAT_API_URL,{
    method:'POST',headers:{Authorization:`Bearer ${process.env.CHAT_API_KEY}`,'Content-Type':'application/json'},
    body:JSON.stringify({model:process.env.CHAT_MODEL,stream:false,max_tokens:270,messages:[{role:'system',content:character},...context]}),
    redirect:'error',signal:AbortSignal.timeout(8000)
  }).catch(()=>{throw new Error('聊天服务暂时连不上。');});
  if (!response.ok) throw new Error('聊天服务暂时不可用。');
  const reply = await response.json().catch(()=>null);
  const answer = reply?.choices?.[0]?.message?.content;
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('看山没有收到模型的回复，请重试。');
  return {text:answer.trim().slice(0,1000),sources:[]};
}
