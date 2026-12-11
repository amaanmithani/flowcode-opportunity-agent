import type { ChatMessage, Version, View } from "@/lib/plan/types";
import type { VersionSummary } from "@/lib/plan/store";

export interface WorkspaceData {
  head: Version;
  versions: VersionSummary[];
  chat: ChatMessage[];
  views: View[];
  store: "redis" | "file";
}
