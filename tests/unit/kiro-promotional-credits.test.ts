import test from "node:test";
import assert from "node:assert/strict";
import { buildKiroUsageResult } from "../../open-sse/services/usage/kiro.ts";
import { parseQuotaData } from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/quotaParsing.ts";
test("Kiro shows active promotional credits separately without changing routing windows", () => {
  const bonus = {
    status: "ACTIVE",
    displayName: "Promo",
    currentUsage: 25,
    usageLimit: 100,
    expiresAt: 4102444800,
  };
  const result = buildKiroUsageResult({
    usageBreakdownList: [
      {
        resourceType: "CREDIT",
        currentUsageWithPrecision: 455,
        usageLimitWithPrecision: 500,
        freeTrialInfo: { currentUsageWithPrecision: 10, usageLimitWithPrecision: 50 },
        bonuses: [bonus, { ...bonus, status: "EXPIRED" }, { ...bonus, expiresAt: 1 }],
      },
    ],
  });
  assert.ok("quotas" in result);
  assert.deepEqual(Object.keys(result.quotas), ["credit", "credit_freetrial"]);
  const rows = parseQuotaData("kiro", result);
  assert.equal(rows.length, 3);
  const promo = rows.find((q) => q.name === "credit_bonus_1");
  assert.ok(promo);
  assert.equal(promo.remaining, 75);
  assert.equal(promo.total, 100);
  assert.match(promo.displayName, /Promo/);
  assert.match(promo.displayName, /2100-01-01/);
  assert.equal(promo.resetAt, null);
});

test("cached quota reload preserves the live Kiro bonus until a fresh response removes it", async () => {
  const { toProviderLimitsCacheEntry: entry } =
    await import("../../src/lib/usage/providerLimitsCache.ts");
  const { setProviderLimitsCache: save, getAllProviderLimitsCache: load } =
    await import("../../src/lib/db/providerLimits.ts");
  const quotas = { credit: { used: 91, total: 100 } };
  const bonus = { name: "credit_bonus_1", displayName: "Bonus", used: 1, total: 20, remaining: 19 };
  const live = { quotas, kiroBonuses: [bonus] };
  save("kiro-cache-regression", entry(live, "test"));
  assert.deepEqual(
    parseQuotaData("kiro", load()["kiro-cache-regression"]),
    parseQuotaData("kiro", live)
  );
  save("kiro-cache-regression", entry({ quotas }, "test"));
  assert.deepEqual(
    parseQuotaData("kiro", load()["kiro-cache-regression"]),
    parseQuotaData("kiro", { quotas })
  );
});
