import type { UnitStatus } from "@/core/units/types";

export interface DeliveredUnit {
  tenantId: string;
  unitId: string;
  status: UnitStatus;
  enabledAppIds: readonly string[];
}

/** El catálogo entregado cubre cada unidad del alcance. Si falta una, el traslado sigue pendiente. */
export function deliveredCatalogCovers(
  units: readonly DeliveredUnit[],
  tenantId: string,
  unitIds: readonly string[]
): boolean {
  const have = new Set(
    units.filter((unit) => unit.tenantId === tenantId).map((unit) => unit.unitId)
  );
  return unitIds.every((id) => have.has(id));
}
