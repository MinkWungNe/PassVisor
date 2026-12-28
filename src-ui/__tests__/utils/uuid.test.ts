import { describe, expect, it, vi, afterEach } from "vitest";
import { generateUuid } from "../../utils/uuid";

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("generateUuid (PLAT-03 Android 8.0+ WebView compatibility)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("produces a valid RFC 4122 v4 UUID using crypto.randomUUID when available", () => {
    const id = generateUuid();
    expect(id).toMatch(UUID_V4_RE);
  });

  it("falls back to crypto.getRandomValues when crypto.randomUUID is unavailable", () => {
    const origCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: origCrypto.getRandomValues.bind(origCrypto),
      randomUUID: undefined,
    });

    const a = generateUuid();
    const b = generateUuid();
    expect(a).toMatch(UUID_V4_RE);
    expect(b).toMatch(UUID_V4_RE);
    expect(a).not.toBe(b);
  });
});
