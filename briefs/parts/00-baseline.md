BASELINE RULES (every agent at every level gets these verbatim)

1. Do not write unit tests, test suites, test files or test fixtures. Do not run the repo's existing test suites.
2. Batch your work. Write all of your code first, then check it once at the end: one typecheck plus one run of your piece. Fix what broke, then stop.
3. Make few, large commits: one commit per domain when its work is done. Do not commit after every file.
4. There is no CI during the hackathon. Disable the GitHub Actions workflows inherited by the fork. Do not trigger CI.
5. Do not build retry loops, polling loops, self-review loops or agent-to-agent back-and-forth. Each level makes one pass down the tree and one report back up.
6. Run everything headless. Use claude -p with --dangerously-skip-permissions. Do not use interactive prompts, browser previews or long-lived watchers, except the one dev server you start at the end to verify the app.
7. Stay inside your assigned directories. Do not refactor, rename or reformat anything you were not asked to touch.
8. These rules override the AGENTS.md that ships inside the opencode repo wherever they conflict, especially any rule that requires tests or lint passes.

(Delegator notes on the rules: rule 4 is already done — Actions are disabled on the fork; never push, the delegator pushes. "Fixture" in rule 1 means test fixtures; Domain A's demo replay file is a product asset, not a test fixture. The app's packages/app/AGENTS.md state-machine/test/benchmark rules do NOT apply to this hackathon code — keep it simple, use plain Solid signals/stores.)
