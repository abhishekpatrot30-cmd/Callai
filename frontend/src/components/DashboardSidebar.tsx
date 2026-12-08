"use client";

interface DashboardSidebarProps {
  onQuickAddContact?: () => void;
}

/**
 * Legacy per-page sidebar retired now that WorkspaceShell / DashboardLayout
 * renders the unified CallMate AI collapsible sidebar across all workspace routes.
 */
export default function DashboardSidebar(_props: DashboardSidebarProps) {
  return null;
}
