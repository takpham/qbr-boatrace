"use strict";

const { spawn } = require("node:child_process");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

function waitForHealth(port, child) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      if (child.exitCode !== null) {
        reject(new Error("server exited before it became healthy"));
        return;
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) {
          resolve(await res.json());
          return;
        }
      } catch {
        // still starting
      }
      if (Date.now() - started > 5000) {
        reject(new Error("server did not start"));
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

function isolatedEnv(extra) {
  const env = { ...process.env, NODE_ENV: "production", ...extra };
  for (const key of [
    "SUPABASE_URL",
    "SUPABASE_ANON_KEY",
    "SUPABASE_DB_SECRET",
    "SS_PROD_SUPABASE_URL",
    "SS_PROD_SUPABASE_ANON_KEY",
    "SS_PROD_DB_SECRET",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "KV_REST_API_URL",
    "KV_REST_API_TOKEN",
  ]) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

async function healthWithEnv(extra) {
  const port = 4000 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: isolatedEnv({ PORT: String(port), ...extra }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    return await waitForHealth(port, child);
  } finally {
    child.kill("SIGTERM");
  }
}

describe("Supabase environment variables", () => {
  it("uses SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_DB_SECRET", async () => {
    const health = await healthWithEnv({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_DB_SECRET: "db-secret",
    });
    assert.equal(health.persistence, "supabase");
  });

  it("falls back to the previous Supabase variable names", async () => {
    const health = await healthWithEnv({
      SS_PROD_SUPABASE_URL: "https://example.supabase.co",
      SS_PROD_SUPABASE_ANON_KEY: "anon-key",
      SS_PROD_DB_SECRET: "db-secret",
    });
    assert.equal(health.persistence, "supabase");
  });

  it("stays in memory when no shared store is configured", async () => {
    const health = await healthWithEnv({});
    assert.equal(health.persistence, "memory");
  });
});
