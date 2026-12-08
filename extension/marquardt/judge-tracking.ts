import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { AssistantMessage } from "@earendil-works/pi-ai";

export type JudgeCallTrackingFormat = "agentsview-direct-api";

export interface TrackedJudgeCall {
  cwd: string;
  provider: AssistantMessage["provider"];
  model: string;
  usage: Pick<AssistantMessage["usage"], "input" | "output" | "cacheRead" | "cacheWrite">;
  startedAt: number;
}

export function trackJudgeCall(
  call: TrackedJudgeCall,
  home = homedir(),
  directApiDir = process.env.DIRECT_API_DIR,
): void {
  const sessionId = randomUUID();
  const started = new Date(call.startedAt).toISOString();
  const endedAt = Math.max(Date.now(), call.startedAt);
  const ended = new Date(endedAt).toISOString();
  const { input, output, cacheRead, cacheWrite } = call.usage;
  const titleId = randomBytes(4).toString("hex");
  let messageId: string;
  do {
    messageId = randomBytes(4).toString("hex");
  } while (messageId === titleId);
  const records = [
    { type: "session", version: 3, id: sessionId, timestamp: started, cwd: resolve(call.cwd) },
    { type: "session_info", id: titleId, parentId: null, timestamp: started, name: "Marquardt judge" },
    {
      type: "message",
      id: messageId,
      parentId: titleId,
      timestamp: ended,
      message: {
        role: "assistant",
        provider: call.provider,
        model: call.model,
        content: [],
        usage: { input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite },
        timestamp: endedAt,
      },
    },
  ];
  const dir = directApiDir || join(home, ".agentsview", "direct-api");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `${started.replaceAll(":", "-")}_${sessionId}.jsonl`);
  const temporary = `${path}.tmp`;
  try {
    writeFileSync(temporary, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`, {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}
