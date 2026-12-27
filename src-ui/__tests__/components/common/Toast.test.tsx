import { describe, expect, it, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Toast } from "../../../components/common/Toast";

describe("Toast", () => {
  afterEach(() => {
    cleanup();
  });

  it("uses full-width flex centering wrapper instead of left-1/2 50vw wrapping", () => {
    render(<Toast message="Đã đồng bộ kho mật khẩu" type="info" />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Đã đồng bộ kho mật khẩu");
    expect(status.className).toContain("w-fit");
    expect(status.parentElement?.className).toContain("inset-x-4");
    expect(status.parentElement?.className).toContain("flex");
    expect(status.parentElement?.className).toContain("justify-center");
  });
});
