# 桌面屏联调

网页服务端保存同一份小屋状态。浏览器凭匿名 cookie 区分访客，设备用配对令牌读取同一快照、触发宠物互动和控制专注。浏览器内的「桌面屏预览」是共享状态的模拟器。

## 上电与配对

1. 开启 Web 服务，用电脑或手机浏览器访问它。打开「桌面屏预览」，生成六位配对码。
2. 设备的 Wi-Fi 连上同一局域网。以电脑的局域网 IP 和端口作服务地址，调用 `POST /api/device/pair`，发送 JSON `{"code":"123456"}`。
3. 将返回的 `token` 保存在设备自己的配置区。有效配对码可兑换一次，五分钟过期。
4. 轮询 `GET /api/state`，请求带 `Authorization: Bearer <token>`。推荐 2 秒轮询，屏幕在两次响应之间用本地单调时钟插值。
5. 若 HTTP 返回 401，等待配对；若网络不可达，保持最后一次安全动画或显示断线状态。恢复后拉取完整快照。

## 快照字段

| 字段 | 类型 | 显示约定 |
| --- | --- | --- |
| `pet_id` | 字符串 | 同一小屋的稳定标识 |
| `state_version` | 整数 | 单调递增，客户端丢弃较旧版本 |
| `server_time` | ISO UTC | 同版本时用时间字段判断新旧 |
| `location` | `home`、`traveling` | 在家与外出独立于专注 |
| `animation_id` | 字符串 | 由统一本地状态机计算，资源表见 [角色与动画](ANIMATIONS.md) |
| `focus.status` | 字符串 | `idle`、`running`、`paused`、`completed`、`cancelled` |
| `focus.remaining_seconds` | 非负整数 | 暂停时保持这一数值 |
| `focus.ends_at` | ISO UTC，可缺省 | 活跃任务的结束时间，运行时根据此字段或服务端剩余秒数显示 |
| `trip.status` | 字符串 | `idle`、`prepared`、`traveling`、`returned` |
| `unread_postcards` | 非负整数 | 信箱未读数量 |
| `inventory` | 对象 | `fish`、`bread`、`berry`、`chestnut`、`cookie`、`apple`、`cheese` 库存 |

## 写操作

- `POST /api/action` 统一提交 JSON，包含 `type`、`data`、`requestId`。
- 设备可以调用 `touch`、`start`、`pause`、`resume`、`cancel`。开始专注时参数形如 `{"type":"start","data":{"minutes":25},"requestId":"device-boot-session-00001"}`。
- 每次不同操作用新的请求编号；网络失败重发同一个操作时复用原编号。最近 160 个成功写请求去重，业务状态同时保护单次计时结算、单次旅行扣减和单次领取。
- (网页) 其他动作包括 `pack`、`depart`、`claim`、`retry-post`、`read`、`save`、`settings`、`reset`。状态冲突返回 `{"error":"中文错误说明"}`，可以拉新快照再决定是否重试。
- `POST /api/device/code` 仅浏览器可调用。配对令牌的访问范围限于小屋状态和上述五个设备动作，设备响应不带信件正文和聊天。
