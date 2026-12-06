# 软件源码

本目录是 Windows 桌宠与看山的小屋的完整源码。

```text
desktop/
├── main.cjs / preload.cjs / cottage.cjs / transport.cjs
├── ui/                 # 桌宠前端、步态引擎、21 段语音
├── cottage/            # 小屋后端、前端、SQLite 与测试
├── fixtures/           # 远程联调事件样例
├── tools/              # 素材批处理脚本
├── 交接说明.md         # 项目结构、流程与已知限制
└── 使用说明.md         # 面向体验者的操作说明
```

快速运行：

```bash
# 只跑小屋
cd desktop/cottage
npm start

# 跑桌宠（需要 Electron 45.x 与 Node.js 24）
cd desktop
npm install --save-dev electron@45.6.1
npx electron .
```

完整环境、环境变量与常见问题见 [`../docs/02_运行环境.md`](../docs/02_运行环境.md)。
