## Summary

<!-- Briefly describe what this PR changes and why. -->

## Type of Change

- [ ] Bug fix (`v0.1.x`)
- [ ] Security hardening / fix
- [ ] Feature (`v0.2.0`+)
- [ ] Refactor / tests / documentation

## Security & UI Checklist

- [ ] No real secrets, `keystore.properties`, `*.keystore`, `*.db`, or debug credentials included
- [ ] Sensitive Rust data uses `Zeroizing` / `ZeroizeOnDrop` and avoids plaintext logs
- [ ] No native HTML `title=` attributes added in `src/` (custom `<Tooltip>` used instead)
- [ ] Verified Light & Dark theme and Desktop/Mobile layouts (if UI changed)

## Verification

- [ ] `npx tsc --noEmit` passes
- [ ] `npm test` passes
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml` passes
- [ ] `npm run build` succeeds cleanly without bundling `mockApi`
