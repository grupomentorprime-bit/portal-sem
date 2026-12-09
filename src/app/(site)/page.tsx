import { PortalHome } from "@/components/portal/PortalHome";
import { PortalContainer, PortalSection } from "@/components/portal/layout";
import { PLATFORM_DISPLAY_NAME } from "@/core/branding/display";
import { isSemTenant } from "@/core/tenant/is-sem";
import { loadHomePage } from "@/core/portal";
import { getPortalContext } from "@/lib/portal/site";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { nelzuriEscritorioUrl } from "@/lib/nelzuri-app";
import { consolidatePageSeo, seoToMetadata, buildRenderContext, preparePageBlocks } from "@/core/portal";

export default async function HomePage() {
  const ctx = await getPortalContext();

  if (!ctx) {
    redirect(nelzuriEscritorioUrl() ?? "/login");
  }

  const { institution } = ctx.config;

  if (institution.status === "maintenance") {
    return (
      <PortalSection padding="lg">
        <PortalContainer size="sm" className="text-center">
          <p className="text-caption font-semibold uppercase tracking-widest text-secondary">
            Mantenimiento
          </p>
          <h1 className="mt-4 text-display-l text-foreground">{institution.name}</h1>
          <p className="mt-6 text-body text-muted">Estamos realizando mejoras. Vuelve pronto.</p>
        </PortalContainer>
      </PortalSection>
    );
  }

  if (institution.status === "inactive") {
    return (
      <PortalSection padding="lg">
        <PortalContainer size="sm" className="text-center">
          <p className="text-body text-muted">Portal temporalmente no disponible.</p>
        </PortalContainer>
      </PortalSection>
    );
  }

  return <PortalHome ctx={ctx} />;
}

export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getPortalContext();
  if (!ctx) {
    return {
      title: PLATFORM_DISPLAY_NAME,
      description:
        `${PLATFORM_DISPLAY_NAME} es la plataforma donde cada organización opera su sitio, sus personas y su comunicación, en su propia dirección.`,
    };
  }

  if (isSemTenant(ctx.tenant)) {
    return {
      title: "Tu llamado merece preparación",
      description:
        "Formación bíblica para un servicio real. Seminario Eclesiástico Mayor de IPN Chile — Iglesia Pentecostal Nazareth.",
    };
  }

  const page = await loadHomePage(ctx.tenant);
  const renderCtx = buildRenderContext({ tenantId: ctx.tenant, config: ctx.config });
  const blocks = preparePageBlocks(page, renderCtx);
  const seo = consolidatePageSeo(page, ctx.config, blocks);

  return seoToMetadata(seo);
}
