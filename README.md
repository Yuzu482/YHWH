# ![YHWH · 多代理协作与任务交接](.readme-assets/hero-zh.svg)

[![简体中文](.readme-assets/zh.svg)](README.md) [![English](.readme-assets/en.svg)](README.en.md) [![Apache 2.0 许可证](.readme-assets/license.svg)](LICENSE) [![发布版本](.readme-assets/releases.svg)](https://github.com/Yuzu482/YHWH/releases)

YHWH 帮助多个编码代理在同一仓库分工。主代理划定写入范围、安排交接，最后验收代码。可直接使用 [Codex 原生工作流](docs/native-codex-workflow.md)，也可接入 [Pi 网关](docs/pi-portable-installation.md)管理模型路由、写入锁和审查记录。

## ![](.readme-assets/planner.svg) 哪些任务可以同时改代码？

下载并打开[离线规划器](https://github.com/Yuzu482/YHWH/releases/download/scope-planner-preview-1/scope-planner.html)。一个 HTML 文件，无需密钥。v0.15.3 安装包未包含此工具。[15 秒演示与双语试用包](https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1) · [源文件](docs/scope-planner.html)

<p>
  <a href="https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1">
    <picture>
      <source media="(max-width: 600px)" srcset="https://raw.githubusercontent.com/Yuzu482/YHWH/main/.readme-assets/planner-mobile-zh.png">
      <img src=".readme-assets/planner-zh.png" alt="规划器示例。API、Web、Docs 在第一批，Types 在第二批，因为 API 的目录范围包含 types.ts。" width="1124">
    </picture>
  </a>
</p>

API 负责 `src/api/**`，其中包含 Types 要改的 `types.ts`，两者需要分批。如果 API 只改路由，点 **试试把 API 缩小到 routes.ts**，四项任务就能排进同一批。

规划器只比较声明的写入路径，不读取仓库、不加锁、不派单。仍需核对读取依赖、共享输出和权限。[保存计划、复制交接清单或在 CI 中检查](docs/scope-planner.md)

<details>
<summary>在终端试跑 · Node.js 22+</summary>

在仓库根目录运行。第二条命令使用网页保存的计划。

```sh
node payload/pi-dispatch/scripts/plan-scopes.mjs --demo
node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
```

无需 npm 依赖。使用 `--check` 时，有重叠返回 `2`，无重叠返回 `0`。输入错误返回 `1`。

</details>

## ![](.readme-assets/codex.svg) 用 Codex 分工

启用原生子代理后，备份配置，再审阅并合并[全局规则片段](templates/codex-native/AGENTS.fragment.md)。[角色模板](templates/codex-native/agent-presets/templates.toml)按顺序组合特质，覆盖调研、规划、实施、验证和审查。

1. 在主会话记录角色、可用工具、目录和共享输出，尽早启动独立任务。
2. 每个范围同时只有一位写入者。主代理继续自己的工作，等待依赖时设定时限。
3. 交接前，确认原负责人和相关后台进程已停写，记录检查结果。主代理集成并验收。

权限、工具和沙箱由当前用户及宿主管理。[生成角色与派单示例](docs/native-codex-workflow.md)

## ![](.readme-assets/gateway.svg) 用 Pi 管理写入与审查

1. 在支持硬件虚拟化的 Windows 11 x64 上准备 Git、WSL2 和网络访问。
2. 从[发布页](https://github.com/Yuzu482/YHWH/releases/latest)下载 `YHWH-OneClick-*.zip`，核对同页校验值。解压后运行 `Install-YHWH.cmd`，选择允许网关访问的目录。单文件安装脚本支持 `-PlanOnly` 预览。
3. 在目标宿主导入生成的 MCP 配置，登录或配置所选模型服务，核验连通性与授权。

[安装、升级、Tunnel 与卸载](docs/pi-portable-installation.md) · [Claude Code、OpenCode、DeepSeek Harness 等宿主](docs/host-integration.md) · [生命树与 Pi 角色](docs/pi-role-presets.md) · [执行约束](docs/worker-enforcement.md)

## ![](.readme-assets/guide.svg) 文档与验证

- [工作流图](.readme-assets/workflow-zh.svg) · [运行与验收](docs/workflow-operations.md#简体中文) · [安全边界](SECURITY-HARDENING.md) · [验证记录](VERIFICATION.md)
- [架构历史](docs/architecture-history.md) · [发布记录](https://github.com/Yuzu482/YHWH/releases) · [第三方清单](THIRD_PARTY.md)

YHWH 自有代码、文档和配置采用 [Apache-2.0](LICENSE)。[版权说明](NOTICE)
