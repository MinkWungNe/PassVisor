import { describe, it, expect } from "vitest";
import {
  calculatePassphraseStrength,
  calculatePasswordStrength,
  generatePassphrase,
  generatePassword,
} from "../../services/passwordGen";
import { PASSPHRASE_WORDLIST } from "../../services/effWordlist";

describe("passwordGen", () => {
  it("generates password with requested length and guaranteed character sets", () => {
    const pwd = generatePassword({
      length: 20,
      uppercase: true,
      lowercase: true,
      numbers: true,
      symbols: true,
    });

    expect(pwd).toHaveLength(20);
    expect(/[A-Z]/.test(pwd)).toBe(true);
    expect(/[a-z]/.test(pwd)).toBe(true);
    expect(/[0-9]/.test(pwd)).toBe(true);
    expect(/[^a-zA-Z0-9]/.test(pwd)).toBe(true);
  });

  it("falls back to lowercase + numbers when all sets are unchecked", () => {
    const pwd = generatePassword({
      length: 12,
      uppercase: false,
      lowercase: false,
      numbers: false,
      symbols: false,
    });

    expect(pwd).toHaveLength(12);
    expect(/^[a-z0-9]+$/.test(pwd)).toBe(true);
  });

  it("maps password entropy to consistent non-colliding strength tiers", () => {
    expect(calculatePasswordStrength("").score).toBe(0);
    expect(calculatePasswordStrength("abc").label).toBe("Very Weak");
    expect(calculatePasswordStrength("abc").score).toBe(1);

    const weak = calculatePasswordStrength("abcdefgh"); // 8 * log2(26) = 38 bits
    expect(weak.label).toBe("Weak");
    expect(weak.score).toBe(1);

    const fair = calculatePasswordStrength("abcdefghij"); // 10 * log2(26) = 47 -> wait, 12 chars lowercase = 56 bits
    expect(fair.label).toBe("Weak");
    expect(calculatePasswordStrength("abcdefghijkl").label).toBe("Fair");
    expect(calculatePasswordStrength("abcdefghijkl").score).toBe(2);

    const strong = calculatePasswordStrength("Abcdefgh1234"); // 12 * log2(62) = 71 bits
    expect(strong.label).toBe("Strong");
    expect(strong.score).toBe(3);

    const veryStrong = calculatePasswordStrength("Abcdefgh1234!@#$"); // 16 * log2(95) = 105 bits
    expect(veryStrong.label).toBe("Very Strong");
    expect(veryStrong.score).toBe(4);
  });

  it("generates diceware passphrases with word count, separator, capitalization, and number", () => {
    expect(PASSPHRASE_WORDLIST.length).toBe(512);

    const phrase = generatePassphrase({
      wordCount: 6,
      separator: "-",
      capitalize: true,
      includeNumber: true,
    });

    const parts = phrase.split("-");
    expect(parts).toHaveLength(6);
    expect(parts.every((w) => /^[A-Z][a-z]+\d*$/.test(w))).toBe(true);
    expect(parts.some((w) => /\d+$/.test(w))).toBe(true);

    const strength = calculatePassphraseStrength({
      wordCount: 6,
      separator: "-",
      capitalize: true,
      includeNumber: true,
    });
    expect(strength.entropy).toBeGreaterThanOrEqual(60);
    expect(strength.score).toBeGreaterThanOrEqual(2);
  });
});
