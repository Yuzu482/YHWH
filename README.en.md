# ![YHWH · A workflow for coding agents](.readme-assets/hero-en.svg)

[![简体中文](.readme-assets/zh.svg)](README.md) [![English](.readme-assets/en.svg)](README.en.md) [![Apache 2.0 license](.readme-assets/license.svg)](LICENSE) [![Releases](.readme-assets/releases.svg)](https://github.com/Yuzu482/YHWH/releases)

YHWH lets several coding agents work in the same repository without stepping on each other. One primary agent decides who edits which files and when work changes hands, then reviews the result before it lands.

There are two ways to use it:

- **[Native Codex workflow](docs/native-codex-workflow.en.md)**: pick this if you already use Codex and want to start right away. No gateway to install; merge the rules fragment, choose your roles, and assign work.
- **[Pi gateway](docs/pi-portable-installation.en.md)**: add it when you need write locks, a review history, or routing across models. It currently runs on Windows 11 x64 only, and it also works with hosts such as Claude Code and OpenCode.

![Workflow diagram. The primary agent sets the scope and route, Codex native or the Pi gateway carries out the work, and the main conversation integrates and accepts it.](.readme-assets/workflow-en.svg)

## ![](.readme-assets/codex.svg) Native Codex workflow

Turn on native subagents in Codex and back up your current configuration. Then read through the [global rules fragment](templates/codex-native/AGENTS.fragment.md) and merge it into your setup. The [role templates](templates/codex-native/agent-presets/templates.toml) give you five roles, for research, planning, implementation, verification, and review, each built from an ordered set of traits.

1. In the main conversation, spell out each role's tools, the directories it may edit, and what it should produce. Send out independent tasks early.
2. Let only one agent write to a given scope at a time. The primary keeps working on its own tasks instead of idling, and puts a time limit on any wait.
3. Before a handoff, make sure the previous owner and its background processes have stopped writing, and note that you checked. The primary then merges the work and signs off on it.

Permissions, tools, and sandboxing stay under the control of you and your host. [Generate roles and try an assignment](docs/native-codex-workflow.en.md)

## ![](.readme-assets/gateway.svg) Pi gateway: write locks, reviews, and model routing

Currently Windows 11 x64 only.

1. Start with a Windows 11 x64 machine that has hardware virtualization turned on, plus Git, WSL2, and a network connection.
2. Download `YHWH-OneClick-*.zip` from the [release page](https://github.com/Yuzu482/YHWH/releases/latest) and check it against the checksum on the same page. Extract it, run `Install-YHWH.cmd`, and pick the directories the gateway may access. The release page also offers a standalone script of the same version, `Install-YHWH-<version>.ps1`. Run it with `-PlanOnly` to see the install plan without changing anything.
3. Import the generated MCP configuration into your host, sign in to or configure the model service you chose, and confirm that the connection and authorization both work.

[Installation, upgrades, Tunnel, and removal](docs/pi-portable-installation.en.md) · [Claude Code, OpenCode, DeepSeek Harness, and other hosts](docs/host-integration.en.md) · [Tree of Life (the Pi role system) and role details](docs/pi-role-presets.en.md) · [Worker enforcement](docs/worker-enforcement.en.md)

## ![](.readme-assets/planner.svg) Companion tool: which tasks can edit code together?

Before assigning work, you can use the planner to check whether the tasks' write scopes overlap. Download the [offline planner](https://github.com/Yuzu482/YHWH/releases/download/scope-planner-preview-1/scope-planner.html) and open it in any browser. It is a single HTML file and needs no API key. It ships as a separate preview for now, so the v0.15.3 installer does not include it. [15-second demo and bilingual kit](https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1) · [Source](docs/scope-planner.html)

<p>
  <a href="https://github.com/Yuzu482/YHWH/releases/tag/scope-planner-preview-1">
    <picture>
      <source media="(max-width: 600px)" srcset="https://raw.githubusercontent.com/Yuzu482/YHWH/main/.readme-assets/planner-mobile-en.png">
      <img src=".readme-assets/planner-en.png" alt="The planner puts API, Web and Docs in the first batch. Types waits because the API directory includes types.ts." width="1124">
    </picture>
  </a>
</p>

In the example above, the API task writes to all of `src/api/**`, and that includes the `types.ts` file the Types task needs. So the two have to take turns. If API really only touches routes, click **Try limiting API to routes.ts** and all four tasks can start at once.

The planner only compares the write paths you enter. It never reads your repository, locks files, or hands out tasks, so read dependencies, shared outputs, and permissions are still yours to check. [Save a plan, copy handoff notes, or check a plan in CI](docs/scope-planner.en.md)

<details>
<summary>Try it in a terminal · Node.js 22+</summary>

Run these from the repository root. The second command checks a plan you saved from the browser.

```sh
node payload/pi-dispatch/scripts/plan-scopes.mjs --demo
node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
```

Nothing to install from npm. With `--check`, the exit code is `0` when no writes overlap, `1` for invalid input, and `2` when writes overlap.

</details>

## ![](.readme-assets/guide.svg) Documentation and verification

- [Operations and acceptance](docs/workflow-operations.md#english) · [Security boundaries](SECURITY-HARDENING.md) · [Verification](VERIFICATION.md)
- [Architecture history](docs/architecture-history.md) · [Release history](https://github.com/Yuzu482/YHWH/releases) · [Third-party notices](THIRD_PARTY.en.md)

YHWH's own code, documentation, and configuration are released under [Apache-2.0](LICENSE). [Copyright notice](NOTICE)
