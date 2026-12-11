// Interfaz: solo textContent / atributos (nunca innerHTML con datos remotos), indicadores,
// consola limitada, etapas gesto → solicitud → HTTP aceptado → evento WSS y teléfono 3D.
import { CONFIG } from "./config.js";

export const $ = (id) => document.getElementById(id);

const CLASES = { ok: "ind-ok", error: "ind-error", aviso: "ind-aviso", neutro: "ind-neutro", info: "ind-info" };

/** @param {string} id  @param {"ok"|"error"|"aviso"|"neutro"|"info"} nivel */
export function indicador(id, nivel, texto, detalle = "") {
  const caja = $(id);
  if (!caja) return;
  caja.classList.remove(...Object.values(CLASES));
  caja.classList.add(CLASES[nivel] ?? CLASES.neutro);
  caja.querySelector(".ind-valor").textContent = texto;
  caja.title = detalle || texto;
  caja.dataset.nivel = nivel;
}

export function texto(id, valor) {
  const e = $(id);
  if (e) e.textContent = valor;
}

// ---------------------------------------------------------------- consola
export function registrar(mensaje, nivel = "info") {
  const lista = $("consola");
  if (!lista) return;
  const li = document.createElement("li");
  li.className = `con-${nivel}`;
  const hora = document.createElement("time");
  hora.textContent = new Date().toLocaleTimeString("es-MX", { hour12: false });
  const cuerpo = document.createElement("span");
  cuerpo.textContent = mensaje;
  li.append(hora, cuerpo);
  lista.prepend(li);
  while (lista.children.length > CONFIG.CONSOLA_MAX) lista.lastElementChild.remove();
}

// ---------------------------------------------------------------- etapas
const ETAPAS = ["gesto", "solicitud", "http", "evento"];

/** Marca una etapa del último comando: estado "hecho" | "error" | "espera" | "omitido". */
export function etapa(nombre, estado, detalle) {
  const li = document.querySelector(`[data-etapa="${nombre}"]`);
  if (!li) return;
  li.dataset.estado = estado;
  li.querySelector(".etapa-detalle").textContent = detalle;
}

export function reiniciarEtapas(desde = "gesto") {
  for (const n of ETAPAS.slice(ETAPAS.indexOf(desde))) etapa(n, "pendiente", "—");
}

// ---------------------------------------------------------------- lecturas
const f1 = (v, u = "") => (typeof v === "number" && Number.isFinite(v) ? `${v.toFixed(1)}${u}` : "—");

export function mostrarOrientacion(cruda, relativa) {
  texto("v-alpha", f1(cruda?.alpha, "°"));
  texto("v-beta", f1(cruda?.beta, "°"));
  texto("v-gamma", f1(cruda?.gamma, "°"));
  texto("r-alpha", f1(relativa?.alpha, "°"));
  texto("r-beta", f1(relativa?.beta, "°"));
  texto("r-gamma", f1(relativa?.gamma, "°"));
  // Teléfono 3D: solo CSSOM (permitido por la CSP; no hay estilos en línea en el HTML).
  const t = $("telefono");
  if (t) {
    const r = relativa ?? { alpha: 0, beta: 0, gamma: 0 };
    const lim = (v, m) => Math.max(-m, Math.min(m, v ?? 0));
    t.style.transform = `rotateX(${lim(r.beta, 80)}deg) rotateY(${lim(r.gamma, 80)}deg) rotateZ(${lim(r.alpha, 180)}deg)`;
  }
}

export function mostrarMovimiento(lineal, vertical, metodo) {
  texto("v-ax", f1(lineal?.x));
  texto("v-ay", f1(lineal?.y));
  texto("v-az", f1(lineal?.z));
  texto("v-vertical", f1(vertical, " m/s²"));
  texto("metodo", metodo ?? "—");
  const barra = $("barra-vertical");
  if (barra && Number.isFinite(vertical)) {
    const p = Math.max(-1, Math.min(1, vertical / 15));
    barra.style.transform = `scaleX(${Math.abs(p)})`;
    barra.dataset.signo = p >= 0 ? "pos" : "neg";
  }
}

export function progreso(valor) {
  const barra = $("barra-estable");
  barra.style.width = `${Math.round(valor * 100)}%`;
  barra.parentElement.setAttribute("aria-valuenow", String(Math.round(valor * 100)));
}
