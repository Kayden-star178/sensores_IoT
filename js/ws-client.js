// Cliente WSS del backend: pide un ticket de un solo uso (POST /vehiculos/{id}/ws-ticket) y se
// conecta a wss://…/ws/vehiculos/{id}?ticket=…. Reconecta con espera creciente (1 s → 30 s) hasta
// WS_MAX_REINTENTOS. NUNCA reenvía comandos al reconectar: el canal solo ESCUCHA eventos.
import { CONFIG } from "./config.js";

export const TIPOS_EVENTO = Object.freeze(new Set([
  // Copia de TipoEvento (app/websocket/eventos.py del backend 4.3).
  "estado_actual", "movimiento_individual", "conexion_actualizada", "demo_inicio", "demo_movimiento",
  "demo_fin", "demo_cancelada", "demo_error", "detener", "sesion_invitado", "acceso_finalizado", "error", "pong",
]));

const CIERRES_DEFINITIVOS = new Map([
  [4401, "Sesión o ticket no válido (4401)."],
  [4403, "Sin permiso sobre la unidad (4403)."],
  [4404, "La unidad no existe (4404)."],
]);

/** Valida y normaliza un evento del contrato {tipo, id_vehiculo, comando, codigo, marca_temporal, datos}. */
export function validarEvento(crudo, idVehiculo) {
  let e;
  try { e = typeof crudo === "string" ? JSON.parse(crudo) : crudo; } catch { return null; }
  if (!e || typeof e !== "object" || typeof e.tipo !== "string") return null;
  if (!TIPOS_EVENTO.has(e.tipo)) return null;
  if (e.id_vehiculo !== undefined && e.id_vehiculo !== null && Number(e.id_vehiculo) !== idVehiculo) return null;
  return {
    tipo: e.tipo,
    id_vehiculo: e.id_vehiculo ?? idVehiculo,
    comando: typeof e.comando === "string" ? e.comando : null,
    codigo: Number.isInteger(e.codigo) ? e.codigo : null,
    marca_temporal: typeof e.marca_temporal === "string" ? e.marca_temporal : null,
    datos: e.datos && typeof e.datos === "object" ? e.datos : null,
  };
}

export function esperaReintento(intento, min = CONFIG.WS_REINTENTO_MIN_MS, max = CONFIG.WS_REINTENTO_MAX_MS) {
  return Math.min(max, min * 2 ** Math.max(0, intento - 1));
}

export class ClienteWs {
  #api;
  #idVehiculo;
  #ws = null;
  #intento = 0;
  #reloj = null;
  #ping = null;
  #activo = false;
  #alEvento;
  #alEstado;

  /** @param {{api: import("./api-client.js").ClienteApi, idVehiculo: number, alEvento: Function, alEstado: Function}} o */
  constructor({ api, idVehiculo, alEvento, alEstado }) {
    this.#api = api;
    this.#idVehiculo = idVehiculo;
    this.#alEvento = alEvento;
    this.#alEstado = alEstado;
  }

  get conectado() { return this.#ws?.readyState === WebSocket.OPEN; }

  iniciar() {
    if (this.#activo) return;
    this.#activo = true;
    this.#intento = 0;
    this.#conectar();
  }

  detener() {
    this.#activo = false;
    clearTimeout(this.#reloj);
    clearInterval(this.#ping);
    const ws = this.#ws;
    this.#ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, "cliente");
    this.#alEstado({ estado: "desconectado", mensaje: "WSS cerrado por el usuario." });
  }

  async #conectar() {
    if (!this.#activo) return;
    this.#alEstado({ estado: "conectando", mensaje: `Conectando WSS (intento ${this.#intento + 1})…` });
    let ticket;
    try {
      ticket = await this.#api.pedirTicketWs(this.#idVehiculo);
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.status === 404) {
        this.#activo = false;
        this.#alEstado({ estado: "rechazado", mensaje: `No se pudo obtener ticket WSS: ${e.message}` });
        return;
      }
      this.#programar(`Ticket WSS falló: ${e.message}`);
      return;
    }
    if (!this.#activo) return;
    const url = typeof ticket.websocket === "string" && ticket.websocket.startsWith(CONFIG.WS_BASE_URL)
      ? ticket.websocket
      : `${CONFIG.WS_BASE_URL}/ws/vehiculos/${this.#idVehiculo}?ticket=${encodeURIComponent(ticket.ticket)}`;
    let ws;
    try { ws = new WebSocket(url); } catch (e) { this.#programar(`WebSocket no válido: ${e.message}`); return; }
    this.#ws = ws;

    ws.addEventListener("open", () => {
      if (this.#ws !== ws) return;
      this.#intento = 0;
      this.#alEstado({ estado: "conectado", mensaje: "WSS en línea." });
      clearInterval(this.#ping);
      this.#ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ accion: "ping" })); }, 25000);
    });
    ws.addEventListener("message", (m) => {
      if (this.#ws !== ws) return;
      const e = validarEvento(m.data, this.#idVehiculo);
      if (e) this.#alEvento(e);
    });
    ws.addEventListener("close", (c) => {
      if (this.#ws !== ws) return;
      clearInterval(this.#ping);
      this.#ws = null;
      if (!this.#activo) return;
      const definitivo = CIERRES_DEFINITIVOS.get(c.code);
      if (definitivo) {
        this.#activo = false;
        this.#alEstado({ estado: "rechazado", mensaje: `WSS rechazado: ${definitivo}` });
        return;
      }
      this.#programar(`WSS cerrado (código ${c.code}${c.code === 4503 ? ": base de datos no disponible" : ""}).`);
    });
  }

  #programar(motivo) {
    this.#intento += 1;
    if (this.#intento > CONFIG.WS_MAX_REINTENTOS) {
      this.#activo = false;
      this.#alEstado({ estado: "agotado", mensaje: `${motivo} Se agotaron ${CONFIG.WS_MAX_REINTENTOS} reintentos; reconecta manualmente.` });
      return;
    }
    const espera = esperaReintento(this.#intento);
    this.#alEstado({ estado: "reintentando", mensaje: `${motivo} Reintento ${this.#intento}/${CONFIG.WS_MAX_REINTENTOS} en ${Math.round(espera / 1000)} s.` });
    clearTimeout(this.#reloj);
    this.#reloj = setTimeout(() => this.#conectar(), espera);
  }
}
