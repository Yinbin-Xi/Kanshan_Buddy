import { createZhihuClient } from './zhihu.mjs';

const client = createZhihuClient({secret:process.env.ZHIHU_ACCESS_SECRET});
try {
  if (!client.enabled) throw new Error('请先在本机 .env 设置 ZHIHU_ACCESS_SECRET。');
  const quotas = await client.quota();
  console.log('开放平台已响应。当前账号的免费额度如下。');
  console.table(quotas.map(({name,remaining,total})=>({能力:name,剩余:remaining,每日额度:total})));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
