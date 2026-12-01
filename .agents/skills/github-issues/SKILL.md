---
name: github-issues
description: Conventions for creating and managing GitHub Issues in open-chess using gh CLI.
---

# GitHub Issues

## Issue Format
- **Title**: Conventional commit prefix in English, e.g. `feat(scope): Short description` or `fix(scope): Short description`.
- **Labels**: Use repository labels (`enhancement`, `feature`, `bug`, `refactor`, `documentation`, `priority: high`, `priority: low`).
- **Body structure** (in English):
  - `## Objective` — Clear summary of the goal.
  - `## Requirements` — Bullet list of concrete requirements.
  - `## Acceptance Criteria` — Checkboxes (`- [ ] ...`) defining done.

## Commands
- List issues: `gh issue list --state open`
- View issue: `gh issue view <number>`
- Create issue: `gh issue create --title "..." --label "enhancement,feature" --body "..."`
