# 消息投递关联

`send_message` 采集插件将发送方的工具调用与接收方会话中的消息关联起来。

在 DSH 0.4.0-rc.1 中，`send_message` 工具的结构化返回值包含接收方消息标识（`messageId`）。发送方原生主日志中的 `tool/result` 只保留投递提示，未保存这个标识。

## 启用方式

插件依赖 DSH 的 `storageDomain` 服务，默认关闭。加载 Tra² 插件包后，在 DSH 中启用 `tra2-send-message` 条目，也可以在当前 DSH 配置的 `cordis.patch.yml` 中添加以下覆盖项。

```yaml
- id: tra2-send-message
  disabled: false
```

旧版的 `tra2` 条目和 `config.modules` 列表已移除。若旧配置中启用了 `send_message`，升级时请改用上面的独立条目。

## 采集范围

插件监听 `tools/result` 钩子。每次 `send_message` 成功返回且所需标识有效时，插件生成一条投递记录。工具失败或所需标识无效时，插件跳过该次调用。插件不保存消息正文和工具参数。

## 记录格式

投递记录的类型为 `send_message/receipt`。除[公共字段](../design.md#补充记录)外，记录还包含以下关联标识。

- `sessionId` 标识发送方会话。
- `callId` 标识本次工具调用。
- `rootCallId` 标识最外层的工具调用，仅在与 `callId` 不同时保留。
- `messageId` 取自工具的结构化返回值，标识接收方会话中的消息。

## 数据保存

插件将记录写入本地存储域 `tra2_send_message` 的 `links` 表，以记录的 `id` 为键。使用 JSON 后端时，每条记录保存在后端根目录下的 `tra2_send_message/links/<id>.json`。

插件启动时打开存储。若无法打开，插件报告启动失败。停用时，插件等待已提交的写入完成后关闭存储。

## 核对投递关系

1. 用 `sessionId` 和 `callId` 在发送方原生主日志中定位工具调用。
2. 在接收方原生主日志中找到 `data.id` 与 `messageId` 相同的 `user/message` 事件。
3. 核对该事件的 `data.source.senderSessionId` 与记录中的 `sessionId` 是否一致。

即使接收方和消息正文相同，每次投递也按各自的 `messageId` 区分。投递回执不能证明接收方已经读取或处理消息。
