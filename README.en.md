# ![YHWH · A workflow for coding agents](.readme-assets/hero-en.svg)

[![简体中文](.readme-assets/zh.svg)](README.md) [![English](.readme-assets/en.svg)](README.en.md) [![Apache 2.0 license](.readme-assets/license.svg)](LICENSE) [![Releases](.readme-assets/releases.svg)](https://github.com/Yuzu482/YHWH/releases)

YHWH helps coding agents share a repository. The primary agent assigns files, coordinates handoffs, and checks the final changes. Use the [native Codex workflow](docs/native-codex-workflow.en.md) or add the [Pi gateway](docs/pi-portable-installation.en.md) for model routing, write locks, and a review history.

## ![](.readme-assets/planner.svg) Which tasks can edit code together?

Download the [offline planner](https://github.com/Yuzu482/YHWH/releases/download/scope-planner-preview-1/scope-planner.html) and open it in a browser. One HTML file, no API key. The v0.15.3 installer predates this tool. [15-second demo and bilingual kit](https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1) · [Source](docs/scope-planner.html)

<p>
  <a href="https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1">
    <picture>
      <source media="(max-width: 600px)" srcset="https://raw.githubusercontent.com/Yuzu482/YHWH/main/.readme-assets/planner-mobile-en.png">
      <img src=".readme-assets/planner-en.png" alt="The planner puts API, Web and Docs in the first batch. Types waits because the API directory includes types.ts." width="1124">
    </picture>
  </a>
</p>

API covers `src/api/**`, which includes the `types.ts` file that Types needs to edit. The two tasks take turns. If API only edits routes, click **Try limiting API to routes.ts** to put all four tasks in one batch.

The planner compares declared write paths only. It never reads the repository, locks files, or dispatches tasks. Check read dependencies, shared outputs, and permissions separately. [Save a plan, copy handoff notes, or check a plan in CI](docs/scope-planner.en.md)

<details>
<summary>Try it in a terminal · Node.js 22+</summary>

Run at the repository root. The second command uses a plan saved from the browser.

```sh
node payload/pi-dispatch/scripts/plan-scopes.mjs --demo
node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
```

No npm dependencies are required. With `--check`, overlaps return `2` and disjoint writes return `0`. Invalid input returns `1`.

</details>

## ![](.readme-assets/codex.svg) Assign work in Codex

Enable native subagents, back up your configuration, then review and merge the [global rules fragment](templates/codex-native/AGENTS.fragment.md). The [role templates](templates/codex-native/agent-presets/templates.toml) combine ordered traits for research, planning, implementation, verification, and review.

1. Record each role, allowed tools, directories, and shared outputs in the main conversation. Start independent tasks early.
2. Keep one writer per scope at a time. The primary continues its own work and sets a time limit on waits.
3. Before a handoff, confirm that the previous owner and related background processes have stopped writing. Record the check. The primary integrates and accepts the work.

The user and host govern permissions, tools, and sandboxing. [Generate roles and try an assignment](docs/native-codex-workflow.en.md)

## ![](.readme-assets/gateway.svg) Manage writes and reviews with Pi

1. On Windows 11 x64 with hardware virtualization, prepare Git, WSL2, and network access.
2. Download `YHWH-OneClick-*.zip` from the [release page](https://github.com/Yuzu482/YHWH/releases/latest) and verify the published checksum. Extract it, run `Install-YHWH.cmd`, and choose the directories the gateway may access. The standalone installer supports `-PlanOnly` for a preview.
3. Import the generated MCP configuration into your host, sign in or configure the selected model service, and verify connectivity and authorization.

[Installation, upgrades, Tunnel, and removal](docs/pi-portable-installation.en.md) · [Claude Code, OpenCode, DeepSeek Harness, and other hosts](docs/host-integration.en.md) · [Tree of Life and Pi roles](docs/pi-role-presets.en.md) · [Worker enforcement](docs/worker-enforcement.en.md)

## ![](.readme-assets/guide.svg) Documentation and verification

- [Workflow diagram](.readme-assets/workflow-en.svg) · [Operations and acceptance](docs/workflow-operations.md#english) · [Security boundaries](SECURITY-HARDENING.md) · [Verification](VERIFICATION.md)
- [Architecture history](docs/architecture-history.md) · [Release history](https://github.com/Yuzu482/YHWH/releases) · [Third-party notices](THIRD_PARTY.en.md)

YHWH’s own code, documentation, and configuration are licensed under [Apache-2.0](LICENSE). [Copyright notice](NOTICE)
