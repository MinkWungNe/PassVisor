import { describe, it, expect } from "vitest";
import { mockVaultService } from "../../services/mockApi";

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

  it("floats to favorites when starred, updates updated_at, and drops below favorites when unstarred", async () => {
    const before = await mockVaultService.listEntryHeaders();
    const targetBefore = before.find((h) => h.id === "demo-ssh")!;
    expect(targetBefore.is_favorite).toBe(false);

    // Favorite -> floats into favorite group above non-favorite "demo-wifi"
    await mockVaultService.toggleFavorite("demo-ssh");
    const whileFav = await mockVaultService.listEntryHeaders();
    expect(whileFav.findIndex((h) => h.id === "demo-ssh")).toBeLessThan(
      whileFav.findIndex((h) => h.id === "demo-wifi")
    );

    // Unfavorite -> leaves favorite group (below favorite "demo-google") and bumps updated_at
    await mockVaultService.toggleFavorite("demo-ssh");
    const after = await mockVaultService.listEntryHeaders();
    const targetAfter = after.find((h) => h.id === "demo-ssh")!;
    expect(targetAfter.is_favorite).toBe(false);
    expect(targetAfter.updated_at).toBeGreaterThanOrEqual(targetBefore.updated_at);
    expect(after.findIndex((h) => h.id === "demo-ssh")).toBeGreaterThan(
      after.findIndex((h) => h.id === "demo-google")
    );
  });

  it("preserves many-to-many Labels and template in listEntryHeaders and syncs on rename/delete", async () => {
    const label = await mockVaultService.createCategory("TestLabel_Sync");
    const entryId = "label-sync-entry-1";
    await mockVaultService.createEntry({
      id: entryId,
      title: "Labelled WiFi",
      category: "wifi",
      categories: ["wifi", label.name],
      template: "wifi",
      is_favorite: false,
      fields: [],
      created_at: 1700000000,
      updated_at: 1700000000,
    });

    const headers1 = await mockVaultService.listEntryHeaders();
    const h1 = headers1.find((h) => h.id === entryId);
    expect(h1?.template).toBe("wifi");
    expect(h1?.categories).toEqual(["wifi", "TestLabel_Sync"]);

    await mockVaultService.renameCategory(label.id, "RenamedLabel_Sync");
    const headers2 = await mockVaultService.listEntryHeaders();
    const h2 = headers2.find((h) => h.id === entryId);
    expect(h2?.categories).toEqual(["wifi", "RenamedLabel_Sync"]);

    await mockVaultService.deleteCategory(label.id);
    const headers3 = await mockVaultService.listEntryHeaders();
    const h3 = headers3.find((h) => h.id === entryId);
    expect(h3?.categories).toEqual(["wifi"]);

    await mockVaultService.softDeleteEntry(entryId);
    await mockVaultService.purgeEntry(entryId);
  });
});
