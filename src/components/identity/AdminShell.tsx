"use client";

import { usePathname } from "next/navigation";
import { AdminChromeProvider } from "@/components/admin/AdminChromeContext";
import { AdminInstitutionalHeader } from "@/components/admin/AdminInstitutionalHeader";
import { HelpAskHost } from "@/components/admin/HelpAsk";
import { ToastProvider } from "@/components/admin/kit/states/Toast";
import { AdminShellV2 } from "@/components/admin/shell-v2/AdminShellV2";
import type { AdminTenantBranding } from "@/components/admin/shell-v2/types";
import type { AdminUserSummary } from "@/components/admin/AdminUserMenuPanel";

interface AdminShellProps {
  children: React.ReactNode;
  user: AdminUserSummary | null;
  compatMode: boolean;
  permissions: string[];
  roleCodes?: string[];
  shellV2?: boolean;
  branding?: AdminTenantBranding;
  navBadges?: Record<string, number>;
  enabledAppIds?: string[] | null;
  showCongressVarones?: boolean;
  shellScope?: { growthOs: boolean; opened: readonly string[] } | null;
  escritorioHref?: string | null;
}

export function AdminShell({
  children,
  user,
  compatMode,
  permissions,
  roleCodes = [],
  shellV2 = false,
  branding,
  navBadges,
  enabledAppIds = null,
  showCongressVarones = false,
  shellScope = null,
  escritorioHref = null,
}: AdminShellProps) {
  const pathname = usePathname();
  const hideChrome = pathname === "/admin/login";

  if (hideChrome) {
    return <>{children}</>;
  }

  // Shell V2 es el camino activo (default ON). V1 solo con ADMIN_SHELL_V2=false.
  const shell = shellV2 && branding ? (
    <AdminChromeProvider shellV2>
      <AdminShellV2
        user={user}
        compatMode={compatMode}
        permissions={permissions}
        roleCodes={roleCodes}
        branding={branding}
        navBadges={navBadges}
        enabledAppIds={enabledAppIds}
        showCongressVarones={showCongressVarones}
        shellScope={shellScope}
        escritorioHref={escritorioHref}
      >
        {children}
      </AdminShellV2>
    </AdminChromeProvider>
  ) : (
    <AdminChromeProvider shellV2={false}>
      <div className="min-h-screen bg-background-soft">
        {/* @deprecated Shell V1 — compatibilidad de emergencia; no es el flujo activo */}
        <AdminInstitutionalHeader
          user={user}
          compatMode={compatMode}
          permissions={permissions}
          roleCodes={roleCodes}
          shellScope={shellScope}
        />
        {children}
      </div>
    </AdminChromeProvider>
  );

  return (
    <ToastProvider>
      <HelpAskHost>{shell}</HelpAskHost>
    </ToastProvider>
  );
}
