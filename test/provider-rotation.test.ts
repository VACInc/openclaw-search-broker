import test from "node:test";
import assert from "node:assert/strict";
import {
  compactSearchPayload,
  resetProviderHealthForTests,
  runSearchFusion,
} from "../src/search-fusion.js";
import type { SearchFusionConfig, SearchRuntime } from "../src/types.js";

function makeRuntime(
  ids: string[],
  opts: {
    handlers?: Record<string, () => Promise<Record<string, unknown>>>;
    unconfigured?: string[];
  } = {},
) {
  const calls: string[] = [];
  const unconfigured = new Set(opts.unconfigured ?? []);
  const runtime: SearchRuntime = {
    webSearch: {
      listProviders: () =>
        ids.map((id) => ({
          id,
          label: id,
          getConfiguredCredentialValue: () => (unconfigured.has(id) ? undefined : id + "-key"),
        })),
      search: async ({ providerId }) => {
        const provider = providerId ?? "";
        calls.push(provider);
        const fn = opts.handlers?.[provider];
        if (fn) return { provider, result: await fn() };
        if (unconfigured.has(provider)) {
          throw new Error("Missing API key for " + provider);
        }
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

test("round-robin replaces a circuit-open provider that would have been next in rotation", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["exa", "brave", "parallel", "epochal"], {
    handlers: {
      brave: async () => {
        throw new Error("HTTP 402 Payment Required: insufficient balance");
      },
    },
  });
  const pluginConfig: SearchFusionConfig = {
    defaultProviders: ["exa", "brave", "parallel", "epochal"],
    selectionStrategy: "round-robin",
    providersPerQuery: 2,
  };
  const r1 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q1" } });
  assert.deepEqual(r1.providersQueried, ["exa", "brave"]);
  assert.deepEqual(r1.providersSucceeded, ["exa"]);

  const r2 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q2" } });
  assert.deepEqual(r2.providersQueried, ["parallel", "epochal"]);

  // Call 3 would normally wrap to ["exa", "brave"], but brave's circuit is open so parallel fills the slot.
  const r3 = await runSearchFusion({ runtime, config: {}, pluginConfig, request: { query: "q3" } });
  assert.deepEqual(r3.providersQueried, ["exa", "parallel"]);
  assert.deepEqual(r3.selection?.skipped, [
    { provider: "brave", reason: "circuit-open" },
    { provider: "epochal", reason: "rotation" },
  ]);
});

test("recovery after a failed rotating wave reconciles selection with queried providers", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["brave", "exa"], {
    handlers: {
      brave: async () => {
        throw new Error("HTTP 402 Payment Required: insufficient balance");
      },
    },
  });
  const payload = await runSearchFusion({
    runtime,
    config: {},
    pluginConfig: {
      defaultProviders: ["brave", "exa"],
      fallbackProviders: ["exa"],
      selectionStrategy: "round-robin",
      providersPerQuery: 1,
    },
    request: { query: "q1" },
  });
  assert.deepEqual(payload.providersQueried, ["brave", "exa"]);
  assert.deepEqual(payload.providersSucceeded, ["exa"]);
  assert.deepEqual(payload.selection?.selected, ["brave", "exa"]);
  assert.deepEqual(payload.selection?.skipped, []);
});

test("unconfigured default pool still falls back to configured recovery providers under round-robin", async () => {
  resetProviderHealthForTests();
  const { runtime } = makeRuntime(["brave", "tavily"], {
    unconfigured: ["brave"],
  });
  const payload = await runSearchFusion({
    runtime,
    config: {},
    pluginConfig: {
      defaultProviders: ["brave"],
      fallbackProviders: ["tavily"],
      selectionStrategy: "round-robin",
      providersPerQuery: 1,
    },
    request: { query: "q1" },
  });
  assert.deepEqual(payload.providersQueried, ["brave", "tavily"]);
  assert.deepEqual(payload.providersSucceeded, ["tavily"]);
  assert.equal(payload.results.length, 1);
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
