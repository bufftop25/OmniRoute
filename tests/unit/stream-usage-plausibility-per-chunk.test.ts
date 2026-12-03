/**
 * A translated Antigravity stream must not re-serialize the request body for every chunk.
 *
 * Gemini sends usageMetadata with a promptTokenCount in every streamed chunk. Each chunk goes
 * through sanitizeUsagePayloadForRequest() and isInputTokenCountPlausible(), which measured the
 * request with hasRemoteContextReference() plus a JSON.stringify of the whole body. With a
 * request of a few MB that cost about 12 ms per chunk, seconds of CPU per long answer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), "omniroute-stream-usage-plausibility-")
);
const core = await import("../../src/lib/db/core.ts");
const { createSSETransformStreamWithLogger } = await import("../../open-sse/utils/stream.ts");
const { isInputTokenCountPlausible } = await import("../../open-sse/utils/usageTracking.ts");
const { FORMATS } = await import("../../open-sse/translator/formats.ts");

test.after(() => {
  core.resetDbInstance();
});

const CHUNKS = 200;
const enc = new TextEncoder();

function antigravityChunk(index: number, last: boolean): string {
  const response = {
    candidates: [
      {
        content: { role: "model", parts: [{ text: `word${index} ` }] },
        ...(last ? { finishReason: "STOP" } : {}),
      },
    ],
    usageMetadata: {
      promptTokenCount: 5_000,
      candidatesTokenCount: index + 1,
      totalTokenCount: 5_001 + index,
    },
  };
  return `data: ${JSON.stringify({ response, traceId: "trace-1" })}\n\n`;
}

test("a translated Antigravity stream measures the request body a bounded number of times", async () => {
  let serializations = 0;
  const body = {
    project: "test-project",
    model: "gemini-test",
    request: { contents: [{ role: "user", parts: [{ text: "word ".repeat(20_000) }] }] },
    // JSON.stringify calls toJSON each time the request body is serialized.
    metadata: {
      toJSON() {
        serializations += 1;
        return {};
      },
    },
  };

  const source = new ReadableStream({
    start(controller) {
      for (let i = 0; i < CHUNKS; i++) {
        controller.enqueue(enc.encode(antigravityChunk(i, i === CHUNKS - 1)));
      }
      controller.close();
    },
  });
  const text = await new Response(
    source.pipeThrough(
      createSSETransformStreamWithLogger(
        FORMATS.ANTIGRAVITY,
        FORMATS.CLAUDE,
        "antigravity",
        null,
        null,
        "gemini-test",
        null,
        body
      )
    )
  ).text();

  assert.equal(
    (text.match(/"text_delta"/g) || []).length,
    CHUNKS,
    "every chunk reaches the client"
  );
  assert.ok(
    serializations <= 5,
    `request body serialized ${serializations} times for ${CHUNKS} chunks; expected a small constant`
  );
});

test("isInputTokenCountPlausible measures a body once and keeps its verdicts", () => {
  let serializations = 0;
  const body = {
    model: "m",
    messages: [{ role: "user", content: "x".repeat(10_000) }],
    metadata: {
      toJSON() {
        serializations += 1;
        return {};
      },
    },
  };
  // The plausibility bound is twice the serialized body bytes plus 8,192.
  const bound = Buffer.byteLength(JSON.stringify(body), "utf8") * 2 + 8_192;
  serializations = 0;
  for (let i = 0; i < 3; i++) {
    assert.equal(isInputTokenCountPlausible(bound, body), true);
    assert.equal(isInputTokenCountPlausible(bound + 1, body), false);
  }
  assert.equal(serializations, 1, "the body is serialized on the first check only");
  // A body that references server-side context cannot be measured, so any count passes.
  const remote = { previous_response_id: "resp_1", input: [] };
  for (let i = 0; i < 2; i++) assert.equal(isInputTokenCountPlausible(10_000_000, remote), true);
});
