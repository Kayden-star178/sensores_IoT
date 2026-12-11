// Simulador de ESCRITORIO (solo localhost con ?simulador=1). Genera lecturas sintéticas y las
// inyecta por el MISMO camino que los sensores reales (GestorSensores.inyectar*).
// No existe en GitHub Pages: config.js lo desactiva fuera de localhost.
import { vectorArriba } from "./shake-engine.js";

const G = 9.80665;

export class SimuladorSensores {
  #gestor;
  #ori = { alpha: 0, beta: 30, gamma: 0 };
  #reloj = null;
  #cortado = false;
  #sacudida = null;      // { signo, inicio }

  /** @param {import("./sensor-manager.js").GestorSensores} gestor */
  constructor(gestor) {
    this.#gestor = gestor;
  }

  configurar({ alpha, beta, gamma } = {}) {
    if (alpha !== undefined) this.#ori.alpha = Number(alpha);
    if (beta !== undefined) this.#ori.beta = Number(beta);
    if (gamma !== undefined) this.#ori.gamma = Number(gamma);
  }

  /** Corta las lecturas (prueba de «datos perdidos»). */
  cortar(cortado) { this.#cortado = Boolean(cortado); }

  /** Sacudida vertical: 130 ms de aceleración y 130 ms de frenado (±9 m/s²). */
  sacudir(direccion) {
    this.#sacudida = { signo: direccion === "ABAJO" ? -1 : 1, inicio: performance.now() };
  }

  iniciar() {
    if (this.#reloj) return;
    this.#reloj = setInterval(() => this.#muestra(), 1000 / 60);
  }

  detener() {
    clearInterval(this.#reloj);
    this.#reloj = null;
  }

  #muestra() {
    if (this.#cortado) return;
    const t = performance.now();
    const { alpha, beta, gamma } = this.#ori;
    this.#gestor.inyectarOrientacion({ alpha: ((alpha % 360) + 360) % 360, beta, gamma, absolute: false }, t);
    let v = 0;
    if (this.#sacudida) {
      const dt = t - this.#sacudida.inicio;
      if (dt < 130) v = 9 * this.#sacudida.signo;
      else if (dt < 260) v = -9 * this.#sacudida.signo;
      else this.#sacudida = null;
    }
    const u = vectorArriba(beta, gamma);
    const acc = { x: v * u.x, y: v * u.y, z: v * u.z };
    const accG = { x: acc.x + G * u.x, y: acc.y + G * u.y, z: acc.z + G * u.z };
    this.#gestor.inyectarMovimiento({ acceleration: acc, accelerationIncludingGravity: accG, interval: 16 }, t);
  }
}
