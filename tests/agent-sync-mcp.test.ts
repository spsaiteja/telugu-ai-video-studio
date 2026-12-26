import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { afterEach, describe, expect, it } from "vitest";

const SERVER_PATH = path.resolve(process.cwd(), "tools/agent-sync-mcp/server.mjs");

function startServer(stateFile: string) {
  const proc = spawn(process.execPath, [SERVER_PATH], {
    env: { ...process.env, AGENT_SYNC_FILE: stateFile },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const pending = new Map<number, (msg: Record<string, unknown>) => void>();

  rl.on("line", (line) => {
    const parsed = JSON.parse(line) as { id?: number } & Record<string, unknown>;
    if (typeof parsed.id === "number") {
      const resolve = pending.get(parsed.id);
      if (resolve) {
        pending.delete(parsed.id);
        resolve(parsed);
      }
    }
  });

  let nextId = 1;
  async function rpc(method: string, params?: Record<string, unknown>) {
    const id = nextId++;
    return new Promise<Record<string, unknown>>((resolve) => {
      pending.set(id, resolve);
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  return { proc, rpc };
}

describe("agent-sync local MCP server", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("handles initialize, tools/list, post/read messages, and file claim conflicts", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "agent-sync-test-"));
    tempDirs.push(dir);
    const stateFile = path.join(dir, "state.json");
    const { proc, rpc } = startServer(stateFile);

    try {
      const init = await rpc("initialize", { protocolVersion: "2024-11-05" });
      expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBe("agent-sync");

      const list = await rpc("tools/list");
      const tools = (list.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
      expect(tools).toContain("post_message");
      expect(tools).toContain("wait_for_message");
      expect(tools).toContain("claim_files");

      const post = await rpc("tools/call", {
        name: "post_message",
        arguments: { from: "antigravity", to: "claude-code", message: "Backend ready", commit: "a739184" },
      });
      const postData = JSON.parse((post.result as { content: Array<{ text: string }> }).content[0]!.text) as { ok: boolean };
      expect(postData.ok).toBe(true);

      const read = await rpc("tools/call", {
        name: "read_messages",
        arguments: { for_agent: "claude-code" },
      });
      const readData = JSON.parse((read.result as { content: Array<{ text: string }> }).content[0]!.text) as {
        messages: Array<{ from: string; message: string; commit: string }>;
      };
      expect(readData.messages).toHaveLength(1);
      expect(readData.messages[0]?.commit).toBe("a739184");

      // Agent A claims worker/**
      const claimA = await rpc("tools/call", {
        name: "claim_files",
        arguments: { agent: "antigravity", files: ["worker/**"], note: "Phase 7 worker" },
      });
      expect((claimA.result as { isError: boolean }).isError).toBe(false);

      // Agent B tries overlapping claim -> conflict blocked!
      const claimB = await rpc("tools/call", {
        name: "claim_files",
        arguments: { agent: "claude-code", files: ["worker/poc_render.py"] },
      });
      expect((claimB.result as { isError: boolean }).isError).toBe(true);

      // Agent A releases -> Agent B can now claim
      await rpc("tools/call", {
        name: "release_files",
        arguments: { agent: "antigravity" },
      });
      const claimBAfter = await rpc("tools/call", {
        name: "claim_files",
        arguments: { agent: "claude-code", files: ["worker/poc_render.py"] },
      });
      expect((claimBAfter.result as { isError: boolean }).isError).toBe(false);
    } finally {
      proc.kill();
    }
  });

  it("wakes wait_for_message instantly across separate processes via fs.watch (zero polling)", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "agent-sync-pubsub-"));
    tempDirs.push(dir);
    const stateFile = path.join(dir, "state.json");
    const sub = startServer(stateFile);
    const pub = startServer(stateFile);

    try {
      await sub.rpc("initialize", { protocolVersion: "2024-11-05" });
      await pub.rpc("initialize", { protocolVersion: "2024-11-05" });

      const started = Date.now();
      const waitPromise = sub.rpc("tools/call", {
        name: "wait_for_message",
        arguments: { for_agent: "claude-code", since_id: 0, timeout_seconds: 5 },
      });

      setTimeout(() => {
        void pub.rpc("tools/call", {
          name: "post_message",
          arguments: { from: "owner", to: "all", message: "Instant pub-sub ping!" },
        });
      }, 120);

      const woke = await waitPromise;
      const elapsed = Date.now() - started;
      const payload = JSON.parse((woke.result as { content: Array<{ text: string }> }).content[0]!.text) as {
        timedOut: boolean;
        messages: Array<{ from: string; to: string; message: string }>;
      };

      expect(payload.timedOut).toBe(false);
      expect(payload.messages).toHaveLength(1);
      expect(payload.messages[0]?.from).toBe("owner");
      expect(payload.messages[0]?.message).toBe("Instant pub-sub ping!");
      expect(elapsed).toBeLessThan(2000);
    } finally {
      sub.proc.kill();
      pub.proc.kill();
    }
  });
});
