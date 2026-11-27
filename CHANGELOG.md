# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- pnpm monorepo with `core`, `sdk`, `cli`, `action` and `vscode` packages, a shared tsconfig, and a pinned Node/pnpm toolchain.
- Docker Compose setup for self-hosted Flagsmith 2.295.2, plus `pnpm seed`, which creates the demo org, project, 3 environments and 8 flags with realistic ages.
- `examples/demo-app` with its `.flagsmith-devkit.json` config.
- Project plan (`docs/PLAN.md`), research notes on similar tools (`docs/RESEARCH.md`) and this changelog.
