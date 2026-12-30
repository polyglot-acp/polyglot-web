# Agent Guidelines

Concise working conventions for coding agents operating in this repository.

## Workspace Isolation

- Treat this repository as a self-contained workspace. Do not read, search, or access files, configs, logs, or directories outside the repository root without explicit user permission (aside from sibling `polyglot-*` repositories when explicitly coordinating cross-repo work).
- Before entering a directory, read its `README.md` (or the nearest ancestor directory's `README.md` if absent) and use it to decide which files to open.
- Do not inspect or copy host-specific environment variables, shell profiles, browser profiles, or personal/local paths into repository artifacts.

## Public Repository Hygiene

- Use synthetic, standards-reserved placeholders for all tests, fixtures, docs, comments, and PR descriptions (e.g. `example.com`, `*.internal.example`, `192.0.2.0/24`, `acme/demo-app`).
- Never commit real hostnames, IP addresses, resource IDs, credentials, tokens, or personal/work contact metadata—even if they appear in local debugging output or pasted logs.

## Git Workflow & Hooks

- Use Conventional Commits (`feat:`, `fix:`, `docs:`, `ci:`, `chore:`, `refactor:`).
- Respect all configured Git hooks (`pre-commit`, `pre-push`, including `gitleaks` or local secret/hygiene checks). **Never bypass hooks with `--no-verify` or `-n`.**
- Keep `npm run typecheck`, `npm test`, and `npm run build` green before committing.