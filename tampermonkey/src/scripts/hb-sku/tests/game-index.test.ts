import assert from "node:assert/strict";
import { test } from "node:test";
import { indexGames } from "../game-index";

const first = { key: "popucom_bundle", title: "POPUCOM", tpkdSkus: ["popucom_intr_bt20_bundle_steam"] };
const second = { key: "popucom_bundle_bt12", title: "POPUCOM", tpkdSkus: ["popucom_intr_bt12_bundle_steam"] };
const versions = [
  { sku: first.tpkdSkus[0], exclusiveCountries: ["IN", "TR"] },
  { sku: second.tpkdSkus[0] },
];

test("同名两份按条目编号区分，换序和跨档重复都不串用名单", () => {
  for (const bundleItems of [[first, second], [second, first]]) {
    const page = {
      slug: "buddy-packs",
      tiers: [{ bundleItems, redeemableItems: versions }, { bundleItems: [second] }],
    };
    const { byKey, byTitle } = indexGames({ page, region: "IN" });
    assert.equal(byKey.size, 2);
    assert.deepEqual(byKey.get(first.key)?.rows[0].allow, ["IN", "TR"]);
    assert.equal(byKey.get(first.key)?.rows[0].tag, "INTR");
    assert.deepEqual(byKey.get(second.key)?.rows, []);
    assert.equal(byTitle.get("popucom"), null);
  }
});

test("缺少某一份的发码信息时不能借用另一份", () => {
  const page = {
    slug: "buddy-packs",
    tiers: [{ bundleItems: [first, second], redeemableItems: [versions[0]] }],
  };
  const { byKey, byTitle } = indexGames({ page, region: "CN" });
  assert.ok(byKey.has(first.key));
  assert.ok(!byKey.has(second.key));
  assert.equal(byTitle.get("popucom"), null);
});

test("同一条目跨档复用时仍能按唯一标题回退", () => {
  const tier = { bundleItems: [first], redeemableItems: [versions[0]] };
  const { byKey, byTitle } = indexGames({ page: { slug: "single", tiers: [tier, tier] }, region: "IN" });
  assert.ok(byTitle.get("popucom"));
  assert.equal(byTitle.get("popucom"), byKey.get(first.key));
});
