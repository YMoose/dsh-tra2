# Tra²

`dsh-tra2` 是一组面向 DeepSeek Harness（DSH）的模型行为采集插件。

模型何时自己动手，何时把任务交给子智能体？这样的选择效果如何？

Tra² 复用 DSH 的会话日志，在任务执行时按需补充日志中难以还原的事实和关联。这些记录可用于事后评价模型表现、积累评测样本。

## 采集插件

所有采集插件默认关闭。加载 Tra² 插件包后，可在 DSH 的插件管理中按需启用。

- [消息投递关联](docs/collectors/send-message.md)

## 本地开发

插件使用 TypeScript（ESM）编写，通过 `tsc` 编译到 `dist/`。使用 Node.js 24 在项目根目录安装开发依赖并运行检查与测试。

```sh
npm ci
npm run typecheck
npm test
npm run check:build
npm run seam:check
npm run seam:verify
```

修改与 DSH 的接口依赖后，运行 `npm run seam:update` 同步更新 [coupling.json](coupling.json)。

安装 DSH 后，可用以下命令检查本地插件的入口路径（需先执行 `npm run build`）。该命令只输出组合后的配置。

```sh
dsh headless --patch ./cordis.patch.yml --dump-config
```

每个采集插件在 [src/collectors/](src/collectors/) 中独立实现，复用 [src/shared/](src/shared/) 中的记录定义和写入函数。新增插件时，在 [cordis.patch.yml](cordis.patch.yml) 中登记独立条目，默认停用，并在 [docs/collectors/](docs/collectors/) 中说明采集范围和关联依据。

## 名字的由来

**Tra**jectory（行为轨迹）× **Tra**ce（追踪记录）。两个词都以 **Tra** 开头，相乘就是 **Tra²**。

[设计](docs/design.md) · [术语](docs/glossary.md) · [待验证场景](docs/todo.md)
