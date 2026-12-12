import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { browserFetch, LocalDevProxyUnavailableError } from "../../src/services/browserFetch.ts";
import { createBrowserData } from "../../src/data/browserData.ts";

const EVXL = "https://evxl.app/benchmarks/Viscose%20Benchmarks%20S2";
const KOVAAK = "https://kovaaks.com/webapp-backend/benchmarks/player-progress-rank-benchmark";

function servedFrom(t: TestContext, hostname: string, port: string) {
  const scope = globalThis as { window?: unknown };
  scope.window = { location: { hostname, port } };
  t.after(() => delete scope.window);
}

test("on the Vite dev server, EVXL and KovaaK requests go through its proxy", async (t) => {
  servedFrom(t, "127.0.0.1", "5173");
  const requested: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requested.push(String(input));
    return new Response("ok");
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  await browserFetch(EVXL);
  await browserFetch(KOVAAK);
  await browserFetch("https://example.com/other");
  assert.deepEqual(requested, ["/evxl-proxy/benchmarks/Viscose%20Benchmarks%20S2", "/kovaaks-proxy/webapp-backend/benchmarks/player-progress-rank-benchmark", "https://example.com/other"]);
});

test("served locally without the proxy, a benchmark sync says to open the dev server", async (t) => {
  servedFrom(t, "localhost", "4173");
  assert.throws(() => browserFetch(KOVAAK), LocalDevProxyUnavailableError);

  const storage = { getItem: () => null, setItem: () => {} };
  const data = createBrowserData({ storage, watch: false, fetchImpl: browserFetch });
  assert.match(await data.syncBenchmark!(), /start-dev\.bat/);
});
