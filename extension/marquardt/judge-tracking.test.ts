import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { trackJudgeCall } from "./judge-tracking.ts";

function temporaryHome(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), "marquardt-judge-tracking-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

const call = {
  cwd: "/work/project",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  usage: {
    input: 100, output: 20, cacheRead: 40, cacheWrite: 10,
    reasoning: 5, cost: { total: 0 },
  },
  startedAt: Date.now() - 10,
  prompt: "private command sentinel",
  response: "private reply sentinel",
};

test("Direct API export keeps token buckets and omits prompt and reply text", (t) => {
  const home = temporaryHome(t);
  trackJudgeCall(call, home, "");
  const dir = join(home, ".agentsview", "direct-api");
  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  assert.equal(existsSync(join(home, ".copilot")), false);
  assert.match(files[0], /\.jsonl$/);
  const path = join(dir, files[0]);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);

  const raw = readFileSync(path, "utf8");
  assert.doesNotMatch(raw, /private (command|reply) sentinel/);
  const records = raw.trim().split("\n").map(JSON.parse);
  assert.deepEqual(records.map((record) => record.type), ["session", "session_info", "message"]);
  assert.match(records[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(records[0].version, 3);
  assert.equal(records[0].cwd, call.cwd);
  assert.equal(records[0].timestamp, new Date(call.startedAt).toISOString());
  assert.equal(records[1].parentId, null);
  assert.match(records[1].id, /^[0-9a-f]{8}$/);
  assert.match(records[2].id, /^[0-9a-f]{8}$/);
  assert.notEqual(records[1].id, records[2].id);
  assert.equal(records[2].parentId, records[1].id);
  assert.deepEqual(records[2].message, {
    role: "assistant", provider: call.provider, model: call.model, content: [],
    usage: { input: 100, output: 20, cacheRead: 40, cacheWrite: 10, totalTokens: 170 },
    timestamp: Date.parse(records[2].timestamp),
  });
});

test("Direct API export supports a custom source and separate calls never overwrite", (t) => {
  const home = temporaryHome(t);
  const dir = join(home, "custom-source");
  trackJudgeCall(call, home, dir);
  trackJudgeCall(call, home, dir);
  assert.equal(readdirSync(dir).length, 2);
  assert.equal(existsSync(join(home, ".agentsview")), false);
});
