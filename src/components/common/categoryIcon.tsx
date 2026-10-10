// ============================================================================
// File: categoryIcon.tsx
// Description: Shared category icon mapping for vault headers and details.
// ============================================================================

import React from "react";
import { KeyRound, CreditCard, FileText, Layers } from "lucide-react";

export function getCategoryIcon(category: string, size = 15): React.ReactElement {
  switch (category.toLowerCase()) {
    case "login":
      return <KeyRound size={size} />;
    case "card":
      return <CreditCard size={size} />;
    case "note":
      return <FileText size={size} />;
    default:
      return <Layers size={size} />;
  }
}
