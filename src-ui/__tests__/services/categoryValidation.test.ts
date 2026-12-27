import { describe, it, expect } from "vitest";
import { validateCategoryName } from "../../services/categoryValidation";

describe("validateCategoryName", () => {
  it("accepts valid ASCII, Unicode Vietnamese, spaces, '_', '-', '+' and normalizes spaces", () => {
    const res = validateCategoryName("  Ngân   Hàng_24+7-VIP ");
    expect(res).toEqual({
      ok: true,
      name: "Ngân Hàng_24+7-VIP",
      normalized: "ngân hàng_24+7-vip",
    });
  });

  it("rejects escape, injection, control, reserved, and over-length names", () => {
    expect(validateCategoryName("")).toMatchObject({ ok: false, errorKey: "cat.errLength" });
    expect(validateCategoryName("a".repeat(33))).toMatchObject({ ok: false, errorKey: "cat.errLength" });
    expect(validateCategoryName("Line\nBreak")).toMatchObject({ ok: false, errorKey: "cat.errControl" });
    expect(validateCategoryName("Dev/Ops")).toMatchObject({ ok: false, errorKey: "cat.errCharset" });
    expect(validateCategoryName("Bad\\Path")).toMatchObject({ ok: false, errorKey: "cat.errCharset" });
    expect(validateCategoryName("<script>")).toMatchObject({ ok: false, errorKey: "cat.errCharset" });
    expect(validateCategoryName("SQL%Wildcard")).toMatchObject({ ok: false, errorKey: "cat.errCharset" });
    expect(validateCategoryName("Login")).toMatchObject({ ok: false, errorKey: "cat.errReserved" });
    expect(validateCategoryName("all")).toMatchObject({ ok: false, errorKey: "cat.errReserved" });
    expect(validateCategoryName("Trash")).toMatchObject({ ok: false, errorKey: "cat.errReserved" });
  });

  it("detects case-insensitive duplicates including Vietnamese accents", () => {
    const res = validateCategoryName("ngân hàng", ["Ngân Hàng", "Work"]);
    expect(res).toMatchObject({ ok: false, errorKey: "cat.errDuplicate" });
  });
});
