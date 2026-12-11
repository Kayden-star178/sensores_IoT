// Adaptador de SENSORES del navegador (deviceorientation / devicemotion).
// - Pide permiso desde un gesto de usuario con requestPermission cuando existe (iOS 13+).
// - Normaliza las lecturas (null si el navegador no las da), marca tiempo monotónico y
//   retira los listeners al desactivar.
// - Las lecturas NUNCA se envían a la red: solo alimentan los motores locales.
// - `inyectarOrientacion` / `inyectarMovimiento` permiten al simulador local usar el mismo camino.

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const vec = (v) => {
  if (!v) return null;
  const x = num(v.x); const y = num(v.y); const z = num(v.z);
  return x === null || y === null || z === null ? null : { x, y, z };
};

export class GestorSensores {
  #activo = false;
  #alOrientacion;
  #alMovimiento;
  #manejadorO = (e) => this.inyectarOrientacion({ alpha: e.alpha, beta: e.beta, gamma: e.gamma, absolute: e.absolute });
  #manejadorM = (e) => this.inyectarMovimiento({
    acceleration: e.acceleration, accelerationIncludingGravity: e.accelerationIncludingGravity,
    rotationRate: e.rotationRate, interval: e.interval,
  });
  ultimaOrientacion = null;      // { alpha, beta, gamma, absolute, t }
  ultimoMovimiento = null;       // { acc, accG, interval, t }
  conteo = { orientacion: 0, movimiento: 0, nulos: 0 };

  /** @param {{alOrientacion: Function, alMovimiento: Function}} o */
  constructor({ alOrientacion, alMovimiento }) {
    this.#alOrientacion = alOrientacion;
    this.#alMovimiento = alMovimiento;
  }

  get activo() { return this.#activo; }

  static soporte() {
    return {
      seguro: Boolean(globalThis.isSecureContext),
      orientacion: typeof globalThis.DeviceOrientationEvent !== "undefined",
      movimiento: typeof globalThis.DeviceMotionEvent !== "undefined",
      permisoExplicito: typeof globalThis.DeviceOrientationEvent?.requestPermission === "function"
        || typeof globalThis.DeviceMotionEvent?.requestPermission === "function",
    };
  }

  /** Debe llamarse DIRECTAMENTE desde un clic/toque (iOS lo exige). */
  async solicitarPermisos() {
    const s = GestorSensores.soporte();
    if (!s.seguro) throw new Error("Los sensores solo funcionan en HTTPS (o localhost).");
    if (!s.orientacion && !s.movimiento) throw new Error("Este navegador no expone sensores de orientación ni de movimiento.");
    const resultados = [];
    for (const Clase of [globalThis.DeviceOrientationEvent, globalThis.DeviceMotionEvent]) {
      if (typeof Clase?.requestPermission === "function") {
        let r;
        try { r = await Clase.requestPermission(); } catch (e) { throw new Error(`No se pudo pedir el permiso: ${e?.message ?? e}`); }
        resultados.push(r);
      }
    }
    if (resultados.includes("denied")) throw new Error("Permiso de sensores denegado. En iOS: Ajustes → Safari → Movimiento y orientación, y recarga.");
    return resultados.length ? "concedido" : "no requerido";
  }

  activar() {
    if (this.#activo) return;
    this.#activo = true;
    this.conteo = { orientacion: 0, movimiento: 0, nulos: 0 };
    this.ultimaOrientacion = null;
    this.ultimoMovimiento = null;
    globalThis.addEventListener?.("deviceorientation", this.#manejadorO);
    globalThis.addEventListener?.("devicemotion", this.#manejadorM);
  }

  desactivar() {
    globalThis.removeEventListener?.("deviceorientation", this.#manejadorO);
    globalThis.removeEventListener?.("devicemotion", this.#manejadorM);
    this.#activo = false;
  }

  /** @param {number} ahora @param {number} maxMs @returns {{orientacion: boolean, movimiento: boolean}} */
  frescura(ahora, maxMs) {
    const fresca = (l) => Boolean(l) && ahora - l.t <= maxMs;
    return { orientacion: fresca(this.ultimaOrientacion), movimiento: fresca(this.ultimoMovimiento) };
  }

  inyectarOrientacion(d, t = performance.now()) {
    if (!this.#activo) return;
    const o = { alpha: num(d.alpha), beta: num(d.beta), gamma: num(d.gamma), absolute: Boolean(d.absolute), t };
    if (o.beta === null || o.gamma === null) {
      // Algunos navegadores de escritorio disparan un evento con todo en null: no hay sensor real.
      this.conteo.nulos += 1;
      return;
    }
    this.conteo.orientacion += 1;
    this.ultimaOrientacion = o;
    this.#alOrientacion(o);
  }

  inyectarMovimiento(d, t = performance.now()) {
    if (!this.#activo) return;
    const m = { acc: vec(d.acceleration), accG: vec(d.accelerationIncludingGravity), interval: num(d.interval), t };
    if (!m.acc && !m.accG) { this.conteo.nulos += 1; return; }
    this.conteo.movimiento += 1;
    this.ultimoMovimiento = m;
    this.#alMovimiento(m);
  }
}

/** Ángulo de la pantalla (0, 90, 180, 270). */
export function anguloPantalla() {
  const a = globalThis.screen?.orientation?.angle ?? globalThis.orientation ?? 0;
  return ((Number(a) % 360) + 360) % 360;
}
