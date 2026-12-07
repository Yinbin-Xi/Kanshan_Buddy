# 看山桌宠 · Kanshan Buddy

> 知乎黑客松 S3 · 数字伙伴赛道  
> 把知乎，带到桌边；也从屏幕，走到手心。

<p align="center">
  <img src="docs/images/cover.jpg" alt="看山桌宠" width="100%">
</p>

<p align="center">
  <a href="demo/kanshan-buddy-demo.mp4">双世界演示视频</a> ·
  <a href="https://yinbin-xi.github.io/Kanshan_Buddy/demo.html">在线网页版</a> ·
  <a href="https://github.com/Yinbin-Xi/Kanshan_Buddy/releases">Windows 下载</a>
</p>

## 项目简介

看山桌宠是一个「桌面软件 + Web 小屋 + ESP32 实体屏」三端联动的数字伙伴原型：

- **Windows 桌宠**常驻屏幕一角，可拖拽、贴边探头、摸头互动、语音回应、专注计时、剪贴板知乎伴读。
- **看山的小屋**是一个全屏长卷 Web 空间，把陪伴、专注、旅行、明信片和知乎问答串成完整体验闭环。
- **ESP32-S3 实体桌宠**把同一份小屋状态映射到 3.2 寸彩屏、触摸、扬声器和麦克风，让虚拟伙伴落到物理桌面。

项目为知乎黑客松 S3 数字伙伴赛道作品，包含可运行的 Windows 便携版、完整前后端源码与 ESP-IDF 固件源码。

## 核心亮点

- **桌面即入口**：透明无边框桌宠，支持 40%–100% 缩放、六款底座主题、贴边半身探头、`Alt + K` 全局对话、剪贴板知乎轻提示。
- **小屋完整闭环**：小屋 → 专注 → 旅行 → 明信片 → 聊天，同一份状态在桌面端、网页端和实体屏之间同步。
- **真实知乎连接**：配置知乎 Access Secret 后可拉取热榜、搜索、直答，并把相关原文带回明信片；无密钥时自动降级为精选样例，不白屏。
- **双世界演示**：`01 虚拟世界` 展示 Windows 桌宠与小屋，`02 物理世界` 展示 ESP32 实体屏、按键、声音和触摸互动。
- **工程可复现**：软件源码无第三方 npm 运行时依赖，使用 Node.js 24 内置 HTTP 与 SQLite；硬件使用 ESP-IDF 5.x，接线、构建、烧录步骤完整。

## 双世界演示

| 章节 | 内容 | 入口 |
| --- | --- | --- |
| 01 虚拟世界 | Windows 桌宠、看山的小屋、知乎聊天、旅行明信片 | [演示视频](demo/kanshan-buddy-demo.mp4) |
| 02 物理世界 | ESP32-S3 实体屏、FEED/PAT/VOICE 按键、场景切换、扬声器 | [硬件说明](docs/04_硬件说明.md) |

<p align="center">
  <img src="docs/images/software-desktop.jpg" alt="桌面桌宠" width="32%">
  <img src="docs/images/software-cottage.jpg" alt="看山的小屋" width="32%">
  <img src="docs/images/hardware-esp32.jpg" alt="ESP32 实体桌宠" width="32%">
</p>

## 仓库结构

```text
.
├── README.md
├── software/
│   └── desktop/                 # Electron 桌宠 + 小屋全栈源码
│       ├── main.cjs             # Electron 主进程
│       ├── cottage.cjs          # 小屋进程守护与 safeStorage 密钥管理
│       ├── preload.cjs          # 安全上下文桥接
│       ├── transport.cjs        # 远程 HTTP + WSS 联调通道
│       ├── desktop-layout.cjs   # 窗口尺寸与拖拽坐标
│       ├── ui/                  # 桌面看山前端（含 gait.js 步态引擎）
│       ├── cottage/             # 小屋后端 + 前端 + SQLite 引擎
│       ├── fixtures/            # 远程联调事件样例
│       └── tools/               # 素材批处理脚本
├── hardware/
│   └── esp32/                   # ESP-IDF 固件（ESP32-S3）
│       ├── main/                # 显示、触摸、音频、宠物引擎、网页控制
│       ├── CMakeLists.txt
│       ├── partitions.csv
│       ├── sdkconfig.defaults
│       ├── cottage-bridge.mjs   # 小屋与实体屏联调桥
│       └── README.md            # 接线、配网、烧录详细说明
├── demo/
│   └── kanshan-buddy-demo.mp4   # 双世界演示视频
└── docs/
    ├── 01_产品说明.md
    ├── 02_运行环境.md
    ├── 03_软件架构.md
    ├── 04_硬件说明.md
    ├── 05_GitHub提交指南.md
    └── images/
```

## 快速开始

### 方式一：直接体验 Windows 便携版（推荐）

1. 打开 [Releases](https://github.com/Yinbin-Xi/Kanshan_Buddy/releases) 下载 `Kanshan_Buddy_V1.0`。
2. 解压整个目录，双击 `Companion.exe`。
3. 桌宠常驻桌面；双击看山或点击底座「回小屋」进入小屋。

便携版已内置 Node.js 24、SQLite 和小屋服务，无需安装环境。

### 方式二：在线预览小屋

直接访问 GitHub Pages 在线体验：<https://yinbin-xi.github.io/Kanshan_Buddy/demo.html>（仓库根地址会自动跳转到源码仓库）

### 方式三：从源码运行小屋

```bash
cd software/desktop/cottage
npm start
# 浏览器打开 http://127.0.0.1:4173
```

无第三方 npm 依赖，要求 Node.js ≥ 24。默认使用 `node:sqlite` 写入本地 `kanshan.sqlite`。

### 方式四：从源码运行 Windows 桌宠

```bash
cd software/desktop
npm install --save-dev electron@45.6.1

# PowerShell：让桌宠找到 Node 24 来启动小屋服务
$env:KANSHAN_NODE = "C:\Program Files\nodejs\node.exe"

npx electron .
```

桌宠会通过 `cottage.cjs` 自动拉起 `software/desktop/cottage/backend/server.mjs`，端口随机分配，仅监听 `127.0.0.1`。

### 方式五：编译 ESP32 固件

```bash
cd hardware/esp32
idf.py set-target esp32s3
idf.py build
idf.py -p COM5 flash monitor
```

接线、配网、触摸与音频说明见 [硬件说明](docs/04_硬件说明.md) 与 [hardware/esp32/README.md](hardware/esp32/README.md)。

## 运行环境

| 模块 | 环境 | 说明 |
| --- | --- | --- |
| Windows 桌宠 | Windows 10/11 x64 | 便携版内置 Electron 45.6.1 与 Node.js 24.23.0 |
| 小屋服务 | Node.js ≥ 24 | 使用内置 `node:http`、`node:sqlite`，无 npm 运行时依赖 |
| 小屋前端 | Chrome / Edge 最新版 | 原生 HTML / CSS / ES Modules |
| 实体桌宠 | ESP-IDF 5.x，target `esp32s3` | 2 MB Flash，单应用分区，不支持 OTA |
| 可选工具 | Python 3.10+、FFmpeg、edge-tts | 仅用于重新生成语音、素材和演示视频，运行不需要 |

完整环境、环境变量和常见问题见 [运行环境](docs/02_运行环境.md)。

## 系统架构

```mermaid
flowchart LR
  U[用户] -->|点击 / 拖拽 / 对话| P[Electron 桌宠]
  P -->|打开| C[看山的小屋 Web]
  C -->|node:sqlite| DB[(本地存档)]
  C <-->|HTTP / WSS| R[远程联调服务]
  C <-->|配对码 + Bearer Token| E[ESP32-S3 实体桌宠]
  C <-->|知乎 OpenAPI| Z[知乎]
  P -->|专注 / 旅行 / 信箱快照| C
```

- 桌宠主进程负责窗口、透明穿透、贴边、全局快捷键和剪贴板监听。
- 小屋服务负责状态机、SQLite 持久化、知乎代理、旅行/明信片与设备配对。
- 实体屏通过 `GET /api/state` 轮询快照，通过 `POST /api/action` 触发互动与专注。
- 远程联调保留 `focus.start`、`pet.react`、`state.snapshot`、`card.ready`、`device.ack`、`focus.done` 事件。

详见 [软件架构](docs/03_软件架构.md)。

## 关键接口

| 接口 | 方法 | 用途 |
| --- | --- | --- |
| `/api/state` | GET | 读取小屋快照（支持 Bearer Token 设备身份） |
| `/api/action` | POST | 互动、专注、旅行、领取等统一写操作 |
| `/api/chat` | POST | 知乎搜索 / 直答 / 离线样例聊天 |
| `/api/zhihu/hot` | GET | 知乎热榜（带缓存与降级） |
| `/api/device/code` | POST | 浏览器生成 6 位设备配对码 |
| `/api/device/pair` | POST | 设备用配对码兑换 Bearer Token |

设备权限仅包含 `touch`、`start`、`pause`、`resume`、`cancel`，不返回信件正文与聊天内容。

## 文档索引

- [01 产品说明](docs/01_产品说明.md)：背景、用户场景、体验闭环与评审看点
- [02 运行环境](docs/02_运行环境.md)：环境版本、源码运行、环境变量与常见问题
- [03 软件架构](docs/03_软件架构.md)：模块、数据流、接口、安全与测试
- [04 硬件说明](docs/04_硬件说明.md)：BOM、接线、构建烧录、配网与联调
- [05 GitHub 提交指南](docs/05_GitHub提交指南.md)：提交物清单、推送流程与检查清单

## 素材与许可

- 「刘看山」角色与「知乎」相关标识归知乎所有，本项目仅用于知乎黑客松 S3 评审与学习交流。
- 小屋中的部分风景照片来自 Wikimedia Commons，遵循各自 CC BY-SA 许可，来源与作者见 `software/desktop/cottage/docs/ANIMATIONS.md` 与页面内署名。
- 演示视频中的配乐为项目自制氛围音乐；桌宠与小屋语音由项目使用 Edge TTS 生成。
- 本仓库未声明开源许可证；如需复用代码，请先联系作者。

## 作者

- GitHub：[@Yinbin-Xi](https://github.com/Yinbin-Xi)
- 作品：看山桌宠 · Kanshan Buddy
- 赛事：知乎黑客松 S3 · 数字伙伴赛道
