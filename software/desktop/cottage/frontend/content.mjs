import { TRAVEL_CITIES } from './cities.mjs';

export const FOOD = {
  fish:'小鱼干', bread:'吐司', berry:'山莓', chestnut:'烤栗子',
  cookie:'蜂蜜饼', apple:'苹果片', cheese:'奶酪块'
};
export const STARTER_FOOD = {fish:2,bread:1,berry:1,chestnut:1,cookie:0,apple:1,cheese:0};
export const TOPICS = {
  birds: {
    title: '山路上的鸟鸣', query: '城市公园 自然观鸟入门', place: '山雀小径',
    body: '沿着石阶走了一会儿，听见树上有动静。等我停下脚步，才看清枝头蹲着两只小家伙。下次散步，不妨也给自己留一点站着不动的时间。',
    source: {title:'广州最佳观鸟季到了，能看到比大熊猫还珍稀的鸟儿', url:'https://zhuanlan.zhihu.com/p/460328169', provider:'知乎'}
  },
  leaves: {
    title: '口袋里的秋天', query: '为什么秋天树叶会变色 叶绿素', place: '银杏坡',
    body: '路上拾了一枚扇子一样的叶子。我没舍得把它装进包里，怕压皱，就夹在信里了。你那边的叶子也变黄了吗？',
    source: {title:'叶绿素知识的拓展与归纳', url:'https://www.zhihu.com/tardis/bd/art/682239550', provider:'知乎'}
  },
  sky: {
    title: '在坡顶等月亮', query: '月球 观测 月相 明暗交界', place: '望月坡',
    body: '我在山顶坐了一会儿。天色暗下来以后，远处人家的灯一盏一盏亮起来。我画了一条回家的路，免得看月亮看得太入迷。',
    source: {title:'2026年天文望远镜选购推荐丨天文望远镜怎么选？小白入门推荐指南（1000、2000、3000、4000、5000 各价位天文望远镜推荐）', url:'https://zhuanlan.zhihu.com/p/353246745', provider:'知乎'}
  }
};
export const DESTINATIONS = {...TOPICS,...TRAVEL_CITIES};

export const ENCOUNTERS = {
  birds: [
    ['一声陌生的鸟叫','看山停下来找声音，发现树枝上的小鸟也在歪头看它。'],
    ['歇脚的石头','石头被太阳晒得很暖。看山坐到影子挪过鞋尖，才想起还要赶路。'],
    ['被风吹走的羽毛','看山追了几步，羽毛最后落在草丛里。它蹲下看了看，留给了草丛。']
  ],
  leaves: [
    ['叶子做的小伞','飘起了细雨。看山顶着一片大叶子走，后来还是躲进了亭子。'],
    ['迎面落下的栗子','一颗栗子壳滚到脚边，看山绕开刺，再把它往路边轻轻推了推。'],
    ['松鼠藏粮','树根旁有个小坑。松鼠发现它在看，抱着果子换了一棵树。']
  ],
  sky: [
    ['还没亮灯的小路','天刚暗下来，路边先亮了一只萤火虫。看山站在原地等它飞走。'],
    ['月亮躲进云里','看山刚抬头，月亮就被云遮住了。等再露出来，它已经把背包当成了靠垫。'],
    ['坡顶的风声','风吹过草尖，听着像翻书。看山把手里的纸按住，慢慢写完了这封信。']
  ]
};
export const WELCOME = {
  id:'welcome', title:'给新邻居的一封信', place:'小屋', kind:'welcome', read:false, saved:false,
  body:'我把桌子搬到了窗边。下午太阳照进来的时候，正好能晒到地毯。你忙你的，有空就来坐坐。下次出门，我从路上给你寄信。'
};

export const HOT_QUESTION = '知乎今天大家都在关心什么？';
export const STARTER_QUESTIONS = [
  {text:HOT_QUESTION,mode:'hot'},
  {text:'第一次观鸟怎么入门？',mode:'zhihu'},
  {text:'你今天去哪儿了？',mode:'chat'},
  {text:'陪我专注一会儿',mode:'chat'}
];
export const HOT_PREVIEW = {
  status:'sample',
  items:[
    {rank:1, ...TOPICS.birds.source, excerpt:'候鸟迁徙季来临，从家门口的湿地与公园开始认识第一只林鸟。'},
    {rank:2, ...TOPICS.leaves.source, excerpt:'入秋降温后叶绿素分解，花青素与胡萝卜素如何把树林染成金红。'},
    {rank:3, title:'上海黄浦江边上骑行、跑步、citywalk的2条线路强烈推荐', url:'https://zhuanlan.zhihu.com/p/719186925', provider:'知乎', excerpt:'吹着江风看晚灯一盏盏亮起来，适合周末慢下来的滨江路线。'},
    {rank:4, title:'故宫不累脚玩法！寄存行李+游玩路线', url:'https://zhuanlan.zhihu.com/p/2032843549838943084', provider:'知乎', excerpt:'沿着中轴线与红墙光影慢慢走，避开拥挤人流的省力动线。'},
    {rank:5, ...TOPICS.sky.source, excerpt:'从肉眼看月相明暗交界线，到挑选第一台入门望远镜的实用指南。'}
  ]
};

export function chatMode(question, mode) {
  const hot = /知乎.{0,28}(热榜|热搜|热点|都在关心|都在聊|讨论什么|关注什么|热门)|热榜|热搜/.test(question);
  if (mode === 'hot' || hot) return 'hot';
  if (mode === 'zhihu' || /(?:知乎|知友).{0,22}(?:搜|查|找|回答|怎么说|怎么看|有没有|经验|观点)|(?:搜|查|找).{0,10}(?:知乎|知友)/.test(question))
    return 'zhihu';
  return 'chat';
}

export function sampleZhihuReply(question, mode) {
  if (mode === 'hot') return {
    text:'我帮你把知乎上大家常翻的几篇高赞精选抄在便签上啦：[1] 适合周末去公园尝试自然观鸟，[2] 讲清了秋天树叶变黄的原理，[3] 和 [4] 则是很舒服的城市漫步路线。想先翻哪一篇？',
    sources:HOT_PREVIEW.items,kind:'sample'
  };
  if (/观鸟|鸟鸣|辨鸟/.test(question)) return {
    text:'第一次观鸟不用急着买昂贵器材，先去附近的城市公园或湿地，在林缘水边安静站几分钟 [1]。留意鸟的体型大小、羽色块面、叫声节奏和停落高度，回家再对照图鉴慢慢认名字就很开心。',
    sources:[{...TOPICS.birds.source, author:'知乎自然科普精选', excerpt:'在熟悉的公园停下脚步，观察鸟的体形、叫声与活动习性。'}],kind:'sample'
  };
  if (/叶|叶绿素|秋/.test(question)) return {
    text:'入秋日照变短、气温降低后，叶片里的叶绿素会逐渐分解退场，原本被盖住的叶黄素与胡萝卜素就显露成明亮的金黄色 [1]；像枫树还会合成花青素变成红叶。下次捡到银杏叶可以夹进书页里。',
    sources:[{...TOPICS.leaves.source, author:'植物生理专栏', excerpt:'秋日低温与光照变化促使叶绿素降解，类胡萝卜素显现出温暖秋色。'}],kind:'sample'
  };
  if (/专注|学习|番茄|效率|拖延/.test(question)) return {
    text:'进入状态最难的是头五分钟。先把桌面只留当前一件事，定一个 25 分钟的番茄钟，告诉自己「只先做完这一小段」[1]；休息时站起来看看远处的云或喝口温水，大脑反而记得更牢。',
    sources:[{title:'如何用最小阻力法开启深度专注？知友实践总结', url:'https://www.zhihu.com/question/27580346', provider:'知乎', author:'知乎学习话题优秀答主', excerpt:'降低启动摩擦力，用固定仪式感与短周期正反馈替代枯燥硬撑。'}],kind:'sample'
  };
  if (/成都|北京|上海|杭州|旅行|漫步|citywalk/i.test(question)) return {
    text:'去一座城市散步，最舒服的往往不是赶景点打卡，而是挑一条老街、江边或公园茶馆慢慢走 [1][2]。比如在北外滩等晚灯亮起，或者去成都老茶馆听一声竹椅响，见闻会自己找上门来。',
    sources:[
      {title:'上海黄浦江边上骑行、跑步、citywalk的2条线路强烈推荐', url:'https://zhuanlan.zhihu.com/p/719186925', provider:'知乎', author:'城市漫步指南', excerpt:'沿着江岸微风漫步，看对岸建筑群与水波光影交织。'},
      {title:'来一场城市微旅行，成都15家新店走起！', url:'https://zhuanlan.zhihu.com/p/370041728', provider:'知乎', author:'川西生活志', excerpt:'钻进青砖老巷与竹影茶铺，感受慢半拍的烟火日常。'}
    ],kind:'sample'
  };
  return {
    text:'我翻了翻手头的知乎剪报，给你挑了两篇很有意思的精选讨论 [1][2]。如果在设置里填入知乎 Access Secret 接通实时接口，你问任何新问题我都能现场去知乎帮你搜并总结啦。',
    sources:HOT_PREVIEW.items.slice(0,2),kind:'sample'
  };
}

export const POSES = {
  idle:'./assets/pose-idle.webp',
  exploring:'./assets/pose-curious.webp',
  reading:'./assets/pose-read.webp',
  focusing:'./assets/pose-read.webp',
  paused:'./assets/pose-seated.webp',
  sleeping:'./assets/pose-sleep.webp',
  happy:'./assets/pose-nuzzle.webp',
  celebrating:'./assets/pose-stretch.webp',
  returned:'./assets/pose-envelope.webp',
  traveling:'./assets/pose-back.webp',
  wave:'./assets/pose-wave.webp',
  cheer:'./assets/pose-cheer.webp'
};

export const COTTAGE_VIEWS = [
  {id:'meadow',name:'草原',group:'自然',image:'./assets/view-meadow.webp'},
  {id:'snow',name:'雪原',group:'自然',image:'./assets/view-snow.webp'},
  {id:'coast',name:'海岸',group:'自然',image:'./assets/view-coast.webp'},
  {id:'stars',name:'星夜',group:'自然',image:'./assets/view-stars.webp'},
  {id:'shanghai',name:'上海',group:'城市',image:'./assets/view-shanghai.webp'},
  {id:'beijing',name:'北京',group:'城市',image:'./assets/view-beijing.webp'},
  {id:'xinjiang',name:'新疆',group:'城市',image:'./assets/view-xinjiang.webp'},
  {id:'chengdu',name:'成都',group:'城市',image:'./assets/view-chengdu.webp'},
  {id:'hangzhou',name:'杭州',group:'城市',image:'./assets/view-hangzhou.webp'},
  {id:'xian',name:'西安',group:'城市',image:'./assets/view-xian.webp'},
  {id:'chongqing',name:'重庆',group:'城市',image:'./assets/view-chongqing.webp'},
  {id:'suzhou',name:'苏州',group:'城市',image:'./assets/view-suzhou.webp'},
  {id:'nanjing',name:'南京',group:'城市',image:'./assets/view-nanjing.webp'},
  {id:'guangzhou',name:'广州',group:'城市',image:'./assets/view-guangzhou.webp'},
  {id:'xiamen',name:'厦门',group:'城市',image:'./assets/view-xiamen.webp'},
  {id:'qingdao',name:'青岛',group:'城市',image:'./assets/view-qingdao.webp'},
  {id:'dali',name:'大理',group:'城市',image:'./assets/view-dali.webp'}
];

export function isZhihuArticle(source) {
  try {
    const url = new URL(source.url);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      ((url.hostname === 'zhuanlan.zhihu.com' && /^\/p\/\d+\/?$/.test(url.pathname)) ||
       (url.hostname === 'www.zhihu.com' && /^\/tardis\/(?:bd|zm)\/art\/\d+\/?$/.test(url.pathname)));
  } catch {
    return false;
  }
}

export function selectedPostcard(topic, kind = 'sample') {
  return {kind,body:DESTINATIONS[topic].body,source:DESTINATIONS[topic].source};
}
