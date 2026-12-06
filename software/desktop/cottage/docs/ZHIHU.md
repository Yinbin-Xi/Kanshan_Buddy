# 知乎开放能力与看山工作台

## 领取 800 美元工作台额度

打开[赛事 Token 领取页](https://kstation-token.event.zhihu.com/)，用参赛的知乎账号登记。在同一页下载看山工作台的 macOS 或 Windows 版。页面写明预计 24 小时内开通，之后用登记时的同一账号登录工作台使用。可以用工作台额度让 Agent 辅助写代码、调试和阅读你提供的 `zhihu-cli-skill.zip` 接口资料。

公开说明确认的是工作台内的用法。当前没有查到该补贴可作为自建 Demo 的运行时模型 API 密钥，或可抵扣数据开放平台调用的说明。热榜、站内搜索和直答通过知乎数据开放平台的 Access Secret 认证，当前账号的业务额度请看个人中心的用量统计。

[赛事技术支持](https://hackathon-s3.event.zhihu.com/) · [工作台额度领取与下载](https://kstation-token.event.zhihu.com/) · [知乎开放平台个人中心](https://developer.zhihu.com/profile)

## 让自己的小屋调用真实知乎

1. 在[知乎开放平台个人中心](https://developer.zhihu.com/profile)登录，申请新的 Access Secret。
2. 解压工程后，在 `kanshan` 目录复制 `.env.example` 为 `.env`。把凭证填在本机文件的 `ZHIHU_ACCESS_SECRET=` 后面。分享工程请使用交付的 ZIP，密钥只留在私有环境。
3. 运行 `npm run zhihu:check` 查看 Access Secret 对应账号的热榜、搜索和直答日额度。查询额度本身不消耗业务额度。
4. 用 `npm start` 启动或重启，再访问 `http://127.0.0.1:4173`。小屋里可看热榜便签，聊天里点「知乎今天大家都在关心什么？」和「第一次观鸟怎么入门？」。直接输入的问题默认查知乎。角色开场问题仍能询问看山的日常状态。

服务端走官方 HTTP，项目运行无需安装 CLI。双击打开的 HTML 提供离线示例，实时请求由工程版服务器发起。短期限额和实际模型权限由官方按账号返回。直答默认使用 `zhida-fast-1p5`，有对应授权时可通过 `ZHIHU_ZHIDA_MODEL` 修改。

| 功能 | 体验 |
| --- | --- |
| 热榜便签 | 打开小屋后自动展示榜首，点击开场问题在聊天看前几条。服务端共享 20 分钟缓存，上次真实热榜会保存在本机数据库里，重启后仍可回看。 |
| 知乎问答 | 服务端只提交这次要查的提问和所需资料。先搜知乎回答，额度可用时让直答组织答案。直答不可用时直接显示搜索结果、答主与摘要。 |
| 旅行信件 | 按看山自行选择的城市搜索相关知乎文章，接口受限时使用该城市预选的原文。 |
| 日常聊天 | 聊旅行状态和专注等原有能力。另配通用模型环境变量后可启用云端闲聊。 |

[热榜 API](https://developer.zhihu.com/docs?key=hot_list) · [站内搜索 API](https://developer.zhihu.com/docs?key=zhihu_search) · [直答 API](https://developer.zhihu.com/docs?key=zhida) · [额度查询 API](https://developer.zhihu.com/docs?key=quota)

## S3 手册额度与账号实查

手册公布的是赛事单用户调用上限，开放平台的 `TotalQuota` 查询返回当日限免总量。此版先检查限免余额再调用。2026 年 12 月 5 日，这个凭证的额度返回如下。

| 能力 | 手册公布的日上限 | 账号日免费额度 | 实查剩余 |
| --- | ---: | ---: | ---: |
| 知乎站内搜索 | 5000 | 10 | 7 |
| 全网搜索 | 5000 | 10 | 10 |
| 热榜 | 100 | 2 | 0 |
| 直答 | 100 | 2 | 0 |

S3 技术指南列出的准备动作为安装专用 Skill 和配置开放平台 Access Secret，两步均已完成。指南把 OAuth 定义为应用登录与获取授权用户数据的能力。回到报名用的知乎账号，可核对个人中心「用量统计」与参赛状态，请赛事技术答疑群确认参赛专属额度是否已经绑定。公开手册没有说明更换同账号 Access Secret 会提高额度。

[手册的知乎平台能力接入](https://pcnsiq9mmnww.feishu.cn/wiki/W1DVwHiJSigXq1k6ys7cHTuOnBe#G0H8de2DkomWlExZBqUcqldrnSe) · [S3 技术指南](https://rcnmkynuc7as.feishu.cn/wiki/WrJswoU8EiFbkzkzSuWcl9iDnom) · [开放平台服务价格和限免说明](https://developer.zhihu.com/docs?key=billing_price)
