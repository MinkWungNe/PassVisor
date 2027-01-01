import { describe, it, expect } from "vitest";
import {
  filterSettingsSearchItems,
  MAX_SETTINGS_SEARCH_CHARS,
  normalizeSettingsSearchText,
  type SettingsSearchItem,
} from "../../utils/settingsSearch";

const SAMPLE_ITEMS: SettingsSearchItem[] = [
  {
    id: "timeout",
    section: "security",
    sectionLabel: "Bảo mật",
    title: "Khóa tự động",
    description: "Tự động khóa vault sau thời gian không hoạt động",
    keywords: ["auto lock", "timeout", "khoa tu dong"],
  },
  {
    id: "change-password",
    section: "security",
    sectionLabel: "Bảo mật",
    title: "Đổi mật khẩu chính",
    description: "Cập nhật Master Password",
    keywords: ["master password", "doi mat khau"],
  },
  {
    id: "hardware-key",
    section: "security",
    sectionLabel: "Bảo mật",
    title: "Khóa bảo mật phần cứng",
    description: "FIDO2 / YubiKey",
    keywords: ["yubikey", "fido2", "hardware key"],
  },
  {
    id: "backup",
    section: "data",
    sectionLabel: "Dữ liệu",
    title: "Sao lưu & Nhập dữ liệu",
    description: "Xuất .pvbackup hoặc nhập từ Bitwarden, 1Password, CSV",
    keywords: ["backup", "csv", "bitwarden", "sao luu"],
  },
];

describe("settingsSearch (normal, edge, and security hardening)", () => {
  it("normalizes Vietnamese diacritics, đ/Đ, case, control characters, and caps length", () => {
    expect(normalizeSettingsSearchText("  Đổi   Mật\tKhẩu\u0000Chính  ")).toBe("doi mat khau chinh");
    const longInput = "a".repeat(MAX_SETTINGS_SEARCH_CHARS + 500);
    expect(normalizeSettingsSearchText(longInput).length).toBe(MAX_SETTINGS_SEARCH_CHARS);
  });

  it("matches bilingual multi-token queries regardless of accents and ranks title hits first", () => {
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "khoa tu dong").map((i) => i.id)).toEqual([
      "timeout",
    ]);
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "đổi mật khẩu").map((i) => i.id)).toEqual([
      "change-password",
    ]);
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "yubikey").map((i) => i.id)).toEqual([
      "hardware-key",
    ]);
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "csv bitwarden").map((i) => i.id)).toEqual([
      "backup",
    ]);
  });

  it("returns empty for blank/whitespace-only queries, emoji, and non-matching text", () => {
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "")).toEqual([]);
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "   \t\n  ")).toEqual([]);
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "🔐🚀")).toEqual([]);
    expect(filterSettingsSearchItems(SAMPLE_ITEMS, "nonexistent-setting")).toEqual([]);
  });

  it("safely handles regex metacharacters, ReDoS payloads, SQLi, and XSS strings without throwing", () => {
    const hostileInputs = [
      "((((((((((a+)+)+)+)+)+)+)+)+)+$",
      "[a-z++?*(unclosed\\",
      "' OR '1'='1' --; DROP TABLE entries;",
      "<img src=x onerror=alert(1)>",
      "<script>alert('xss')</script>",
    ];
    for (const payload of hostileInputs) {
      expect(() => filterSettingsSearchItems(SAMPLE_ITEMS, payload)).not.toThrow();
      expect(filterSettingsSearchItems(SAMPLE_ITEMS, payload)).toEqual([]);
    }
  });
});
