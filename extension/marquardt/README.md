# marquardt

A bash-tool guard extension for [pi](https://github.com/earendil-works/pi),
named after Sven Marquardt, the famous Berghain bouncer: it decides which
commands get in.

marquardt intercepts every bash tool call the agent makes and produces a
verdict *before* anything executes:

- **allow** — the command runs silently.
- **deny** — the call is refused with `tool call denied by policy`.
- **human review** — an interactive prompt shows the command and lets you
  accept it once, reject it with advice, or teach the guard by adding it to the allow or
  deny list. In non-interactive sessions, anything that would need review is
  denied instead.

Non-bash tool calls pass through untouched, with one exception: file writes
(`write`, `edit`) and bash redirects targeting the [protected-path
set](#protected-paths) are refused from every tool, so the agent cannot
disarm the guard that constrains it.

## How commands are classified

A bash tool call is parsed (with tree-sitter) into **segments** — the simple
commands inside pipelines, `&&`/`||`/`;` lists, subshells, and command
substitutions. Each segment is classified independently, and the whole call
gets the most restrictive verdict among its segments
(deny > human review > allow).

Per segment, precedence is:

1. **Deny list** match → deny.
2. **Human-review list** match → human review.
3. **Allow list** match → allow.
4. Nothing matched (**fallthrough**) → human review.

The engine fails closed: a command that cannot be parsed, contains shell
constructs the engine does not confidently understand (loops, conditionals,
assignments, arithmetic, ...), or redirects into a destination it cannot read
statically (variables, substitutions) goes to human review as a whole.

### Manual judge consultation

The configured **judge LLM** is available as an option during human review.
It receives every parsed segment joined into one complete command chain, or
the original command when parsing failed. A **non-critical** verdict allows
the command immediately. A **critical** verdict displays the judge's
explanation and leaves the final decision to you. A failed or malformed judge
call remains at review and can be retried.

### The review prompt

When a command stops at review, the prompt shows the command, its parsed
segments, and how it got there (list hit, fallthrough, judge verdict). Your
choices:

- **accept (run once)** — run it this time; the guard asks again next time.
- **reject and advice** — refuse the call and open Pi's multi-line editor to
  explain why or suggest an alternative. The agent waits until you submit with
  Enter, then receives `Tool call rejected with advice:` followed by your text.
  Other command reviews wait too. Cancelling the editor or submitting blank
  advice still refuses the call, reporting that no advice was provided.
- **add to allow list (always run)** / **add to deny list (always refuse)** —
  persist one pattern per segment to the guard config at your choice of
  **project** or **user** scope. The addition takes effect immediately, so
  the same command never asks again.

Persisted patterns are exact, regex-escaped matches of the reviewed
segments — teaching the guard never widens policy beyond what you saw. You
can hand-edit the config afterwards to generalize a pattern.

Concurrent review flows are presented one at a time in call order. Each
surfaced outcome is retained once in the session log with its badge and
command; allow-listed commands still run silently.

## Configuration

Guard config is read from two files, both optional:

- **User scope:** `~/.pi/agent/marquardt.json`
- **Project scope:** `<project>/.pi/marquardt.json`

The two files are merged additively (user + project + built-in defaults);
config can only extend the guard's reach, never shrink the built-in
protections. A missing or malformed file contributes empty lists, which is
the most restrictive reading. All keys are optional:

```json
{
  "allow": ["git status", "git diff( .*)?", "ls( -[a-zA-Z]+)*( \\S+)?"],
  "humanReview": ["git push( .*)?"],
  "deny": ["sudo .*", "rm -rf /.*"],
  "protectedPaths": [".env", "secrets/"],
  "judgeModel": "provider/model-id",
  "trackJudgeCallFormat": "agentsview-direct-api"
}
```

### `judgeModel`

Used for manual command-chain judging. Set this to the exact model id on the
active provider, or use the `provider/model-id` form to select a model from a
different provider. The model must be text-capable and available. Project
scope overrides user scope. If it is missing or unavailable, manual judge
consultation remains unavailable while normal list classification is unchanged.

### `trackJudgeCallFormat`

Set this to `"agentsview-direct-api"` to opt into exporting judge token usage
for AgentsView v0.48.0 or later. Each call writes one JSONL record file
under `~/.agentsview/direct-api/` (or `DIRECT_API_DIR` when set).
The files contain model, provider, working directory, timestamps, and token
counts, but no prompts or replies. AgentsView estimates costs from its catalog.

Existing `"github-copilot"` settings are accepted as an alias for the new
format; no new Copilot session files are created. Existing logs are left alone.
Custom AgentsView source directories must match the export directory. Invalid
values warn and are ignored; tracking stays off when neither scope opts in.

### `allow` / `humanReview` / `deny`

Lists of regexes matched against each segment as **anchored, full-segment**
patterns (an entry `p` matches like `^(?:p)$`). A pattern that fails to
compile matches nothing, so a broken entry can only tighten policy. Matching
is against the segment's literal text including any redirects, e.g.
`echo hi > out.txt` is one segment.

### Protected paths

`protectedPaths` extends the built-in protected set; it can never shrink it.
Each entry names a file or directory root; the named path and everything
below it are protected from writes by *any* tool. Patterns starting with `~`
or `/` anchor at that absolute location; bare patterns match at any depth
(so `.git/hooks` covers the hook directory of every repository the agent
could reach).

The built-in set covers the guard's own config files (`.pi/marquardt.json`),
git hook directories (`.git/hooks`), shell rc/profile files (`~/.bashrc`,
`~/.zshrc`, `~/.profile`, fish config, and friends), and user-writable
PATH-shim directories (`~/.local/bin`, `~/bin`).

## Debugging execution flows

Use the standalone debugger to inspect parser, list, and final-verdict paths
without starting pi:

```bash
npm run debug:marquardt -- "git status && python -c 'print(1)'"
npm run debug:marquardt -- --headless "terraform apply"
```

It prints a JSON trace containing the loaded config, parsed segments,
per-segment verdicts, and final verdict. With no command it opens a REPL.
