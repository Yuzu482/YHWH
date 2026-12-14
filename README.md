# ![YHWH · 多代理协作与任务交接](.readme-assets/hero-zh.svg)

[![简体中文](.readme-assets/zh.svg)](README.md) [![English](.readme-assets/en.svg)](README.en.md) [![Apache 2.0 许可证](.readme-assets/license.svg)](LICENSE) [![发布版本](.readme-assets/releases.svg)](https://github.com/Yuzu482/YHWH/releases)

YHWH 让几个编码代理在同一个仓库里各干各的活，互不踩脚。由一个主代理来分配：谁改哪些文件、什么时候交接，最后由它把关验收。

有两种用法：

- **[Codex 原生工作流](docs/native-codex-workflow.md)**：已经在用 Codex、想马上开始，就选这条。不需要安装网关，合并规则片段、选好角色就能分工。
- **[Pi 网关](docs/pi-portable-installation.md)**：需要写入锁、审查记录或多模型路由时再加装。目前只支持 Windows 11 x64，也能接入 Claude Code、OpenCode 等宿主。

![工作流图。主代理确定范围与路线，交给 Codex 原生或 Pi 网关执行，最后回到主会话集成与验收。](.readme-assets/workflow-zh.svg)

## ![](.readme-assets/codex.svg) Codex 原生工作流

先在 Codex 里开启原生子代理，备份好现有配置，然后读一遍[全局规则片段](templates/codex-native/AGENTS.fragment.md)，合并进你的配置。[角色模板](templates/codex-native/agent-presets/templates.toml)提供了调研、规划、实施、验证和审查五种角色，每种由几项特质按顺序组合而成。

1. 在主会话里写清每个角色能用哪些工具、能改哪些目录、要产出什么。互不依赖的任务尽早派出去。
2. 同一块范围同一时间只让一个代理写。主代理不必干等，可以继续做自己的事；需要等别人时，给等待设个时限。
3. 交接前，先确认上一位负责人和它的后台进程都已经停手，并把这次确认记下来。最后由主代理合并成果并验收。

权限、工具和沙箱仍由你和宿主管理。[生成角色与派单示例](docs/native-codex-workflow.md)

## ![](.readme-assets/gateway.svg) Pi 网关：写入锁、审查与模型路由

目前只支持 Windows 11 x64。

1. 准备一台开启了硬件虚拟化的 Windows 11 x64 电脑，装好 Git 和 WSL2，并确保能联网。
2. 从[发布页](https://github.com/Yuzu482/YHWH/releases/latest)下载 `YHWH-OneClick-*.zip`，先对照同一页面上的校验值确认文件完整。解压后运行 `Install-YHWH.cmd`，选好允许网关访问的目录。发布页还提供同版本的单文件脚本 `Install-YHWH-<版本>.ps1`，加上 `-PlanOnly` 运行，可以先看安装计划，不做任何改动。
3. 把生成的 MCP 配置导入你使用的宿主，登录或配置好要用的模型服务，再确认连接和授权都正常。

[安装、升级、Tunnel 与卸载](docs/pi-portable-installation.md) · [Claude Code、OpenCode、DeepSeek Harness 等宿主](docs/host-integration.md) · [生命树（Pi 的角色体系）与各角色说明](docs/pi-role-presets.md) · [执行约束](docs/worker-enforcement.md)

## ![](.readme-assets/planner.svg) 配套工具：哪些任务可以同时改代码？

派任务前，可以先用规划器看看各任务的写入范围有没有重叠。下载[离线规划器](https://github.com/Yuzu482/YHWH/releases/download/scope-planner-preview-1/scope-planner.html)，用浏览器打开就能用。它只是一个 HTML 文件，不需要任何密钥。目前它是单独发布的预览版，v0.15.3 安装包里还没有。[15 秒演示与双语试用包](https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1) · [源文件](docs/scope-planner.html)

<p>
  <a href="https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1">
    <picture>
      <source media="(max-width: 600px)" srcset="https://raw.githubusercontent.com/Yuzu482/YHWH/main/.readme-assets/planner-mobile-zh.png">
      <img src=".readme-assets/planner-zh.png" alt="规划器示例。API、Web、Docs 在第一批，Types 在第二批，因为 API 的目录范围包含 types.ts。" width="1124">
    </picture>
  </a>
</p>

上图中，API 任务要写整个 `src/api/**`，而 Types 任务要改的 `types.ts` 正好在里面，所以两者只能先后进行。如果 API 其实只动路由，点一下 **试试把 API 缩小到 routes.ts**，四项任务就能同时开工。

规划器只比对你填写的写入路径。它不会读取仓库，也不会加锁或派发任务，所以读取依赖、共享输出和权限仍要你自己确认。[保存计划、复制交接清单或在 CI 中检查](docs/scope-planner.md)

<details>
<summary>在终端试跑 · Node.js 22+</summary>

在仓库根目录运行。第二条命令检查的是你在网页里保存下来的计划。

```sh
node payload/pi-dispatch/scripts/plan-scopes.mjs --demo
node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
```

不需要安装任何 npm 依赖。`--check` 的退出码：没有重叠返回 `0`，输入有误返回 `1`，发现重叠返回 `2`。

</details>

## ![](.readme-assets/guide.svg) 文档与验证

- [运行与验收](docs/workflow-operations.md#简体中文) · [安全边界](SECURITY-HARDENING.md) · [验证记录](VERIFICATION.md)
- [架构历史](docs/architecture-history.md) · [发布记录](https://github.com/Yuzu482/YHWH/releases) · [第三方清单](THIRD_PARTY.md)

YHWH 自己的代码、文档和配置均以 [Apache-2.0](LICENSE) 许可发布。[版权说明](NOTICE)
