// Cliente REST del backend existente (FastAPI en AWS). Centraliza contratos, timeout, errores,
// sesión (Authorization: Bearer ses_…) y validación del catálogo y de las respuestas.
// No accede a MySQL ni envía imágenes: solo comandos por su código.
import { CONFIG, ENDPOINTS } from "./config.js";

export class ErrorApi extends Error {
  constructor(mensaje, { status = 0, codigo = "red", datos = null } = {}) {
    super(mensaje);
    this.status = status;
    this.codigo = codigo;
    this.datos = datos;
  }
}

const MENSAJES = {
  401: "Sesión no válida o vencida: inicia sesión de nuevo.",
  403: "Tu cuenta no tiene permiso sobre esta unidad.",
  404: "La unidad no existe o no es tuya.",
  409: "Conflicto con el estado actual (por ejemplo, una DEMO en ejecución).",
  422: "El servidor rechazó los datos enviados.",
  429: "Demasiados intentos; espera unos minutos.",
  503: "El servidor no puede consultar la base de datos.",
};

/** Sesión en sessionStorage: se borra al cerrar la pestaña. Nunca se guarda la contraseña. */
export class Sesion {
  #llave = "sen.sesion";

  obtener() {
    try {
      const s = JSON.parse(sessionStorage.getItem(this.#llave) ?? "null");
      if (!s?.token || !s.expira_en) return null;
      const expira = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s.expira_en) ? s.expira_en : `${s.expira_en}Z`);
      if (!(expira > new Date())) { this.borrar(); return null; }
      return s;
    } catch { return null; }
  }

  guardar({ token, expira_en, usuario }) {
    try { sessionStorage.setItem(this.#llave, JSON.stringify({ token, expira_en, usuario })); } catch { /* sin almacenamiento */ }
  }

  borrar() {
    try { sessionStorage.removeItem(this.#llave); } catch { /* nada */ }
  }
}

export class ClienteApi {
  #base;
  #sesion;
  #catalogo = null;           // Map nombre → {codigo, id_comando, activo}

  constructor({ baseUrl = CONFIG.API_BASE_URL, sesion = new Sesion() } = {}) {
    this.#base = baseUrl.replace(/\/$/, "");
    this.#sesion = sesion;
  }

  get sesion() { return this.#sesion; }
  get catalogo() { return this.#catalogo; }

  async #solicitar(metodo, ruta, { cuerpo, autenticado = false } = {}) {
    const headers = { Accept: "application/json" };
    if (cuerpo !== undefined) headers["Content-Type"] = "application/json";
    const token = this.#sesion.obtener()?.token;
    if (autenticado && !token) throw new ErrorApi(MENSAJES[401], { status: 401, codigo: "sin_sesion" });
    if (token) headers.Authorization = `Bearer ${token}`;

    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), CONFIG.HTTP_TIMEOUT_MS);
    let r;
    try {
      r = await fetch(`${this.#base}${ruta}`, {
        method: metodo, headers, body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
        signal: control.signal, mode: "cors", credentials: "omit", cache: "no-store",
      });
    } catch (e) {
      throw new ErrorApi(e.name === "AbortError" ? "La API no respondió a tiempo." : "Sin conexión con la API (red o CORS).",
        { codigo: e.name === "AbortError" ? "tiempo_agotado" : "red" });
    } finally {
      clearTimeout(reloj);
    }
    const texto = await r.text().catch(() => "");
    let datos = null;
    if (texto) {
      try { datos = JSON.parse(texto); } catch { throw new ErrorApi(`Respuesta no JSON (HTTP ${r.status}).`, { status: r.status, codigo: "no_json" }); }
    }
    if (!r.ok) {
      const detalle = typeof datos?.detail === "string" ? datos.detail : null;
      if (r.status === 401) this.#sesion.borrar();
      throw new ErrorApi(detalle ?? MENSAJES[r.status] ?? `Error HTTP ${r.status}.`, { status: r.status, codigo: `http_${r.status}`, datos });
    }
    return { status: r.status, datos };
  }

  // ---------------- contratos ----------------
  /** GET /salud → {api, rds}. «rds» solo se muestra si el backend lo reporta; si no, «Sin verificar». */
  async salud() {
    const { datos } = await this.#solicitar("GET", ENDPOINTS.salud());
    if (!datos || typeof datos !== "object") throw new ErrorApi("Respuesta de /salud no válida.", { codigo: "contrato" });
    return {
      api: datos.api === "ok" ? "ok" : String(datos.api ?? "desconocido"),
      rds: typeof datos.rds === "string" ? datos.rds : null,
    };
  }

  async iniciarSesion(email, password) {
    const { datos } = await this.#solicitar("POST", ENDPOINTS.login(), { cuerpo: { email, password } });
    if (typeof datos?.token !== "string" || !datos.token.startsWith("ses_") || !datos.usuario) {
      throw new ErrorApi("Respuesta de inicio de sesión no válida.", { codigo: "contrato" });
    }
    this.#sesion.guardar(datos);
    return datos.usuario;
  }

  async cerrarSesion() {
    try { await this.#solicitar("POST", ENDPOINTS.logout(), { autenticado: true }); } catch { /* la sesión local se borra igual */ }
    this.#sesion.borrar();
    this.#catalogo = null;
  }

  async yo() {
    const { datos } = await this.#solicitar("GET", ENDPOINTS.yo(), { autenticado: true });
    return datos;
  }

  /** GET /vehiculos/{id}/comandos. Valida que existan los comandos que usa la tabla de gestos. */
  async cargarCatalogo(idVehiculo, requeridos = []) {
    const { datos } = await this.#solicitar("GET", ENDPOINTS.comandos(idVehiculo), { autenticado: true });
    if (!Array.isArray(datos)) throw new ErrorApi("El catálogo de comandos no es una lista.", { codigo: "contrato" });
    const mapa = new Map();
    for (const c of datos) {
      if (typeof c?.nombre === "string" && Number.isInteger(c?.codigo)) {
        mapa.set(c.nombre, { codigo: c.codigo, id_comando: c.id_comando, activo: c.activo !== false && c.activo !== 0 });
      }
    }
    const faltan = requeridos.filter((n) => !mapa.get(n)?.activo);
    this.#catalogo = mapa;
    return { mapa, faltan };
  }

  /** POST /vehiculos/{id}/movimientos con {codigo, origen}. 201 = ACEPTADO por la API (no es movimiento físico). */
  async enviarMovimiento(idVehiculo, nombreComando) {
    const c = this.#catalogo?.get(nombreComando);
    if (!c) throw new ErrorApi(`«${nombreComando}» no está en el catálogo de la unidad.`, { codigo: "catalogo" });
    if (!c.activo) throw new ErrorApi(`«${nombreComando}» está inactivo en el catálogo.`, { codigo: "catalogo" });
    const { status, datos } = await this.#solicitar("POST", ENDPOINTS.movimientos(idVehiculo), {
      autenticado: true, cuerpo: { codigo: c.codigo, origen: CONFIG.ORIGEN },
    });
    return { status, codigo: c.codigo, datos };
  }

  /** POST /vehiculos/{id}/ws-ticket → ticket de un solo uso (30 s) para el WebSocket. */
  async pedirTicketWs(idVehiculo) {
    const { datos } = await this.#solicitar("POST", ENDPOINTS.ticketWs(idVehiculo), { autenticado: true });
    if (typeof datos?.ticket !== "string" || !datos.ticket.startsWith("wst_")) {
      throw new ErrorApi("Respuesta de ticket WebSocket no válida.", { codigo: "contrato" });
    }
    return datos;
  }
}
