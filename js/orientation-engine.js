// Motor de ORIENTACIÓN puro (sin DOM ni red): normaliza la orientación de pantalla, filtra ruido,
// calcula ángulos relativos al neutral (alpha con diferencia circular) y propone un comando.
//   beta relativo  → ADELANTE / ATRAS            (orugas)
//   gamma relativo → GIRAR_IZQUIERDA / DERECHA   (orugas)
//   alpha relativo → GIRAR_CABINA_IZQUIERDA / DERECHA
// Los signos dependen del navegador y del teléfono: se verifican en un teléfono real y se pueden
// invertir con `signos` sin tocar el código.

export const UMBRALES_ORIENTACION = Object.freeze({
  zonaOrugas: 10,       // grados: zona muerta de beta y gamma (activa al superarla)
  zonaCabina: 15,       // grados: zona muerta de alpha
  histeresis: 3,        // grados: un eje activo se libera al bajar de (zona − histeresis)
});

export const COMANDOS_ORIENTACION = Object.freeze({
  beta: { negativo: "ADELANTE", positivo: "ATRAS" },
  gamma: { negativo: "GIRAR_IZQUIERDA", positivo: "GIRAR_DERECHA" },
  alpha: { negativo: "GIRAR_CABINA_DERECHA", positivo: "GIRAR_CABINA_IZQUIERDA" },
});

/** Normaliza un ángulo a [0, 360). */
export function normalizar360(a) {
  return ((a % 360) + 360) % 360;
}

/** Diferencia circular a − b en (−180, 180]: 1° − 359° = +2°. */
export function diferenciaCircular(a, b) {
  let d = normalizar360(a - b);
  if (d > 180) d -= 360;
  return d;
}

const finito = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Lleva beta/gamma al marco de la PANTALLA según su rotación (screen.orientation.angle).
 * Válido para inclinaciones moderadas alrededor del neutral; al girar la pantalla se recalibra.
 * @param {{alpha:number|null, beta:number|null, gamma:number|null}} o
 * @param {number} angulo 0, 90, 180, 270 (o −90)
 */
export function normalizarPantalla(o, angulo = 0) {
  const { alpha, beta, gamma } = o;
  if (!finito(beta) || !finito(gamma)) return { alpha: finito(alpha) ? alpha : null, beta: null, gamma: null };
  const a = normalizar360(Math.round(angulo / 90) * 90);
  const al = finito(alpha) ? normalizar360(alpha + a) : null;
  if (a === 90) return { alpha: al, beta: -gamma, gamma: beta };
  if (a === 180) return { alpha: al, beta: -beta, gamma: -gamma };
  if (a === 270) return { alpha: al, beta: gamma, gamma: -beta };
  return { alpha: al, beta, gamma };
}

/** Filtro de ruido: media exponencial dependiente del tiempo (alpha con diferencia circular). */
export class FiltroOrientacion {
  #tau;
  #ultimo = null;   // {alpha, beta, gamma, t}

  constructor(tauMs = 80) { this.#tau = tauMs; }

  reiniciar() { this.#ultimo = null; }

  /** @param {{alpha:number|null,beta:number|null,gamma:number|null}} o @param {number} t ms monotónicos */
  filtrar(o, t) {
    const p = this.#ultimo;
    if (!p || !(t > p.t) || t - p.t > 1000) {
      this.#ultimo = { ...o, t };
      return { alpha: o.alpha, beta: o.beta, gamma: o.gamma };
    }
    const k = 1 - Math.exp(-(t - p.t) / this.#tau);
    const lineal = (n, v) => (finito(v) ? (finito(n) ? n + k * (v - n) : v) : null);
    const alpha = finito(o.alpha)
      ? (finito(p.alpha) ? normalizar360(p.alpha + k * diferenciaCircular(o.alpha, p.alpha)) : o.alpha)
      : null;
    this.#ultimo = { alpha, beta: lineal(p.beta, o.beta), gamma: lineal(p.gamma, o.gamma), t };
    return { alpha, beta: this.#ultimo.beta, gamma: this.#ultimo.gamma };
  }
}

export class MotorOrientacion {
  #u;
  #signos;
  #neutral = null;
  #activos = { alpha: false, beta: false, gamma: false };

  constructor({ umbrales = {}, signos = {} } = {}) {
    this.#u = { ...UMBRALES_ORIENTACION, ...umbrales };
    this.#signos = { alpha: 1, beta: 1, gamma: 1, ...signos };
  }

  get calibrado() { return this.#neutral !== null; }
  get neutral() { return this.#neutral ? { ...this.#neutral } : null; }
  get umbrales() { return { ...this.#u }; }
  get signos() { return { ...this.#signos }; }

  ajustar(umbrales) { this.#u = { ...this.#u, ...umbrales }; }
  invertir(eje, invertido) { this.#signos[eje] = invertido ? -1 : 1; this.reiniciar(); }
  reiniciar() { this.#activos = { alpha: false, beta: false, gamma: false }; }
  olvidarNeutral() { this.#neutral = null; this.reiniciar(); }

  /** Captura la posición actual como neutral. */
  calibrar(o) {
    if (!finito(o?.beta) || !finito(o?.gamma)) return { ok: false, mensaje: "No hay lecturas de inclinación para calibrar." };
    this.#neutral = { alpha: finito(o.alpha) ? o.alpha : null, beta: o.beta, gamma: o.gamma };
    this.reiniciar();
    const cab = this.#neutral.alpha === null ? " Sin alpha: la cabina por orientación no está disponible." : "";
    return { ok: true, mensaje: `Neutral capturado: β ${o.beta.toFixed(1)}°, γ ${o.gamma.toFixed(1)}°${this.#neutral.alpha !== null ? `, α ${o.alpha.toFixed(1)}°` : ""}.${cab}` };
  }

  /** Ángulos relativos al neutral (con signo configurable). */
  relativos(o) {
    if (!this.#neutral || !finito(o?.beta) || !finito(o?.gamma)) return null;
    const alpha = finito(o.alpha) && this.#neutral.alpha !== null
      ? this.#signos.alpha * diferenciaCircular(o.alpha, this.#neutral.alpha) : null;
    return {
      alpha,
      beta: this.#signos.beta * (o.beta - this.#neutral.beta),
      gamma: this.#signos.gamma * diferenciaCircular(o.gamma, this.#neutral.gamma),
    };
  }

  /**
   * @returns {{tipo: "SIN_DATOS"|"SIN_CALIBRAR"|"NEUTRO"|"MOVIMIENTO"|"CONFLICTO", comando: string|null,
   *            motivo: string, rel: object|null, ejes: string[]}}
   */
  interpretar(o) {
    if (!finito(o?.beta) || !finito(o?.gamma)) {
      this.reiniciar();
      return { tipo: "SIN_DATOS", comando: null, motivo: "Sin lecturas de orientación", rel: null, ejes: [] };
    }
    if (!this.#neutral) return { tipo: "SIN_CALIBRAR", comando: null, motivo: "Captura el neutral", rel: null, ejes: [] };
    const rel = this.relativos(o);
    const zonas = { beta: this.#u.zonaOrugas, gamma: this.#u.zonaOrugas, alpha: this.#u.zonaCabina };
    const ejes = [];
    for (const eje of ["beta", "gamma", "alpha"]) {
      const v = rel[eje];
      if (v === null) { this.#activos[eje] = false; continue; }
      const umbral = this.#activos[eje] ? zonas[eje] - this.#u.histeresis : zonas[eje];
      this.#activos[eje] = Math.abs(v) > umbral;
      if (this.#activos[eje]) ejes.push(eje);
    }
    if (ejes.length === 0) return { tipo: "NEUTRO", comando: null, motivo: "Teléfono en neutral", rel, ejes };
    if (ejes.length > 1) {
      return { tipo: "CONFLICTO", comando: "DETENER", motivo: `Conflicto: varios ejes activos (${ejes.join(", ")})`, rel, ejes };
    }
    const [eje] = ejes;
    const comando = rel[eje] < 0 ? COMANDOS_ORIENTACION[eje].negativo : COMANDOS_ORIENTACION[eje].positivo;
    return { tipo: "MOVIMIENTO", comando, motivo: `${eje} relativo ${rel[eje].toFixed(1)}°`, rel, ejes };
  }
}
