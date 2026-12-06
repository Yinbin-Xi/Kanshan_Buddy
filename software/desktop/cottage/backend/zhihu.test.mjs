import test from 'node:test';
import assert from 'node:assert/strict';
import { createZhihuClient, normalizeHot } from './zhihu.mjs';
import { zhihuReply } from './providers.mjs';
import { HOT_QUESTION, chatMode } from '../frontend/content.mjs';

const fixtureTitle = '第一次观鸟，可以从哪里开始？';
const fixtureUrl = 'https://www.zhihu.com/answer/187001';
const rows = [{Title:fixtureTitle,Url:fixtureUrl,AuthorName:'例示答主',ContentText:'先留意身边的鸟',Summary:'观鸟经验'}];
const wrap = items => ({Code:0,Data:{Items:items}});

test('热榜保留上游排名，只展示可信的知乎原文链接', () => {
  assert.deepEqual(normalizeHot(wrap([
    {Title:'非知乎',Url:'https://example.org/question/123'},
    ...rows,
    {...rows[0],Url:'https://www.zhihu.com:8443/answer/187001'},
    ...rows
  ])),[{title:fixtureTitle,url:fixtureUrl,provider:'知乎',rank:2,excerpt:'观鸟经验'}]);
});

test('多人同时打开小屋只请求一次热榜；失败后保留带时间的缓存', async () => {
  let hits = 0;
  let instant = 1780000000000;
  const client = createZhihuClient({secret:'fixture-secret',now:()=>instant,fetcher:(url, options) => {
    assert.equal(url.href,'https://developer.zhihu.com/api/v1/content/hot_list?Limit=10');
    assert.equal(options.headers['X-Request-Timestamp'],String(Math.floor(instant/1000)));
    assert.equal(options.headers.Authorization,'Bearer fixture-secret');
    return Promise.resolve(++hits === 1 ? Response.json(wrap(rows)) : Response.json({}, {status:429}));
  }});
  const [first, second] = await Promise.all([client.hot(),client.hot()]);
  assert.deepEqual(first,second);
  assert.equal(first.status,'live');
  instant += 5*60000;
  await client.hot();
  assert.equal(hits,1);
  instant += 20*60000;
  const stale = await client.hot();
  assert.deepEqual(stale,{...first,status:'stale'});
  await client.hot();
  assert.equal(hits,2);
});

test('用户问题先搜索后直答，参数按官方契约，引用保留单独回答链接与作者', async () => {
  const seen = [];
  const query = '第一次观鸟怎么入门？';
  const client = createZhihuClient({secret:'fixture-secret',fetcher:async (url,options)=>{
    seen.push(url.pathname);
    if (url.pathname.endsWith('zhihu_search')) {
      assert.equal(url.searchParams.get('Query'),query);
      return Response.json(wrap(rows));
    }
    assert.equal(options.method,'POST');
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body).sort(),['messages','model','stream']);
    assert.equal(body.model,'zhida-fast-1p5');
    assert.deepEqual(JSON.parse(body.messages[1].content).references,[{id:1,title:fixtureTitle,author:'例示答主',excerpt:'先留意身边的鸟'}]);
    return Response.json({choices:[{message:{content:'先观察附近的鸟。[1]'}}]});
  }});
  const result = await zhihuReply(query,'zhihu',client);
  assert.deepEqual(seen,['/api/v1/content/zhihu_search','/v1/chat/completions']);
  assert.equal(result.kind,'zhida');
  assert.equal(result.sources[0].url,fixtureUrl);
  assert.match(result.text,/\[1\]/);
});

test('直答额度不足时返回实际站内结果；离线样例标识独立', async () => {
  const client = createZhihuClient({secret:'fixture-secret',fetcher:async url=>
    url.pathname.endsWith('zhihu_search') ? Response.json(wrap(rows)) : Response.json({}, {status:429})
  });
  const searchOnly = await zhihuReply('观鸟','zhihu',client);
  assert.equal(searchOnly.kind,'search');
  assert.equal(searchOnly.sources[0].excerpt,'先留意身边的鸟');
  const sample = await zhihuReply(HOT_QUESTION,'hot',createZhihuClient());
  assert.equal(sample.kind,'sample');
  assert.ok(sample.sources.length);
  assert.equal(chatMode(HOT_QUESTION,'chat'),'hot');
  assert.equal(chatMode('知乎上有没有观鸟经验？','chat'),'zhihu');
  assert.equal(chatMode('陪我专注一会儿','chat'),'chat');
});

test('带回知乎文章时略过回答，找不到文章就用预选的知乎原文', async () => {
  const answer = {title:'一条知乎回答',url:fixtureUrl};
  const article = {title:'公园观鸟笔记',url:'https://zhuanlan.zhihu.com/p/70000001',author:'例示作者',excerpt:'到熟悉的公园看看。'};
  const {writePostcard} = await import('./providers.mjs');
  const card = await writePostcard('birds',{search:async()=>[answer,article]});
  assert.equal(card.kind,'zhihu');
  assert.equal(card.source.url,article.url);
  assert.equal(card.excerpt,article.excerpt);
  const picked = await writePostcard('birds',{search:async()=>[answer]});
  assert.equal(picked.kind,'selected');
  assert.match(picked.source.url,/^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+$/);
  const error = await writePostcard('birds',{search:async()=>{throw new Error('内容服务断开');}});
  assert.deepEqual(error,picked);
});

test('免费直答与热榜额度已用完时只调用搜索，仍返回真实来源', async () => {
  const requested = [];
  const client = createZhihuClient({secret:'fixture-secret',freeQuotaOnly:true,fetcher:async url=>{
    requested.push(url.pathname);
    if (url.pathname.endsWith('/quota')) return Response.json({Code:0,Data:[
      {APIID:'hot_list',TotalQuota:2,RemainingQuota:0},
      {APIID:'zhihu_search',TotalQuota:10,RemainingQuota:1},
      {APIID:'zhida_openai',TotalQuota:2,RemainingQuota:0}
    ]});
    if (url.pathname.endsWith('zhihu_search')) return Response.json(wrap(rows));
    throw new Error('不得发出超额业务调用');
  }});
  const result = await zhihuReply('第一次观鸟怎么入门？','zhihu',client);
  assert.equal(result.kind,'search');
  assert.equal(result.sources[0].url,fixtureUrl);
  assert.doesNotMatch(result.text,/没回信|失败/);
  await assert.rejects(client.hot(),{code:'ZHIHU_FREE_QUOTA'});
  assert.deepEqual(requested,['/api/v1/quota','/api/v1/content/zhihu_search']);
});
