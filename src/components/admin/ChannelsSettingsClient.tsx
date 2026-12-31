"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { NetworkTile, type NetworkId } from "@/components/brand/NetworkMark";
import { useDeferredEffect } from "@/hooks/use-deferred-effect";
import { Button, Modal } from "@/components/ui";
import { PLATFORM_DISPLAY_NAME } from "@/core/branding/display";
import { aek } from "@/components/admin/kit/utils/tokens";
import type {
  GrowthWhatsAppConnectionPublic,
  WhatsAppChannelAdminView,
} from "@/core/growth/whatsapp";
import {
  GROWTH_CHANNELS_CAN_REPLY_LABEL,
  GROWTH_CHANNELS_COMING_SOON,
  GROWTH_CHANNELS_COMPLETE_CONNECTION_LABEL,
  GROWTH_CHANNELS_CONNECT_LABEL,
  GROWTH_CHANNELS_DISCONNECT_LABEL,
  GROWTH_CHANNELS_NUMBER_LABEL,
  GROWTH_CHANNELS_PAUSE_LABEL,
  GROWTH_CHANNELS_RECEIVES_LABEL,
  GROWTH_CHANNELS_RESUME_LABEL,
  GROWTH_CHANNELS_TEST_FAIL,
  GROWTH_CHANNELS_TEST_LABEL,
  GROWTH_CHANNELS_TEST_OK,
  GROWTH_CHANNELS_UNAVAILABLE,
  GROWTH_CHANNELS_UPDATED_LABEL,
  GROWTH_CHANNELS_VIEW_MESSAGES_LABEL,
  GROWTH_CHANNELS_WHATSAPP_LABEL,
} from "@/lib/growth/labels";
import { cn } from "@/lib/utils";

type TestStatus = "idle" | "testing" | "success" | "error";
type ChannelStatus = WhatsAppChannelAdminView["status"];

interface ChannelPayload {
  ok?: boolean;
  error?: string;
  message?: string;
  available?: boolean;
  connection?: GrowthWhatsAppConnectionPublic | null;
  channel?: WhatsAppChannelAdminView;
  qrCode?: string | null;
}

const CHANNEL_ENDPOINT = "/api/admin/integrations/whatsapp";
const STATUS_POLL_MS = 3000;
const QR_REFRESH_EVERY = 8;

const FUTURE_CHANNELS: {
  id: string;
  network: NetworkId;
  label: string;
  description: string;
}[] = [
  {
    id: "instagram",
    network: "instagram",
    label: "Instagram",
    description: "Mensajes directos de la cuenta",
  },
  {
    id: "facebook",
    network: "facebook",
    label: "Facebook",
    description: "Conversaciones de Messenger de la página",
  },
  {
    id: "site-chat",
    network: "chat",
    label: "Chat del sitio",
    description: "Atención en tiempo real en el portal",
  },
  {
    id: "email",
    network: "email",
    label: "Correo",
    description: "Bandeja unificada de correo",
  },
];

async function requestChannel(
  path: string,
  init?: RequestInit
): Promise<{ status: number; data: ChannelPayload }> {
  try {
    const res = await fetch(path, { cache: "no-store", ...init });
    const data = ((await res.json().catch(() => null)) ?? {}) as ChannelPayload;
    return { status: res.status, data };
  } catch {
    return { status: 0, data: {} };
  }
}

function formatUpdatedAt(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("es-CL", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function CapabilityRow({
  ok,
  label,
}: {
  ok: boolean;
  label: string;
}) {
  return (
    <li
      className={cn(
        "flex items-center gap-2.5 text-sm",
        ok ? "text-foreground" : "text-muted"
      )}
    >
      <span
        className={cn(
          "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs",
          ok
            ? "bg-success/15 text-success"
            : "bg-muted/60 text-muted"
        )}
        aria-hidden
      >
        {ok ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : "–"}
      </span>
      <span>{label}</span>
    </li>
  );
}

function ChannelStatusPill({
  status,
  label,
}: {
  status: ChannelStatus;
  label: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold tracking-wide",
        status === "connected" && "bg-success/12 text-success",
        status === "paused" && "bg-warning/12 text-warning",
        status === "incomplete" && "bg-warning/12 text-warning",
        status === "not_connected" && "bg-muted/70 text-muted"
      )}
      data-channel-status-label
    >
      {label}
    </span>
  );
}

function SecondaryAction({
  children,
  onClick,
  href,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
}) {
  const className = cn(
    "text-sm text-muted transition-colors hover:text-foreground",
    disabled && "pointer-events-none opacity-50"
  );

  if (href && !disabled) {
    return (
      <a href={href} className={className}>
        {children}
      </a>
    );
  }

  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

function SecondaryDivider() {
  return (
    <span className="select-none text-sm text-border" aria-hidden>
      ·
    </span>
  );
}

export function ChannelsSettingsClient() {
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [available, setAvailable] = useState(false);
  const [channel, setChannel] = useState<WhatsAppChannelAdminView | null>(null);
  const [connection, setConnection] =
    useState<GrowthWhatsAppConnectionPublic | null>(null);
  const [error, setError] = useState("");
  const [testStatus, setTestStatus] = useState<TestStatus>("idle");
  const [testMessage, setTestMessage] = useState("");
  const [toggling, setToggling] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const hasQrRef = useRef(false);

  const applyPayload = useCallback((data: ChannelPayload) => {
    if ("connection" in data) setConnection(data.connection ?? null);
    if (data.channel) setChannel(data.channel);
    if (typeof data.available === "boolean") setAvailable(data.available);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setForbidden(false);
    setError("");
    const { status, data } = await requestChannel(CHANNEL_ENDPOINT);
    if (status === 403 || status === 401) {
      setForbidden(true);
      setLoading(false);
      return;
    }
    if (!data.ok) {
      setError(data.error ?? "No se pudo cargar los canales.");
      setLoading(false);
      return;
    }
    applyPayload(data);
    setLoading(false);
  }, [applyPayload]);

  useDeferredEffect(() => {
    void load();
  }, [load]);

  const requestQr = useCallback(async () => {
    const { data } = await requestChannel(`${CHANNEL_ENDPOINT}/connect`, {
      method: "POST",
    });
    if (!data.ok) {
      setError(data.error ?? "No se pudo iniciar la conexión de WhatsApp.");
      return false;
    }
    applyPayload(data);
    if (data.connection?.linked) {
      setQrOpen(false);
      setQrCode(null);
      return true;
    }
    hasQrRef.current = Boolean(data.qrCode);
    setQrCode(data.qrCode ?? null);
    setQrOpen(true);
    return true;
  }, [applyPayload]);

  useEffect(() => {
    if (!qrOpen) return;
    let cancelled = false;
    let ticks = 0;
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      ticks += 1;
      const { data } = await requestChannel(CHANNEL_ENDPOINT);
      if (cancelled) return;
      if (data.ok) {
        applyPayload(data);
        if (data.connection?.linked) {
          setQrOpen(false);
          setQrCode(null);
          return;
        }
      }
      if (!hasQrRef.current || ticks % QR_REFRESH_EVERY === 0) {
        await requestQr();
        if (cancelled) return;
      }
      timer = setTimeout(() => void poll(), STATUS_POLL_MS);
    }

    timer = setTimeout(() => void poll(), STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [qrOpen, applyPayload, requestQr]);

  async function handleConnect() {
    setConnecting(true);
    setError("");
    await requestQr();
    setConnecting(false);
  }

  function closeQr() {
    setQrOpen(false);
    setQrCode(null);
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    setError("");
    const { data } = await requestChannel(CHANNEL_ENDPOINT, {
      method: "DELETE",
    });
    if (!data.ok) {
      setError(data.error ?? "No se pudo desconectar WhatsApp.");
      setDisconnecting(false);
      return;
    }
    applyPayload(data);
    setTestMessage("");
    setDisconnecting(false);
  }

  async function handleToggleEnabled() {
    if (!connection) return;
    setToggling(true);
    setError("");
    const nextEnabled = !connection.enabled;
    const { data } = await requestChannel(CHANNEL_ENDPOINT, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: nextEnabled }),
    });
    if (!data.ok) {
      setError(data.error ?? "No se pudo actualizar el estado.");
      setToggling(false);
      return;
    }
    applyPayload(data);
    setToggling(false);
  }

  async function handleTest() {
    setTestStatus("testing");
    setTestMessage("");
    setError("");
    const { data } = await requestChannel(
      "/api/admin/integrations/whatsapp/test",
      { method: "POST" }
    );
    if (!data.ok) {
      setTestStatus("error");
      setTestMessage(data.error ?? GROWTH_CHANNELS_TEST_FAIL);
      return;
    }
    setTestStatus("success");
    setTestMessage(data.message ?? GROWTH_CHANNELS_TEST_OK);
    setTimeout(() => setTestStatus("idle"), 4000);
  }

  if (loading) {
    return <p className="text-sm text-muted">Cargando canales…</p>;
  }

  if (forbidden) {
    return (
      <p className="text-sm text-muted">
        No tienes permisos para administrar canales de mensajería.
      </p>
    );
  }

  const status = channel?.status ?? "not_connected";
  const updatedLabel = formatUpdatedAt(channel?.updatedAt ?? null);
  const statusLabel = channel?.statusLabel ?? "No conectado";

  const primaryAction =
    status === "not_connected" || status === "incomplete" ? (
      <Button
        type="button"
        variant="primary"
        onClick={() => void handleConnect()}
        disabled={connecting || !available}
      >
        {connecting
          ? "Conectando…"
          : status === "incomplete"
            ? GROWTH_CHANNELS_COMPLETE_CONNECTION_LABEL
            : GROWTH_CHANNELS_CONNECT_LABEL}
      </Button>
    ) : status === "paused" ? (
      <Button
        type="button"
        variant="primary"
        onClick={() => void handleToggleEnabled()}
        disabled={toggling}
      >
        {GROWTH_CHANNELS_RESUME_LABEL}
      </Button>
    ) : (
      <Button type="button" variant="primary" href="/admin/mensajes">
        {GROWTH_CHANNELS_VIEW_MESSAGES_LABEL}
      </Button>
    );

  const secondaryItems: Array<{ key: string; node: ReactNode }> = [];
  if (status !== "not_connected") {
    if (status !== "connected") {
      secondaryItems.push({
        key: "messages",
        node: (
          <SecondaryAction href="/admin/mensajes">
            {GROWTH_CHANNELS_VIEW_MESSAGES_LABEL}
          </SecondaryAction>
        ),
      });
    }
    secondaryItems.push({
      key: "disconnect",
      node: (
        <SecondaryAction
          onClick={() => void handleDisconnect()}
          disabled={disconnecting}
        >
          {disconnecting ? "Desconectando…" : GROWTH_CHANNELS_DISCONNECT_LABEL}
        </SecondaryAction>
      ),
    });
    secondaryItems.push({
      key: "test",
      node: (
        <SecondaryAction
          onClick={() => void handleTest()}
          disabled={testStatus === "testing"}
        >
          {testStatus === "testing" ? "Probando…" : GROWTH_CHANNELS_TEST_LABEL}
        </SecondaryAction>
      ),
    });
    if (status === "connected") {
      secondaryItems.push({
        key: "pause",
        node: (
          <SecondaryAction
            onClick={() => void handleToggleEnabled()}
            disabled={toggling}
          >
            {GROWTH_CHANNELS_PAUSE_LABEL}
          </SecondaryAction>
        ),
      });
    }
  }

  return (
    <div className="space-y-8" data-channels-settings>
      <section
        className={cn(
          aek.surface,
          "relative overflow-hidden shadow-[var(--admin-shadow-panel)]"
        )}
        data-channel="whatsapp"
        data-status={status}
      >
        <div
          className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-[var(--color-success)]"
          aria-hidden
        />
        <div className="space-y-6 p-5 sm:p-6 lg:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3.5">
              <NetworkTile id="whatsapp" className="h-12 w-12 rounded-[var(--radius-md)]" />
              <div className="min-w-0">
                <h2 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
                  {GROWTH_CHANNELS_WHATSAPP_LABEL}
                </h2>
                <p className="mt-0.5 text-sm text-muted">
                  Canal activo de mensajería
                </p>
              </div>
            </div>
            <ChannelStatusPill status={status} label={statusLabel} />
          </div>

          {channel?.displayPhoneNumber ? (
            <p
              className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]"
              data-channel-phone
            >
              <span className="sr-only">{GROWTH_CHANNELS_NUMBER_LABEL}: </span>
              {channel.displayPhoneNumber}
            </p>
          ) : status === "incomplete" ? (
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Escanea el código QR con tu teléfono para terminar de vincular WhatsApp.
            </p>
          ) : status !== "not_connected" ? (
            <p className="text-sm text-muted">
              <span>{GROWTH_CHANNELS_NUMBER_LABEL}:</span> sin número visible
            </p>
          ) : (
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              Vincula tu WhatsApp escaneando un código QR. {PLATFORM_DISPLAY_NAME} recibe
              los mensajes de este Espacio y te deja responder desde Mensajes.
            </p>
          )}

          {status !== "not_connected" ? (
            <ul className="space-y-2.5" data-channel-capabilities>
              <CapabilityRow
                ok={Boolean(channel?.receivesMessages)}
                label={GROWTH_CHANNELS_RECEIVES_LABEL}
              />
              <CapabilityRow
                ok={Boolean(channel?.canReplyFromMensajes)}
                label={GROWTH_CHANNELS_CAN_REPLY_LABEL}
              />
            </ul>
          ) : null}

          {updatedLabel && status !== "not_connected" ? (
            <p className="text-xs text-muted">
              {GROWTH_CHANNELS_UPDATED_LABEL}: {updatedLabel}
            </p>
          ) : null}

          {!available && !error ? (
            <p className="text-sm text-muted" data-channel-unavailable>
              {GROWTH_CHANNELS_UNAVAILABLE}
            </p>
          ) : null}

          {error && !qrOpen ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          {testMessage ? (
            <p
              className={cn(
                "text-sm",
                testStatus === "success"
                  ? "text-success"
                  : "text-destructive"
              )}
              data-channel-test-result
              role="status"
            >
              {testMessage}
            </p>
          ) : null}

          <div className="flex flex-col gap-4 border-t border-[var(--admin-border-subtle)] pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              {primaryAction}
            </div>
            {secondaryItems.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
                {secondaryItems.map((item, index) => (
                  <span
                    key={item.key}
                    className="inline-flex items-center gap-2.5"
                  >
                    {index > 0 ? <SecondaryDivider /> : null}
                    {item.node}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="space-y-4" data-channels-future>
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Otros canales
          </h3>
          <p className="mt-1 text-sm text-muted">
            Formarán parte del mismo centro cuando estén listos.
          </p>
        </div>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {FUTURE_CHANNELS.map((item) => {
            return (
              <li
                key={item.id}
                className={cn(
                  aek.surfaceMuted,
                  "flex items-start gap-3.5 px-4 py-4 opacity-[0.72]"
                )}
                data-channel-future={item.id}
                aria-disabled="true"
              >
                <NetworkTile id={item.network} className="h-10 w-10 rounded-[var(--radius-md)]" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {item.label}
                  </p>
                  <p className="text-sm leading-snug text-muted">
                    {item.description}
                  </p>
                  <p className="pt-0.5 text-xs font-medium text-muted">
                    {GROWTH_CHANNELS_COMING_SOON}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <Modal
        open={qrOpen}
        onClose={closeQr}
        title="Conectar WhatsApp"
        description="En tu teléfono abre WhatsApp, entra a Dispositivos vinculados y escanea este código."
        size="md"
      >
        <div className="flex flex-col items-center gap-4 p-6 pt-1" data-channel-qr>
          <div className="flex h-64 w-64 items-center justify-center rounded-[var(--radius-md)] border border-[var(--admin-border-subtle)] bg-white p-2">
            {qrCode ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrCode}
                alt="Código QR para vincular WhatsApp"
                className="h-full w-full object-contain"
              />
            ) : (
              <p className="px-4 text-center text-sm text-[var(--gray-600)]">
                Generando el código QR…
              </p>
            )}
          </div>
          <p className="text-sm text-muted" role="status">
            Esperando que escanees el código…
          </p>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex w-full flex-col-reverse gap-2 border-t border-[var(--admin-border-subtle)] pt-4 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={closeQr}>
              Cerrar
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleConnect()}
              disabled={connecting}
            >
              {connecting ? "Actualizando…" : "Actualizar código"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}