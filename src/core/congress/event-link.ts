import { CONGRESS_EVENT_ID } from "@/core/congress/constants";
import { IPN_CHILE_VARONES } from "@/core/units/ipn-chile";
import { CONGRESS_VARONES_EVENT } from "@/lib/experience/forms/congress-varones-calendar";
import { QUILICURA_NAZARETH_VENUE } from "@/lib/experience/forms/quilicura-nazareth-venue";

function sello(parts: { year: number; month: number; day: number; hour: number; minute: number }): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** Identidad del congreso para la agenda. No escribe fichas, pagos ni alojamiento. */
export function enlaceDelCongresoVarones2026() {
  return {
    id: CONGRESS_EVENT_ID,
    nombre: "3.° Congreso Nacional de Varones",
    inicio: sello(CONGRESS_VARONES_EVENT.start),
    termino: sello(CONGRESS_VARONES_EVENT.end),
    lugar: `${QUILICURA_NAZARETH_VENUE.name}, ${QUILICURA_NAZARETH_VENUE.address}`,
    ambitoKind: "departamento" as const,
    ambitoId: IPN_CHILE_VARONES.unitId,
    operacion: { tipo: "congreso" as const, eventId: CONGRESS_EVENT_ID },
  };
}
