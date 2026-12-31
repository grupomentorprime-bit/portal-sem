import { redirect } from "next/navigation";
import { nelzuriEscritorioHref } from "@/lib/connect/policy";

export const dynamic = "force-dynamic";

/** La mesa vive en NELZURI. Esta ruta solo reenvía. */
export default function EscritorioPage() {
  redirect(nelzuriEscritorioHref());
}
