// ============================================================================
// File: mod.rs
// Description: Data models module entry point, re-exporting core vault entities
//              and status structures.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. Public Re-exports
// - Exposes all vault entry, payload, passkey, and category data structures.
// ----------------------------------------------------------------------------
pub mod entry;
pub use entry::*;
