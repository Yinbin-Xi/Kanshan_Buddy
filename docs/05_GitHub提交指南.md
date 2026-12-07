# 05 GitHub 提交指南

本目录 `Kanshan_Buddy_GitHub_提交包/` 是为仓库整理好的独立副本，**原始硬件与软件目录未被修改**。

## 1. 提交包内容

```text
Kanshan_Buddy_GitHub_提交包/
├── README.md                 # 仓库首页
├── .gitignore                # 排除依赖、构建产物、本地数据
├── software/desktop/         # Electron 桌宠 + 小屋全栈源码
├── hardware/esp32/           # ESP-IDF 固件源码
├── demo/kanshan-buddy-demo.mp4
└── docs/                     # 产品、环境、架构、硬件、提交文档
```

约 28 MB，最大单文件约 8.3 MB（演示视频），低于 GitHub 100 MB 单文件限制。

## 2. 未纳入仓库的内容

以下内容属于运行产物或本机数据，已通过整理时排除 + `.gitignore` 双重忽略：

| 内容 | 原因 |
| --- | --- |
| `Companion.exe`、`*.dll`、`*.pak`、Electron 运行时 | 二进制体积大，放在 Releases |
| `runtime/node.exe` | 便携版内置运行时，约 91 MB |
| `看山桌宠_作品提交包.zip` 等 210 MB 压缩包 | 超出仓库合理体积，走 Releases |
| `build/`、`sdkconfig`、`*.elf`、`*.bin` | ESP-IDF 构建产物 |
| `node_modules/` | 依赖目录 |
| `*.sqlite`、`*.sqlite-wal`、`*.sqlite-shm` | 本机存档与隐私数据 |
| `.env`、日志、`.vscode/` | 可能包含密钥或本机路径 |

> 桌宠与小屋的语音资源（`ui/assets/voice/*.wav`、`cottage/frontend/worlds/tts-*.mp3`）是运行所需素材，已保留在仓库中。

## 3. 推荐提交流程（保留现有仓库历史与 Release）

你的仓库已存在：<https://github.com/Yinbin-Xi/Kanshan_Buddy>

推荐先克隆，再把整理包内容复制进去，而不是重新 `git init`：

```powershell
# 1. 克隆现有仓库
cd D:\Personal_Files\my_files\codex_files\02_比赛项目\07_知乎黑客松
git clone https://github.com/Yinbin-Xi/Kanshan_Buddy.git
cd Kanshan_Buddy

# 2. 复制整理包内容（覆盖 README，但不会删除现有 index.html / desktop.html）
$src = "D:\Personal_Files\my_files\codex_files\02_比赛项目\07_知乎黑客松\Kanshan_Buddy_GitHub_提交包"
robocopy $src . /E /XD ".git" /NFL /NDL /NJH /NJS /NP

# 3. 查看变更
git status --short

# 4. 提交
git add .
git commit -m "feat: add full software and hardware source with docs"

# 5. 推送
git push origin main
```

要点：

- **不要删除仓库根目录已有的 `index.html`、`desktop.html`**。GitHub Pages 正在使用它们；本提交包不包含这两个文件，复制时不会覆盖。
- 如果仓库默认分支不是 `main`，把最后一条改为实际分支名（如 `master`）。
- 推送需要 GitHub 账号授权：推荐使用 Git Credential Manager 浏览器登录，或在 GitHub 生成 Personal Access Token 作为密码。**不要把 Token 发到聊天或写进仓库。**
- 如果 `git push` 提示非快进：

  ```powershell
  git pull --rebase origin main
  git push origin main
  ```

## 4. 如果你坚持全新初始化（不推荐）

只有在确认要丢弃现有历史时才这样做：

```powershell
cd "D:\Personal_Files\my_files\codex_files\02_比赛项目\07_知乎黑客松\Kanshan_Buddy_GitHub_提交包"
git init
git add .
git commit -m "feat: Kanshan Buddy full source"
git branch -M main
git remote add origin https://github.com/Yinbin-Xi/Kanshan_Buddy.git
git push -u origin main --force
```

`--force` 会覆盖远端历史，且可能影响现有 Release/Pages 关联，不建议使用。

## 5. Releases 与 Pages

### 5.1 Releases

现有 Release：`Kanshan_Buddy_V1.0`。建议在 Release 说明中补充：

- 完整源码仓库链接；
- 运行环境与快速开始（指向 `docs/02_运行环境.md`）；
- 演示视频（仓库内 `demo/kanshan-buddy-demo.mp4`，也可作为 Release 附件上传）。

上传附件：GitHub 仓库 → Releases → 编辑 `Kanshan_Buddy_V1.0` → 拖入 `Kanshan_Buddy_V1.0.zip` 或演示视频 → Update release。

### 5.2 GitHub Pages

当前 Pages 使用仓库根目录的 `index.html` 部署。本提交包不会删除它；如果之后要更新网页演示：

1. 用最新的 `看山-桌面互动版.html` 替换根目录 `index.html`；
2. 或把网页放到 `web/`，在 Settings → Pages 中把目录改为 `/web`。

## 6. 提交前检查清单

```powershell
# 确认没有本地数据/密钥被跟踪
git status --short
git ls-files | Select-String -Pattern "\.env$|\.sqlite|node_modules|runtime/|/build/|\.exe$|\.dll$|\.pak$"

# 查看最大的 10 个文件
Get-ChildItem -Recurse -File | Sort-Object Length -Descending |
  Select-Object -First 10 @{n='MB';e={[math]::Round($_.Length/1MB,2)}},FullName
```

- [ ] `README.md` 中图片、视频、文档链接可点击
- [ ] 没有 `.env`、SQLite、日志、真实密钥
- [ ] 没有 `Companion.exe`、`runtime/`、`build/`
- [ ] 单文件 < 100 MB，仓库 < 1 GB
- [ ] `software/desktop/cottage` 可 `npm test` 通过
- [ ] `hardware/esp32` 可按文档构建（可选）
- [ ] Release 与 Pages 仍可访问

## 7. 建议的提交说明

```text
feat: 看山桌宠完整软硬件源码与文档

- 新增 Windows 桌宠与小屋全栈源码（Electron + Node.js 24 + SQLite）
- 新增 ESP32-S3 实体桌宠 ESP-IDF 固件源码
- 新增产品说明、运行环境、软件架构、硬件说明与提交指南
- 补充双世界演示视频与 README 配图
```

## 8. 作品表单填写

- 代码仓库链接：`https://github.com/Yinbin-Xi/Kanshan_Buddy`
- 在线体验：`https://yinbin-xi.github.io/Kanshan_Buddy/demo.html`（根地址会跳转到源码仓库）
- 可运行版本：Releases 中的 `Kanshan_Buddy_V1.0`
- 演示视频：仓库 `demo/kanshan-buddy-demo.mp4`，或 Release 附件
