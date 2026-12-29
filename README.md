# Tra²

`dsh-tra2` 是一个面向 DeepSeek Harness（DSH）的模型行为记录插件，当前版本提供插件入口和采集模块的加载机制，尚未实现具体采集和数据保存。

模型何时自己动手，何时把任务交给子智能体？这样的选择效果如何？

Tra² 复用 DSH 的会话日志，在任务执行时按需补充日志中难以还原的事实和关联。这些记录可用于事后评价模型表现、积累评测样本。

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

[插件入口](src/index.ts) 中的 `collectors` 列表登记内置采集模块。每个模块是一个具备唯一 `name` 和 `apply(ctx)` 的 Cordis 子插件。通过 [插件配置](cordis.patch.yml) 中的 `config.modules` 选择要启用的模块，默认列表为空。插件卸载时，Cordis 会清理子插件注册的钩子和资源。

## 名字的由来

**Tra**jectory（行为轨迹）× **Tra**ce（追踪记录）。两个词都以 **Tra** 开头，相乘就是 **Tra²**。

[设计](docs/design.md) · [术语](docs/glossary.md) · [测试](docs/testing.md)
