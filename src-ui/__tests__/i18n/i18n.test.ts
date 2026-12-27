import { describe, it, expect } from "vitest";
import { en } from "../../i18n/en";
import { vi } from "../../i18n/vi";
import { translate } from "../../i18n/index";

describe("i18n dictionaries", () => {
  it("keeps en and vi key sets strictly aligned", () => {
    const enKeys = Object.keys(en).sort();
    const viKeys = Object.keys(vi).sort();
    expect(viKeys).toEqual(enKeys);
  });

  it("interpolates template parameters cleanly in both languages", () => {
    expect(translate("en", "list.itemsCount", { count: 5 })).toBe("Items (5)");
    expect(translate("vi", "list.itemsCount", { count: 5 })).toBe("Mục (5)");
    expect(translate("vi", "cat.deleteConfirm", { name: "Ngân hàng" })).toContain("Ngân hàng");
  });
});
