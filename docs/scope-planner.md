# 写入范围规划器

[English](scope-planner.en.md) · [返回 YHWH](../README.md)

四个任务准备同时开始。API 负责整个 `src/api/**`，Types 要改 `src/api/types.ts`。谁应该等一等？

## 试一次交接

1. 下载 [scope-planner.html](scope-planner.html)，用现代浏览器打开本地文件。GitHub 文件页显示源码，请用右上角的下载按钮。无需安装 Pi、配置模型或联网。可在本地地址末尾加 `#zh` 或 `#en` 指定语言。
2. 初始计划将 API、Web、Docs 排进第一批，Types 等 API 停写后再接手。如果 API 只改路由，点击 **试试把 API 缩小到 routes.ts**。四项任务的写入路径不再相交，因此可以同批。只有实际工作能缩小范围时才这样改。
3. 点击 **载入示例**，把 Types 连续上移两次。现在 Types 先写，API 在第二批。点眼睛把任务标为只读，网页会暂存原路径，再点可恢复。只读任务仍可能需要等待输入。
4. 每行输入一个相对路径。用 **交接清单** 预览、复制或下载 Markdown（`yhwh-handoff.md`）。用 **保存计划** 下载可重新导入的 `yhwh-plan.json`。**查看结果 JSON** 可复制或下载计算结果（`yhwh-result.json`），不能作为计划导入。

数据只在当前页面处理。刷新后恢复示例，请提前保存计划。分享前检查任务名和路径是否适合公开。保存时只读任务的写入范围为 `[]`，不会保存暂存的旧路径。

## 计划格式

将下列内容保存为 `yhwh-plan.json` 即可复现初始示例。

```json
{
  "caseSensitive": false,
  "tasks": [
    { "name": "API",   "writeScope": ["src/api/**"] },
    { "name": "Web",   "writeScope": ["src/web/**"] },
    { "name": "Types", "writeScope": ["src/api/types.ts"] },
    { "name": "Docs",  "writeScope": ["docs/**"] }
  ]
}
```

- 文件为 UTF-8 JSON，最大 256 KiB。顶层仅接受必填的 `tasks` 和可选的布尔值 `caseSensitive`。按优先顺序列出 1 至 32 个任务。
- 每个任务仅含 `name` 和 `writeScope`。任务名长度为 1 至 64，首尾不留空白，按 Unicode NFC 规范化后忽略大小写判重。路径大小写设置不影响任务名。
- `writeScope` 必须是数组，最多 32 条路径。显式写 `[]` 表示不写入。缺少字段、空白行和同一任务内重复的路径会报错。仅填写 `src` 匹配该路径本身。要覆盖目录及其后代，写 `src/**`。这不会匹配 `src-old/a.ts`。
- 每条路径最长 500，最多 64 段。长度按 UTF-16 代码单元计算。以工作区为根，用 `/` 分隔。只支持末尾的 `/**`，不接受盘符、反斜杠、绝对路径、空段、`.`、`..`、版本控制目录、控制字符等。为便于跨平台使用，部分设备名、符号及以点或空格结尾的路径段也会被拒绝。
- 路径按 NFC 比较，默认转成小写。确认工作区区分大小写时才开启 `caseSensitive`。两个相同的路径、目录与其后代、相交的目录范围都构成重叠。程序不会解析符号链接或探测文件系统。

## 终端与 CI

在仓库根目录用 Node.js 22 或更新版本运行，无需 npm 依赖。最后一行演示 POSIX shell 标准输入。

```sh
node payload/pi-dispatch/scripts/plan-scopes.mjs --demo
node payload/pi-dispatch/scripts/plan-scopes.mjs yhwh-plan.json
node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
node payload/pi-dispatch/scripts/plan-scopes.mjs --check - < yhwh-plan.json
```

标准输出为 JSON，包含 `version: 1`、`advisory: true`、`caseSensitive`、按顺序排列的 `batches` 和 `conflicts`。每对重叠任务仅展示第一组匹配路径（`first`、`second`、`firstPath`、`secondPath`）。每个任务进入所有较早冲突任务完成后的最早一批。若 A 与 B 相交，B 与 C 相交，即便 A 与 C 不相交，按 A、B、C 的输入顺序也需要三批。

| 情况 | 默认 | 加 `--check` |
| --- | ---: | ---: |
| 有效且无重叠 | 0 | 0 |
| 有效但存在重叠 | 0 | 2 |
| 文件、格式或参数错误 | 1 | 1 |

出错时错误信息写入标准错误。若有 `row` 或 `line`，分别指任务序号和任务内的路径序号，从 1 开始。

若要求所有写入都能同时开始，可在已检出仓库、已提供 Node.js 和计划文件的 CI 作业中加入以下步骤。上面的示例会以 `2` 退出。若允许分批交接，移除 `--check` 后查看建议即可。

```yaml
- name: Check proposed parallel writes
  run: node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
```

## 怎样使用建议

本工具只比较同一工作区内声明的写入路径。它不扫描仓库、不授予权限、不加锁、不派单，也不判断读取依赖、生成文件和外部共享输出。主代理应确认真实范围、前一位写入者和相关进程已经停写，并核对宿主授权与[实际执行约束](worker-enforcement.md)。计划 JSON 不能直接作为 Pi 任务请求。

维护者修改[规划逻辑](../payload/pi-dispatch/scripts/scope-planner.mjs)或[标志](../.readme-assets/mark.svg)后，运行 `node install/Sync-ScopePlanner.mjs` 更新单文件页面，再运行 `node install/Sync-ScopePlanner.mjs --check` 和 `node --test payload/pi-dispatch/tests/scope-planner.test.mjs`。
