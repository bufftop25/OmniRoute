import test from "node:test";
import assert from "node:assert/strict";

import { estimateInputTokens, estimateOutputTokens } from "../../open-sse/utils/usageEstimation.ts";

function countingBody() {
  const counter = { serializations: 0 };
  const body = {
    // Unknown prompt formats take the JSON fallback; recognized messages skip metadata.
    customPrompt: "Hello world",
    // JSON.stringify invokes toJSON each time the request body is serialized.
    metadata: {
      toJSON() {
        counter.serializations += 1;
        return {};
      },
    },
  };
  return { body, counter };
}

test("estimateInputTokens serializes the same fallback request body only once", () => {
  const { body, counter } = countingBody();
  const first = estimateInputTokens(body);
  assert.ok(first > 0);
  assert.equal(estimateInputTokens(body), first);
  assert.equal(estimateInputTokens(body), first);
  assert.equal(
    counter.serializations,
    1,
    `body serialized ${counter.serializations} times for 3 estimates of the same object`
  );
});

test("estimateInputTokens on a ~1 MB body uses the linear estimate", () => {
  const largeText = "const value = computeSomething(alpha, beta);\n".repeat(26_000); // ~1.2 MB
  const body = { messages: [{ role: "user", content: largeText }] };

  const t0 = performance.now();
  const tokens = estimateInputTokens(body);
  const elapsed = performance.now() - t0;

  assert.ok(tokens > 250_000, `expected >250k tokens, got ${tokens}`);
  assert.ok(elapsed < 25, `a ~1 MB estimate must take <25ms, took ${elapsed.toFixed(2)}ms`);
});

test("estimateInputTokens accounts for tool definitions separately", () => {
  const bodyWithTools = {
    messages: [{ role: "user", content: "run tool" }],
    tools: [
      {
        name: "test_tool",
        description: "a test tool",
        parameters: { type: "object", properties: { x: { type: "string" } } },
      },
    ],
  };

  const tokens = estimateInputTokens(bodyWithTools);
  assert.ok(tokens > 10, "must count both messages and tools");
});

test("estimateOutputTokens returns proportional count", () => {
  assert.equal(estimateOutputTokens(0), 0);
  assert.equal(estimateOutputTokens(undefined), 0);
  assert.equal(estimateOutputTokens(35), 10);
});
