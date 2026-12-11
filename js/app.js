// Orquestador: sensores → motores (orientación y sacudida) → control seguro → API/WSS → interfaz.
// Los módulos se conectan por inyección (DIP): los motores no conocen DOM ni red, y el canal recibe
// la función de envío (local o REST real).
import { CONFIG } from "./config.js";
import { GestorSensores, anguloPantalla } from "./sensor-manager.js";
import { MotorOrientacion, FiltroOrientacion, normalizarPantalla, COMANDOS_ORIENTACION } from "./orientation-engine.js";
import { MotorSacudida, EstimadorGravedad, aceleracionVertical, COMANDOS_SACUDIDA } from "./shake-engine.js";
import { ControladorSensorial, CanalComandos, PARO } from "./command-controller.js";
import { ClienteApi } from "./api-client.js";
import { ClienteWs } from "./ws-client.js";
import { SimuladorSensores } from "./simulador.js";
import * as ui from "./ui.js";

const { $ } = ui;
const S = CONFIG.SENSORES;
const COMANDOS_GESTOS = [
  ...Object.values(COMANDOS_ORIENTACION).flatMap((e) => [e.negativo, e.positivo]),
  ...Object.values(COMANDOS_SACUDIDA), PARO,
];
const COMANDOS_BOTONES = ["LUZ", "ACTIVAR_SONIDO", "DESACTIVAR_SONIDO", "VELOCIDAD"];

const estado = {
  api: null, rds: null, wss: "desconectado", usuario: null, catalogoOk: false,
  real: false, sensores: false, ultimo: null,
  orientacionCruda: null,        // del dispositivo (para la vertical)
  lectura: null,                 // normalizada a pantalla y filtrada
  propuesta: { tipo: "SIN_DATOS", comando: null, motivo: "Sensores apagados", rel: null },
  sacudida: { estado: "REPOSO", deteccion: null, comando: null },
  angulo: 0,
};

const api = new ClienteApi();
const motorO = new MotorOrientacion();
const filtro = new FiltroOrientacion(S.FILTRO_TAU_MS);
const motorS = new MotorSacudida();
const gravedad = new EstimadorGravedad(S.GRAVEDAD_TAU_MS);
const control = new ControladorSensorial();
const sensores = new GestorSensores({ alOrientacion, alMovimiento });
const simulador = CONFIG.SIMULADOR ? new SimuladorSensores(sensores) : null;
let ws = null;
let reloj = null;
const eventosRecientes = [];
const hz = { n: 0, desde: performance.now(), valor: 0 };

// =================================================================== envío
const canal = new CanalComandos({
  enviar: async (pedido) => {
    ui.etapa("solicitud", "espera", `${pedido.comando}${pedido.real ? "" : " (local)"}`);
    if (!pedido.real) return { simulado: true };
    pedido.enviadoEn = performance.now();
    return api.enviarMovimiento(CONFIG.VEHICLE_ID, pedido.comando);
  },
  alResultado: ({ ok, pedido, respuesta, error, ms }) => {
    if (ok && respuesta?.simulado) {
      ui.etapa("solicitud", "hecho", `${pedido.comando} (modo local: no se envió)`);
      ui.etapa("http", "omitido", "no aplica en modo local");
      ui.etapa("evento", "omitido", "no aplica en modo local");
      ui.registrar(`[LOCAL] ${pedido.comando} — ${pedido.motivo}`, "aviso");
      return;
    }
    if (ok) {
      ui.etapa("solicitud", "hecho", `POST codigo ${respuesta.codigo}`);
      ui.etapa("http", "hecho", `HTTP ${respuesta.status} en ${ms} ms`);
      const previo = eventosRecientes.find((e) => e.codigo === respuesta.codigo && e.t >= pedido.enviadoEn);
      if (previo) {
        ui.etapa("evento", "hecho", `movimiento_individual +${Math.round(previo.t - pedido.enviadoEn)} ms`);
        ui.registrar(`HTTP ${respuesta.status}: ${pedido.comando} aceptado; su evento WSS ya había llegado. (Registro en el servidor, no ejecución física.)`, "ok");
        return;
      }
      ui.etapa("evento", "espera", "esperando movimiento_individual…");
      estado.ultimo = { comando: pedido.comando, codigo: respuesta.codigo, enviadoEn: pedido.enviadoEn };
      const marca = estado.ultimo;
      setTimeout(() => {
        if (estado.ultimo === marca) {
          ui.etapa("evento", "error", `sin evento en ${CONFIG.CORRELACION_MS / 1000} s`);
          ui.registrar(`HTTP aceptó ${pedido.comando} pero su evento WSS no llegó en ${CONFIG.CORRELACION_MS / 1000} s.`, "aviso");
          estado.ultimo = null;
        }
      }, CONFIG.CORRELACION_MS);
      ui.registrar(`HTTP ${respuesta.status}: ${pedido.comando} aceptado por la API (${pedido.motivo}).`, "ok");
      return;
    }
    ui.etapa("solicitud", "hecho", pedido.comando);
    ui.etapa("http", "error", `${error.status || "red"}: ${error.message}`);
    ui.etapa("evento", "omitido", "—");
    ui.registrar(`Error al enviar ${pedido.comando}: ${error.message}`, "error");
    if (pedido.comando !== PARO) desarmar(`error HTTP en ${pedido.comando}`);
    if (error.status === 401) cerrarSesionLocal("La sesión venció.");
  },
});

function requisitos() {
  const r = {
    sesion: Boolean(estado.usuario),
    api: estado.api === "ok",
    wss: estado.wss === "conectado",
    catalogo: estado.catalogoOk,
    sensores: estado.sensores && sensores.frescura(performance.now(), S.DATOS_ATRASADOS_MS).orientacion,
    calibrado: motorO.calibrado,
  };
  return { ...r, todos: Object.values(r).every(Boolean) };
}

/** Movimientos: reales solo con «Envío real» y todos los requisitos. DETENER: real si hay sesión, API y catálogo. */
function esReal(comando) {
  if (comando === PARO) return Boolean(estado.usuario) && estado.api === "ok" && estado.catalogoOk;
  return estado.real && requisitos().todos && api.catalogo?.get(comando)?.activo === true;
}

function pedir(pedido, origen = "gesto") {
  if (!pedido) return;
  pedido.real = esReal(pedido.comando);
  ui.reiniciarEtapas();
  ui.etapa("gesto", "hecho", `${pedido.comando} · ${origen === "boton" ? "botón" : pedido.motivo}`);
  canal.solicitar(pedido);
}

// =================================================================== control
function desarmar(motivo) {
  canal.descartar();
  const p = control.desarmar(motivo);
  if (p) {
    pedir(p);
    ui.registrar(`Desarmado: ${motivo}.`, "aviso");
  }
  refrescarControles();
}

function detenerManual(origen) {
  canal.descartar();
  pedir(control.paroManual(origen));
  ui.registrar(`${origen}: DETENER con prioridad.`, "error");
  refrescarControles();
}

function refrescarControles() {
  const req = requisitos();
  for (const li of document.querySelectorAll("#requisitos li")) li.classList.toggle("cumple", Boolean(req[li.dataset.req]));
  if (estado.real && !req.todos) {
    const faltan = Object.entries(req).filter(([k, v]) => k !== "todos" && !v).map(([k]) => k).join(", ");
    estado.real = false;
    if (control.armado) desarmar(`se perdió un requisito del envío real (${faltan})`);
    ui.registrar(`Envío real deshabilitado: falta ${faltan}. Se vuelve a modo local.`, "error");
  }
  const sw = $("sw-real");
  sw.disabled = !req.todos || control.presionado;
  sw.checked = estado.real;
  ui.indicador("ind-modo", estado.real ? "aviso" : "info", estado.real ? "Envío real" : "Local");
  const armadoTxt = { DESARMADO: "Desarmado", ESPERANDO_NEUTRAL: "Esperando neutral", ARMADO: "Armado", PULSO: "Pulso de pala", ESPERA_NEUTRAL: "Vuelve a neutral" }[control.estado];
  ui.indicador("ind-armado", control.armado ? (estado.real ? "error" : "aviso") : control.presionado ? "info" : "neutro", armadoTxt);
  ui.texto("g-control", control.estado);
  const hab = $("btn-habilitar");
  hab.disabled = !(estado.sensores && motorO.calibrado);
  hab.classList.toggle("presionado", control.presionado && !control.armado);
  hab.classList.toggle("armado", control.armado);
  ui.texto("txt-habilitar", control.armado ? "ARMADO — suelta para desarmar" : control.presionado ? "Lleva el teléfono a neutral…" : "Mantén presionado para habilitar");
  $("btn-calibrar").disabled = !estado.sensores;
  for (const b of document.querySelectorAll("[data-comando]")) {
    const c = api.catalogo?.get(b.dataset.comando);
    b.disabled = Boolean(api.catalogo) && !c?.activo;
  }
}

// =================================================================== sensores
function datosOk(ahora) {
  const f = sensores.frescura(ahora, S.DATOS_ATRASADOS_MS);
  return estado.sensores && f.orientacion;
}

function ciclo(ahora) {
  const pedido = control.actualizar({ orientacion: estado.propuesta, sacudida: estado.sacudida, datosOk: datosOk(ahora) }, ahora);
  const antes = ciclo.ultimoEstado;
  ciclo.ultimoEstado = control.estado;
  if (pedido) {
    pedir(pedido);
    if (!control.armado && antes !== "DESARMADO") ui.registrar(`Desarmado: ${pedido.motivo}`, "aviso");
  }
  if (antes !== control.estado) {
    if (control.estado === "ARMADO" && antes === "ESPERANDO_NEUTRAL") {
      ui.registrar(estado.real ? "ARMADO con envío REAL." : "Armado en modo local: no se envía nada.", estado.real ? "error" : "aviso");
    }
    refrescarControles();
  }
}
ciclo.ultimoEstado = "DESARMADO";

function alOrientacion(o) {
  estado.orientacionCruda = o;
  const ang = anguloPantalla();
  if (ang !== estado.angulo) cambioPantalla(ang);
  estado.lectura = filtro.filtrar(normalizarPantalla(o, estado.angulo), o.t);
  estado.propuesta = motorO.interpretar(estado.lectura);
  hz.n += 1;
  ciclo(o.t);
}

function alMovimiento(m) {
  const ori = sensores.frescura(m.t, S.DATOS_ATRASADOS_MS).orientacion ? estado.orientacionCruda : null;
  const r = aceleracionVertical(m, ori, gravedad, m.t);
  estado.movimiento = r;
  const s = motorS.procesar(r?.vertical ?? null, m.t);
  if (s.motivo) ui.registrar(s.motivo, s.deteccion ? "evento" : "info");
  estado.sacudida = s;
  ciclo(m.t);
  // Una detección se entrega UNA sola vez al controlador.
  if (s.deteccion) estado.sacudida = { ...s, deteccion: null, comando: null };
}

function cambioPantalla(angulo) {
  estado.angulo = angulo;
  filtro.reiniciar();
  if (motorO.calibrado) {
    motorO.olvidarNeutral();
    if (control.presionado) desarmar("cambió la orientación de la pantalla");
    ui.registrar(`La pantalla giró a ${angulo}°: vuelve a capturar el neutral.`, "aviso");
  }
  ui.texto("pantalla", `${angulo}°`);
}

function refrescarLecturas() {
  const ahora = performance.now();
  ui.mostrarOrientacion(estado.lectura, estado.propuesta.rel);
  ui.mostrarMovimiento(estado.movimiento?.lineal, estado.movimiento?.vertical, estado.movimiento?.metodo);
  const p = estado.propuesta;
  ui.texto("g-orientacion", `${p.tipo}${p.comando ? ` → ${p.comando}` : ""} · ${p.motivo}`);
  const s = estado.sacudida;
  ui.texto("g-sacudida", s.estado === "FASE1" ? "Reconociendo… (orientación suspendida)" : s.estado === "BLOQUEO" ? "Bloqueo tras sacudida" : "Reposo");
  const prop = $("g-propuesta");
  prop.dataset.tipo = p.tipo;
  ui.texto("g-propuesta", control.armado ? (control.activo ? `Activo: ${control.activo}` : "Sin movimiento") : `${p.comando ?? "—"} (desarmado: no se pide)`);
  ui.progreso(control.progreso(ahora));
  if (ahora - hz.desde >= 1000) {
    hz.valor = Math.round((hz.n * 1000) / (ahora - hz.desde));
    hz.n = 0;
    hz.desde = ahora;
    ui.texto("frecuencia", `${hz.valor} Hz`);
  }
  // Datos atrasados: el ciclo también corre sin eventos (para cortar y terminar pulsos).
  if (control.presionado) ciclo(ahora);
  if (estado.sensores && !sensores.frescura(ahora, S.DATOS_ATRASADOS_MS).orientacion && sensores.conteo.orientacion + sensores.conteo.nulos > 0) {
    if (sensores.conteo.orientacion > 0) ui.texto("estado-sensores", `Sin lecturas recientes (> ${S.DATOS_ATRASADOS_MS} ms).`);
  }
  if (estado.real || control.presionado) refrescarControles();
}

async function activarSensores() {
  $("btn-sensores").disabled = true;
  try {
    const permiso = simulador ? "simulado" : await sensores.solicitarPermisos();
    sensores.activar();
    simulador?.iniciar();
    estado.sensores = true;
    estado.angulo = anguloPantalla();
    ui.texto("pantalla", `${estado.angulo}°`);
    ui.texto("estado-sensores", `Sensores activos (permiso: ${permiso}). Coloca el teléfono en neutral y pulsa «Capturar neutral».`);
    ui.registrar(`Sensores activados (permiso: ${permiso}). Las lecturas no se envían a la red.`, "ok");
    $("btn-apagar").disabled = false;
    clearInterval(reloj);
    reloj = setInterval(refrescarLecturas, S.REFRESCO_UI_MS);
    setTimeout(() => {
      if (estado.sensores && sensores.conteo.orientacion === 0) {
        ui.texto("estado-sensores", "No llegan lecturas de orientación: este equipo o navegador no tiene sensores, o el permiso no se concedió.");
        ui.registrar("No llegan lecturas de orientación tras 2 s.", "error");
      }
    }, 2000);
  } catch (e) {
    $("btn-sensores").disabled = false;
    ui.texto("estado-sensores", e.message);
    ui.registrar(`Sensores: ${e.message}`, "error");
  }
  refrescarControles();
}

function desactivarSensores(motivo = "sensores desactivados") {
  if (control.presionado) desarmar(motivo);
  simulador?.detener();
  sensores.desactivar();
  clearInterval(reloj);
  reloj = null;
  estado.sensores = false;
  filtro.reiniciar();
  gravedad.reiniciar();
  motorS.reiniciar();
  estado.propuesta = { tipo: "SIN_DATOS", comando: null, motivo: "Sensores apagados", rel: null };
  estado.sacudida = { estado: "REPOSO", deteccion: null, comando: null };
  $("btn-sensores").disabled = false;
  $("btn-apagar").disabled = true;
  ui.texto("estado-sensores", "Sensores apagados (listeners retirados).");
  ui.registrar("Sensores desactivados: listeners retirados.", "info");
  refrescarControles();
}

function calibrar() {
  const r = motorO.calibrar(estado.lectura);
  ui.registrar(r.mensaje, r.ok ? "ok" : "aviso");
  refrescarControles();
}

// =================================================================== API, sesión y WSS
async function revisarSalud() {
  try {
    const s = await api.salud();
    estado.api = s.api === "ok" ? "ok" : "error";
    ui.indicador("ind-api", estado.api === "ok" ? "ok" : "error", estado.api === "ok" ? "En línea" : `Respuesta: ${s.api}`);
    if (s.rds === null) ui.indicador("ind-rds", "neutro", "Sin verificar");
    else ui.indicador("ind-rds", s.rds === "ok" ? "ok" : "error", s.rds === "ok" ? "En línea" : `Error (${s.rds})`);
  } catch (e) {
    estado.api = "error";
    if (e.status === 503) {
      ui.indicador("ind-api", "aviso", "Responde (503)", e.message);
      ui.indicador("ind-rds", "error", "No disponible", e.message);
    } else {
      ui.indicador("ind-api", "error", e.status ? `Error HTTP ${e.status}` : "Sin conexión", e.message);
      ui.indicador("ind-rds", "neutro", "Sin verificar");
    }
  }
  refrescarControles();
}

function alEstadoWs({ estado: est, mensaje }) {
  const antes = estado.wss;
  estado.wss = est;
  const nivel = { conectado: "ok", conectando: "aviso", reintentando: "aviso", desconectado: "neutro", rechazado: "error", agotado: "error" }[est] ?? "neutro";
  const txt = { conectado: "En línea", conectando: "Conectando…", reintentando: "Reintentando", desconectado: "Desconectado", rechazado: "Rechazado", agotado: "Sin conexión" }[est] ?? est;
  ui.indicador("ind-wss", nivel, txt, mensaje);
  if (antes !== est) ui.registrar(mensaje, nivel === "ok" ? "ok" : nivel === "error" ? "error" : "info");
  if (antes === "conectado" && est !== "conectado" && control.presionado && estado.real) desarmar("se perdió el WSS");
  refrescarControles();       // al reconectar no se reenvía nada
}

function alEvento(e) {
  if (e.tipo === "pong") return;
  const ahora = performance.now();
  if (e.tipo === "movimiento_individual") {
    eventosRecientes.push({ codigo: e.codigo, t: ahora });
    while (eventosRecientes.length && ahora - eventosRecientes[0].t > CONFIG.CORRELACION_MS) eventosRecientes.shift();
  }
  const desc = `${e.tipo}${e.comando ? `: ${e.comando}` : ""}${e.codigo !== null ? ` (código ${e.codigo})` : ""}`;
  const u = estado.ultimo;
  if (e.tipo === "movimiento_individual" && u && e.codigo === u.codigo) {
    ui.etapa("evento", "hecho", `${e.tipo} +${Math.round(ahora - u.enviadoEn)} ms`);
    estado.ultimo = null;
    ui.registrar(`Evento WSS recibido: ${desc}. (Registro en el servidor, no ejecución física.)`, "evento");
    return;
  }
  ui.registrar(`Evento WSS: ${desc}`, e.tipo === "error" ? "error" : "evento");
  if (e.tipo === "acceso_finalizado") cerrarSesionLocal("El servidor finalizó el acceso.");
}

async function prepararSesion(usuario) {
  estado.usuario = usuario;
  $("form-login").hidden = true;
  $("sesion-activa").hidden = false;
  ui.texto("sesion-nombre", usuario.nombre ?? usuario.email ?? "—");
  ui.texto("sesion-rol", usuario.rol ?? "—");
  ui.indicador("ind-sesion", "ok", usuario.nombre ?? "Activa");
  try {
    const { faltan } = await api.cargarCatalogo(CONFIG.VEHICLE_ID, COMANDOS_GESTOS);
    estado.catalogoOk = faltan.length === 0;
    const sinBoton = COMANDOS_BOTONES.filter((c) => !api.catalogo.get(c)?.activo);
    ui.registrar(faltan.length ? `El catálogo no tiene activos: ${faltan.join(", ")}.` : "Catálogo de la unidad validado.", faltan.length ? "error" : "ok");
    if (sinBoton.length) ui.registrar(`Botones sin comando en el catálogo: ${sinBoton.join(", ")}.`, "aviso");
  } catch (e) {
    estado.catalogoOk = false;
    ui.registrar(`No se pudo cargar el catálogo: ${e.message}`, "error");
  }
  conectarWs();
  refrescarControles();
}

function conectarWs() {
  ws?.detener();
  ws = new ClienteWs({ api, idVehiculo: CONFIG.VEHICLE_ID, alEvento, alEstado: alEstadoWs });
  ws.iniciar();
}

function cerrarSesionLocal(motivo) {
  if (control.presionado) desarmar(motivo);
  estado.real = false;
  ws?.detener();
  ws = null;
  api.sesion.borrar();
  estado.usuario = null;
  estado.catalogoOk = false;
  estado.wss = "desconectado";
  $("form-login").hidden = false;
  $("sesion-activa").hidden = true;
  ui.indicador("ind-sesion", "neutro", "Sin sesión");
  ui.indicador("ind-wss", "neutro", "Desconectado");
  if (motivo) ui.registrar(motivo, "aviso");
  refrescarControles();
}

// =================================================================== interfaz
function enlazar() {
  ui.texto("unidad", String(CONFIG.VEHICLE_ID));
  $("btn-sensores").addEventListener("click", activarSensores);   // gesto de usuario (iOS)
  $("btn-apagar").addEventListener("click", () => desactivarSensores());
  $("btn-calibrar").addEventListener("click", calibrar);
  $("btn-detener").addEventListener("click", () => detenerManual("Botón DETENER"));

  // Habilitación mantenida (puntero/táctil y teclado Enter).
  const hab = $("btn-habilitar");
  const presionar = (ev) => {
    if (hab.disabled) return;
    ev.preventDefault();
    if (ev.pointerId !== undefined) hab.setPointerCapture?.(ev.pointerId);
    if (!control.presionado) {
      control.presionar();
      ui.registrar("Habilitación presionada: lleva el teléfono a neutral para armar.", "info");
      refrescarControles();
    }
  };
  const soltar = () => { if (control.presionado) desarmar("se soltó la habilitación"); };
  hab.addEventListener("pointerdown", presionar);
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) hab.addEventListener(ev, soltar);
  hab.addEventListener("contextmenu", (ev) => ev.preventDefault());
  hab.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.repeat) presionar(ev); });
  hab.addEventListener("keyup", (ev) => { if (ev.key === "Enter") soltar(); });
  hab.addEventListener("blur", soltar);

  for (const b of document.querySelectorAll("[data-comando]")) {
    b.addEventListener("click", () => pedir({ comando: b.dataset.comando, motivo: `Botón ${b.textContent.trim()}` }, "boton"));
  }
  $("sw-real").addEventListener("change", (ev) => {
    if (ev.target.checked && !requisitos().todos) { ev.target.checked = false; return; }
    estado.real = ev.target.checked;
    ui.registrar(estado.real ? "Envío real habilitado (aún desarmado)." : "Modo local: no se envía nada.", estado.real ? "aviso" : "info");
    refrescarControles();
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { ev.preventDefault(); detenerManual("Tecla Esc"); }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && control.presionado) desarmar("la pantalla quedó oculta");
  });
  window.addEventListener("pagehide", () => { if (control.presionado) desarmar("cierre de la página"); });
  window.addEventListener("blur", () => { if (control.presionado) desarmar("la ventana perdió el foco"); });

  $("form-login").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const email = $("email").value.trim();
    const pass = $("password");
    if (!email || !pass.value) { ui.registrar("Escribe correo y contraseña.", "aviso"); return; }
    try {
      const usuario = await api.iniciarSesion(email, pass.value);
      ui.registrar(`Sesión iniciada como ${usuario.nombre ?? usuario.email}.`, "ok");
      await prepararSesion(usuario);
    } catch (e) {
      ui.registrar(`Inicio de sesión fallido: ${e.message}`, "error");
    } finally {
      pass.value = "";
    }
  });
  $("btn-salir").addEventListener("click", async () => {
    if (control.presionado) desarmar("cierre de sesión");
    await canal.esperarLibre();
    await api.cerrarSesion();
    cerrarSesionLocal("Sesión cerrada.");
  });
  $("btn-wss").addEventListener("click", () => { if (estado.usuario) conectarWs(); });

  const ajustar = () => {
    const n = (id) => Number($(id).value);
    motorO.ajustar({ zonaOrugas: n("aj-orugas"), zonaCabina: n("aj-cabina") });
    control.ajustar({ estableMs: n("aj-estable"), pulsoMs: n("aj-pulso") });
    motorS.ajustar({ umbral: n("aj-umbral"), ventanaMinMs: n("aj-vmin"), ventanaMaxMs: n("aj-vmax"), bloqueoMs: n("aj-bloqueo") });
    ui.registrar(`Ajustes: orugas ${n("aj-orugas")}°, cabina ${n("aj-cabina")}°, estable ${control.estableMs} ms, sacudida ${n("aj-umbral")} m/s² en ${n("aj-vmin")}–${n("aj-vmax")} ms, bloqueo ${n("aj-bloqueo")} ms, pulso ${control.pulsoMs} ms.`, "info");
  };
  for (const id of ["aj-orugas", "aj-cabina", "aj-estable", "aj-umbral", "aj-vmin", "aj-vmax", "aj-bloqueo", "aj-pulso"]) $(id).addEventListener("change", ajustar);
  for (const eje of ["beta", "gamma", "alpha"]) {
    $(`inv-${eje}`).addEventListener("change", (ev) => {
      if (control.presionado) desarmar("cambio de signos");
      motorO.invertir(eje, ev.target.checked);
      ui.registrar(`Signo de ${eje} ${ev.target.checked ? "invertido" : "normal"}.`, "aviso");
    });
  }

  if (simulador) {
    $("aviso-simulador").hidden = false;
    $("panel-simulador").hidden = false;
    const leer = () => {
      simulador.configurar({ alpha: $("sim-alpha").value, beta: $("sim-beta").value, gamma: $("sim-gamma").value });
      for (const e of ["alpha", "beta", "gamma"]) ui.texto(`sim-${e}-v`, $(`sim-${e}`).value);
    };
    for (const id of ["sim-alpha", "sim-beta", "sim-gamma"]) $(id).addEventListener("input", leer);
    $("sim-arriba").addEventListener("click", () => simulador.sacudir("ARRIBA"));
    $("sim-abajo").addEventListener("click", () => simulador.sacudir("ABAJO"));
    $("sim-cortar").addEventListener("change", (ev) => simulador.cortar(ev.target.checked));
    leer();
  }
}

async function iniciar() {
  enlazar();
  ui.reiniciarEtapas();
  const s = GestorSensores.soporte();
  if (!s.seguro) ui.registrar("Esta página no está en HTTPS: los sensores no funcionarán.", "error");
  else if (!s.orientacion) ui.registrar("Este navegador no expone DeviceOrientationEvent.", "error");
  ui.registrar(`App sensorial lista. API ${CONFIG.API_BASE_URL}, unidad ${CONFIG.VEHICLE_ID}. Inicia desarmada y en modo local.`, "info");
  refrescarControles();
  await revisarSalud();
  setInterval(revisarSalud, CONFIG.SALUD_INTERVALO_MS);
  if (api.sesion.obtener()) {
    try {
      const yo = await api.yo();
      if (!yo?.usuario) throw new Error("no es una sesión de usuario");
      await prepararSesion(yo.usuario);
    } catch {
      cerrarSesionLocal("La sesión guardada ya no es válida.");
    }
  }
}

iniciar();
