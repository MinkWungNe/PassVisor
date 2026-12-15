import { describe, it, expect } from "vitest";
import { mockVaultService } from "./mockApi";

describe("mockVaultService deep search", () => {
  it("matches title, email/text, url, and notes while excluding concealed passwords", async () => {
    expect((await mockVaultService.searchEntryHeaders("alex.chen@gmail.com")).map((h) => h.id)).toContain(
      "demo-google"
    );
    expect((await mockVaultService.searchEntryHeaders("github.com")).map((h) => h.id)).toContain(
      "demo-github"
    );
    expect((await mockVaultService.searchEntryHeaders("backup codes")).map((h) => h.id)).toContain(
      "demo-google"
    );
    expect((await mockVaultService.searchEntryHeaders("Chase")).map((h) => h.id)).toContain(
      "demo-card"
    );
    expect(await mockVaultService.searchEntryHeaders("g8#K9$vL2")).toHaveLength(0);
  });

  it("restores original sort order after unfavoriting without mutating updated_at", async () => {
    const before = await mockVaultService.listEntryHeaders();
    // Pick a non-favorite older entry ("demo-ssh" has updated_at 1718290000, below "demo-wifi" 1718310000)
    const targetBefore = before.find((h) => h.id === "demo-ssh")!;
    expect(targetBefore.is_favorite).toBe(false);

    // Favorite -> floats into favorite group above "demo-wifi"
    await mockVaultService.toggleFavorite("demo-ssh");
    const whileFav = await mockVaultService.listEntryHeaders();
    expect(whileFav.findIndex((h) => h.id === "demo-ssh")).toBeLessThan(
      whileFav.findIndex((h) => h.id === "demo-wifi")
    );

    // Unfavorite -> returns below "demo-wifi" with original updated_at intact
    await mockVaultService.toggleFavorite("demo-ssh");
    const after = await mockVaultService.listEntryHeaders();
    const targetAfter = after.find((h) => h.id === "demo-ssh")!;
    expect(targetAfter.is_favorite).toBe(false);
    expect(targetAfter.updated_at).toBe(targetBefore.updated_at);
    expect(after.findIndex((h) => h.id === "demo-ssh")).toBeGreaterThan(
      after.findIndex((h) => h.id === "demo-wifi")
    );
  });
});
