// ============================================================================
// File: SyncProviderIcon.tsx
// Description: Unified icon renderer for BYOS Cloud Sync providers (Google
//              Drive, OneDrive, Local Folder, WebDAV, S3-compatible).
// ============================================================================

import React from "react";
import { Cloud, Database, FolderSync, Globe } from "lucide-react";
import { SyncProviderType } from "../../types";
import { GoogleDriveIcon } from "./GoogleDriveIcon";
import { OneDriveIcon } from "./OneDriveIcon";

export interface SyncProviderIconProps {
  providerType?: SyncProviderType | null;
  size?: number;
  className?: string;
}

export const SyncProviderIcon: React.FC<SyncProviderIconProps> = ({
  providerType,
  size = 18,
  className = "",
}) => {
  switch (providerType) {
    case "g_drive":
      return <GoogleDriveIcon size={size} className={className} />;
    case "one_drive":
      return <OneDriveIcon size={size} className={className} />;
    case "local_folder":
      return <FolderSync size={size} className={`text-zinc-700 dark:text-zinc-200 ${className}`.trim()} />;
    case "web_dav":
      return <Globe size={size} className={`text-zinc-700 dark:text-zinc-200 ${className}`.trim()} />;
    case "s3_compatible":
      return <Database size={size} className={`text-zinc-700 dark:text-zinc-200 ${className}`.trim()} />;
    default:
      return <Cloud size={size} className={`text-zinc-500 dark:text-zinc-400 ${className}`.trim()} />;
  }
};
