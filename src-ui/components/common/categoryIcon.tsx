// ============================================================================
// File: categoryIcon.tsx
// Description: Shared category icon mapping for vault headers and details.
// ============================================================================

import React from "react";
import { KeyRound, CreditCard, FileText, Layers, Contact, Wifi, Terminal, Landmark } from "lucide-react";

// ----------------------------------------------------------------------------
// 1. getCategoryIcon
// - Maps a vault item category identifier to its corresponding Lucide icon.
//
// Args:
//   - category: Case-insensitive category key (e.g. login, card, note).
//   - size: Optional icon pixel size (defaults to 15).
//
// Return:
//   - React.ReactElement: Rendered Lucide icon for the category.
// ----------------------------------------------------------------------------
export function getCategoryIcon(category: string, size = 15): React.ReactElement {
  switch (category.toLowerCase()) {
    case "login":
      return <KeyRound size={size} />;
    case "card":
      return <CreditCard size={size} />;
    case "note":
      return <FileText size={size} />;
    case "identity":
      return <Contact size={size} />;
    case "wifi":
      return <Wifi size={size} />;
    case "ssh_key":
      return <Terminal size={size} />;
    case "bank":
      return <Landmark size={size} />;
    default:
      return <Layers size={size} />;
  }
}
