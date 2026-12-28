# Tra²

`dsh-tra2` 是一个面向 DeepSeek Harness（DSH）的模型行为记录插件，目前处于设计阶段。

模型何时自己动手，何时把任务交给子智能体？这样的选择效果如何？

Tra² 复用 DSH 的会话日志，在任务执行时按需补充日志中难以还原的事实和关联。这些记录可用于事后评价模型表现、积累评测样本。

## 名字的由来

**Tra**jectory（行为轨迹）× **Tra**ce（追踪记录）。两个词都以 **Tra** 开头，相乘就是 **Tra²**。

[设计](docs/design.md) · [术语](docs/glossary.md) · [测试](docs/testing.md)
