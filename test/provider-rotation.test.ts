import test from "node:test";
import assert from "node:assert/strict";
import {
  compactSearchPayload,
  resetProviderHealthForTests,
  runSearchFusion,
} from "../src/search-fusion.js";
import type { SearchFusionConfig, SearchRuntime } from "../src/types.js";

function makeRuntime(ids: string[], handlers: Record<string, () => Promise<Record<string, unknown>>> = {}) {
  const calls: string[] = [];
  const runtime: SearchRuntime = {
    webSearch: {
      listProviders: () =>
        ids.map((id) => ({
          id,
          label: id,
          getConfiguredCredentialValue: () => id + "-key",
        })),
      search: async ({ providerId }) => {
        const provider = providerId ?? "";
        calls.push(provider);
        const fn = handlers[provider];
        if (fn) return { provider, result: await fn() };
        return {
          provider,
          result: {
            results: [
              {
                title: provider + " hit",
                url: "https://" + provider + ".example.com/doc",
                description: "result from " + provider,
              },
            ],
          },
        };
      },
    },
  };
  return { runtime, calls };
}

test("default selectionStrategy keeps all routed providers", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["exa", "brave", "epochal"]);
  const payload = await runSearchFusion({
    runtime,
    config: {},
    pluginConfig: { defaultProviders: ["exa", "brave", "epochal"] },
    request: { query: "node test runner" },
  });
  assert.deepEqual(payload.providersQueried, ["exa", "brave", "epochal"]);
  assert.deepEqual(payload.selection, {
    strategy: "all",
    selected: ["exa", "brave", "epochal"],
    skipped: [],
  });
});

test("round-robin cycles deterministically across consecutive calls and wraps around", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["exa", "brave", "parallel", "epochal"]);
  const pluginConfig: SearchFusionConfig = {
    defaultProviders: ["exa", "brave", "parallel", "epochal"],
    selectionStrategy: "round-robin",
    providersPerQuery: 2,
  };
  const r1 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q1" } });
  const r2 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q2" } });
  const r3 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q3" } });

  assert.deepEqual(r1.providersQueried, ["exa", "brave"]);
  assert.deepEqual(r2.providersQueried, ["parallel", "epochal"]);
  assert.deepEqual(r3.providersQueried, ["exa", "brave"]);
  assert.equal(r1.selection?.strategy, "round-robin");
  assert.deepEqual(r1.selection?.skipped, [
    { provider: "parallel", reason: "rotation" },
    { provider: "epochal", reason: "rotation" },
  ]);
  assert.equal("selection" in compactSearchPayload(r1), false);
});

test("anchorProviders stay pinned while remaining slots rotate", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["exa", "brave", "parallel", "epochal"]);
  const pluginConfig: SearchFusionConfig = {
    defaultProviders: ["exa", "brave", "parallel", "epochal"],
    selectionStrategy: "round-robin",
    providersPerQuery: 2,
    anchorProviders: ["exa"],
  };
  const r1 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q1" } });
  const r2 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q2" } });
  const r3 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q3" } });

  assert.deepEqual(r1.providersQueried, ["exa", "brave"]);
  assert.deepEqual(r2.providersQueried, ["exa", "parallel"]);
  assert.deepEqual(r3.providersQueried, ["exa", "epochal"]);
});

test("more active anchorProviders than providersPerQuery throws a clear error", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["exa", "brave", "epochal"]);
  await assert.rejects(
    () =>
      runSearchFusion({
        runtime,
        config: {},
        pluginConfig: {
          defaultProviders: ["exa", "brave", "epochal"],
          selectionStrategy: "round-robin",
          providersPerQuery: 1,
          anchorProviders: ["exa", "epochal"],
        },
        request: { query: "q1" },
      }),
    /More active anchorProviders than providersPerQuery/,
  );
});

test("round-robin skips providers with an open circuit breaker and fills from healthy ones", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["exa", "brave", "epochal"], {
    brave: async () => {
      throw new Error("HTTP 402 Payment Required: insufficient balance");
    },
  });
  const pluginConfig: SearchFusionConfig = {
    defaultProviders: ["exa", "brave", "epochal"],
    selectionStrategy: "round-robin",
    providersPerQuery: 2,
  };
  const r1 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q1" } });
  assert.deepEqual(r1.providersQueried, ["exa", "brave"]);
  assert.deepEqual(r1.providersSucceeded, ["exa"]);

  const r2 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q2" } });
  assert.deepEqual(r2.providersQueried, ["epochal", "exa"]);
  assert.deepEqual(r2.selection?.skipped, [{ provider: "brave", reason: "circuit-open" }]);
});

test("explicit request.providers bypasses round-robin rotation", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["exa", "brave", "epochal"]);
  const payload = await runSearchFusion({
    runtime,
    config: {},
    pluginConfig: {
      defaultProviders: ["exa", "brave", "epochal"],
      selectionStrategy: "round-robin",
      providersPerQuery: 1,
    },
    request: { query: "explicit", providers: ["exa", "epochal"] },
  });
  assert.deepEqual(payload.providersQueried, ["exa", "epochal"]);
  assert.equal(payload.selection?.strategy, "all");
});
