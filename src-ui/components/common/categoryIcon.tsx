// ============================================================================
// File: categoryIcon.tsx
// Description: Shared category icon mapping for vault headers and details.
// ============================================================================

import React from "react";
import { KeyRound, CreditCard, FileText, Layers, Contact, Wifi, Terminal, Landmark } from "lucide-react";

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
