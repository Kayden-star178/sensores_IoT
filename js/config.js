// Configuración pública de la app sensorial. NO contiene secretos: el token de sesión se obtiene al
// iniciar sesión y vive solo en sessionStorage (ver api-client.js).
// En Node (pruebas unitarias) no existe `location`: se usan valores por omisión.
const ubicacion = globalThis.location ?? { search: "", hostname: "" };
const params = new URLSearchParams(ubicacion.search);
const local = ubicacion.hostname === "localhost" || ubicacion.hostname === "127.0.0.1";
const apiLocal = local && params.get("api") === "local";

const API = apiLocal ? "http://localhost:8000" : "https://carro-iot-ketzenia.duckdns.org";
const idParam = Number.parseInt(params.get("vehiculo") ?? "", 10);

export const CONFIG = Object.freeze({
  API_BASE_URL: API,
  WS_BASE_URL: API.replace(/^http/, "ws"),
  SWAGGER_URL: `${API}/docs`,
  VEHICLE_ID: Number.isInteger(idParam) && idParam > 0 ? idParam : 2,
  ORIGEN: "WEB_SENSORES",                 // origen del historial: patrón ^[A-Z][A-Z0-9_]+$
  HTTP_TIMEOUT_MS: 8000,
  SALUD_INTERVALO_MS: 15000,
  WS_REINTENTO_MIN_MS: 1000,
  WS_REINTENTO_MAX_MS: 30000,
  WS_MAX_REINTENTOS: 8,
  CORRELACION_MS: 3000,
  CONSOLA_MAX: 60,
  // El simulador de escritorio SOLO existe en localhost (nunca en GitHub Pages).
  SIMULADOR: local && params.get("simulador") === "1",
  SENSORES: Object.freeze({
    DATOS_ATRASADOS_MS: 500,              // sin lecturas en este tiempo → datos perdidos → DETENER
    FILTRO_TAU_MS: 80,                    // filtro de ruido (media exponencial por tiempo)
    GRAVEDAD_TAU_MS: 300,                 // estimador de gravedad si no hay `acceleration`
    REFRESCO_UI_MS: 100,
  }),
});

export const ENDPOINTS = Object.freeze({
  salud: () => "/salud",
  login: () => "/auth/login",
  logout: () => "/auth/logout",
  yo: () => "/auth/yo",
  comandos: (idv) => `/vehiculos/${idv}/comandos`,
  movimientos: (idv) => `/vehiculos/${idv}/movimientos`,
  ticketWs: (idv) => `/vehiculos/${idv}/ws-ticket`,
});
