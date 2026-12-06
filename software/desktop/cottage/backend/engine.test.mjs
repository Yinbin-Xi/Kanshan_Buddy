import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, apply, advance, remaining, animation, deliver, unread, snapshot } from '../frontend/engine.mjs';
import { normalizeZhihu } from './providers.mjs';

const time = 1800000000000;
const deterministic = {random:()=>.2,id:()=> 'example-01'};
const run = (state,type,data = {},now=time) => apply(state,{type,data},now,deterministic);

test('暂停、恢复、结算以时间戳为准，重复推进只发一次奖励', () => {
  const state = createState(time,true);
  run(state,'start',{minutes:1});
  run(state,'pause',{},time+20000);
  assert.equal(remaining(state.focus,time+300000),40);
  assert.equal(advance(state,time+300000,deterministic),false);
  run(state,'resume',{},time+300000);
  assert.equal(remaining(state.focus,time+310000),30);
  assert.equal(advance(state,time+340000,deterministic),true);
  assert.equal(advance(state,time+340001,deterministic),false);
  assert.equal(state.inventory.fish,3);
  assert.deepEqual(state.stats,{sessions:1,minutes:1});
});

test('取消专注没有奖励，专注期间拒绝主动和自主出门', () => {
  const state = createState(time,true);
  run(state,'start',{minutes:25});
  assert.throws(()=>run(state,'depart'),/先结束/);
  advance(state,time+120000,deterministic);
  assert.equal(state.trip.status,'idle');
  run(state,'cancel',{},time+121000);
  advance(state,time+122000,deterministic);
  assert.equal(state.inventory.fish,2);
  assert.equal(state.stats.sessions,0);
  assert.equal(state.trip.automatic,true);
});

test('主动出门只扣一次库存，途中寄信，回来礼物领取幂等', () => {
  const state = createState(time,true);
  run(state,'pack',{food:'fish',method:'add'});
  run(state,'pack',{food:'fish',method:'remove'});
  run(state,'pack',{food:'bread',method:'add'});
  assert.equal(state.inventory.bread,1);
  assert.throws(()=>run(state,'pack',{food:'bread',method:'add'}),/都放进去了/);
  run(state,'depart');
  assert.throws(()=>run(state,'depart'),/已经在路上/);
  assert.equal(state.inventory.bread,0);
  assert.deepEqual(state.bag,[]);
  advance(state,time+11000,deterministic);
  assert.equal(state.trip.status,'traveling');
  assert.equal(animation(state,time+11000),'traveling');
  assert.equal(unread(state),2);
  assert.equal(state.postcards[0].kind,'sample');
  advance(state,time+24000,deterministic);
  assert.equal(state.trip.status,'returned');
  const [{id,items:[gift]}] = state.gifts;
  const before = state.inventory[gift];
  run(state,'claim',{id});
  run(state,'claim',{id});
  assert.equal(state.inventory[gift],before+1);
  assert.equal(state.postcards.length,2);
});

test('无行囊也会自主旅行，旅行中仍能专注', () => {
  const state = createState(time,true);
  advance(state,state.nextTripAt,deterministic);
  assert.equal(state.trip.automatic,true);
  assert.equal(state.inventory.fish,2);
  run(state,'start',{minutes:25},state.trip.startAt);
  assert.equal(animation(state,state.trip.startAt),'traveling');
  advance(state,state.trip.endAt,deterministic);
  assert.equal(animation(state,state.trip.endAt),'focusing');
});

test('真实搜索失败保留旅行；重试同一个任务最多投递一次', () => {
  const state = createState(time,true);
  run(state,'depart');
  advance(state,time+12000,{...deterministic,hasZhihu:true});
  assert.equal(state.trip.delivery,'pending');
  assert.equal(deliver(state,'example-01',time+12010,{error:true}),true);
  assert.equal(state.trip.status,'traveling');
  assert.equal(unread(state),1);
  advance(state,time+24000,{...deterministic,hasZhihu:true});
  assert.equal(state.trip.status,'returned');
  run(state,'retry-post');
  const postcard = {kind:'zhihu',body:'山里寄来一封信。'};
  assert.equal(deliver(state,'example-01',time+25000,postcard),true);
  assert.equal(deliver(state,'example-01',time+25001,postcard),false);
  assert.equal(unread(state),2);
  assert.equal(snapshot(state,time+25001).location,'home');
});

test('知乎响应校验，保留真实链接，丢弃不安全或非内容链接', () => {
  const url = 'https://zhuanlan.zhihu.com/p/460328169';
  assert.deepEqual(normalizeZhihu({Code:0,Data:{List:[
    {Title:'<em>观鸟</em>', ContentText:'资料', AuthorName:'作者', Url:url},
    {Title:'其他内容', Url:'https://zhihu.example/p/460328169'},
    {Title:'无效链接', Url:'javascript:alert(1)'}
  ]}}),[{title:'观鸟',excerpt:'资料',author:'作者',url,provider:'知乎'}]);
  assert.throws(()=>normalizeZhihu({Code:20001,Message:'auth'}),/鉴权失败/);
});

test('正式旅行固定一小时，由看山选城市并按时间记下奇遇', () => {
  const state = createState(time);
  state.interests = ['shanghai'];
  apply(state,{type:'depart',data:{topic:'shanghai'}},time,{random:()=>0,id:()=> 'beijing-trip'});
  assert.equal(state.trip.topic,'beijing');
  assert.equal(state.trip.endAt-state.trip.startAt,3600000);
  assert.equal(state.trip.notedEncounters,0);
  advance(state,time+900000,deterministic);
  assert.equal(state.trip.notedEncounters,1);
  advance(state,time+3600000,deterministic);
  assert.equal(state.trip.status,'returned');
  assert.equal(state.journeys[0].encounters.length,2);
  assert.equal(state.fragments.beijing.tripId,'beijing-trip');
  advance(state,time+3600000,deterministic);
  assert.equal(state.journeys.length,1);
  assert.equal(Object.keys(state.fragments).length,1);
});

test('新城市碎片不重复，能恢复旧档的食物柜，食物带回有独立概率', () => {
  const state = createState(time,true);
  state.inventory = {fish:2,bread:1,berry:1};
  state.auto = false;
  advance(state,time,deterministic);
  assert.equal(state.inventory.chestnut,1);
  assert.equal(state.inventory.cheese,0);
  for (let i=0;i<12;i++) {
    const start = time+i*24000;
    apply(state,{type:'depart'},start,{random:()=>.96,id:()=> 'trip-'+i});
    assert.equal(state.trip.gifts.length,0);
    advance(state,start+24000,deterministic);
  }
  assert.equal(Object.keys(state.fragments).length,12);
  assert.equal(state.journeys.length,12);
  assert.equal(state.gifts.length,0);
  const lastCity = state.trip.topic;
  const start = time+12*24000;
  apply(state,{type:'depart'},start,{random:()=>.05,id:()=> 'trip-12'});
  assert.notEqual(state.trip.topic,lastCity);
  assert.equal(new Set(state.trip.gifts).size,2);
  advance(state,start+24000,deterministic);
  assert.equal(state.gifts.length,1);
  assert.equal(Object.keys(state.fragments).length,12);
});

test('真实库存投喂扣减食物并增长亲密度，演示模式支持 15 秒路演快专注', () => {
  const state = createState(time,true);
  const beforeFish = state.inventory.fish;
  const beforeBond = state.care.bond;
  run(state,'feed',{food:'fish'});
  assert.equal(state.inventory.fish, beforeFish - 1);
  assert.ok(state.care.bond > beforeBond);
  run(state,'start',{seconds:15});
  assert.equal(state.focus.duration, 15);
  assert.equal(advance(state, time + 15000, deterministic), true);
  assert.equal(state.focus.status, 'completed');
  assert.equal(state.inventory.fish, beforeFish);
});
