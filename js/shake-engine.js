// Motor de SACUDIDA puro (sin DOM ni red).
//  1) Aceleración lineal: `acceleration` del navegador (sin gravedad) o, si no existe, se estima la
//     gravedad con un filtro paso-bajo sobre `accelerationIncludingGravity` y se resta.
//  2) Eje vertical del mundo en el marco del teléfono, a partir de beta/gamma (convención W3C
//     DeviceOrientation, R = Rz(α)·Rx(β)·Ry(γ)): arriba = (−cosβ·sinγ, sinβ, cosβ·cosγ).
//     Sin orientación válida se usa la dirección de la gravedad estimada.
//  3) Aceleración vertical = producto punto (lineal · arriba).
//  4) Gesto: la PRIMERA fase define la dirección (subida → +, bajada → −) y debe seguirla el frenado
//     (signo opuesto) dentro de la ventana; después hay un bloqueo para no contar dos veces.

export const UMBRALES_SACUDIDA = Object.freeze({
  umbral: 5,           // m/s²
  ventanaMinMs: 100,   // el frenado debe llegar entre 100 ms…
  ventanaMaxMs: 300,   // …y 300 ms después del inicio de la primera fase
  bloqueoMs: 800,      // tras detectar, se ignoran nuevas fases
});

export const COMANDOS_SACUDIDA = Object.freeze({ ARRIBA: "SUBIR_BRAZO", ABAJO: "BAJAR_BRAZO" });

const G = 9.80665;
const finito = (v) => typeof v === "number" && Number.isFinite(v);
const rad = (g) => (g * Math.PI) / 180;

export function vectorValido(v) {
  return Boolean(v) && finito(v.x) && finito(v.y) && finito(v.z);
}

/** Vertical del mundo («arriba») en coordenadas del teléfono a partir de beta y gamma (grados). */
export function vectorArriba(beta, gamma) {
  if (!finito(beta) || !finito(gamma)) return null;
  const b = rad(beta);
  const g = rad(gamma);
  return { x: -Math.cos(b) * Math.sin(g), y: Math.sin(b), z: Math.cos(b) * Math.cos(g) };
}

export function punto(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function unitario(v) {
  const n = Math.hypot(v.x, v.y, v.z);
  return n > 1e-6 ? { x: v.x / n, y: v.y / n, z: v.z / n } : null;
}

/** Estimador de gravedad: paso-bajo de primer orden dependiente del tiempo. */
export class EstimadorGravedad {
  #tau;
  #g = null;
  #t = null;

  constructor(tauMs = 300) { this.#tau = tauMs; }

  get gravedad() { return this.#g ? { ...this.#g } : null; }

  reiniciar() { this.#g = null; this.#t = null; }

  /** @returns {{lineal: object, arriba: object|null}|null} */
  actualizar(conGravedad, t) {
    if (!vectorValido(conGravedad)) return null;
    if (!this.#g || !(t > this.#t) || t - this.#t > 1000) {
      this.#g = { ...conGravedad };
    } else {
      const k = 1 - Math.exp(-(t - this.#t) / this.#tau);
      for (const e of ["x", "y", "z"]) this.#g[e] += k * (conGravedad[e] - this.#g[e]);
    }
    this.#t = t;
    const lineal = { x: conGravedad.x - this.#g.x, y: conGravedad.y - this.#g.y, z: conGravedad.z - this.#g.z };
    return { lineal, arriba: unitario(this.#g) };
  }
}

/**
 * Aceleración vertical (m/s², + hacia arriba) a partir de una muestra de devicemotion.
 * @param {{acc: object|null, accG: object|null}} muestra
 * @param {{beta:number|null, gamma:number|null}|null} orientacion  cruda del dispositivo (sin normalizar pantalla)
 * @param {EstimadorGravedad} estimador
 * @param {number} t
 * @returns {{vertical: number, lineal: object, metodo: string}|null}
 */
export function aceleracionVertical(muestra, orientacion, estimador, t) {
  const est = vectorValido(muestra.accG) ? estimador.actualizar(muestra.accG, t) : null;
  const lineal = vectorValido(muestra.acc) ? muestra.acc : est?.lineal ?? null;
  if (!lineal) return null;
  const arribaOri = vectorArriba(orientacion?.beta, orientacion?.gamma);
  const arriba = arribaOri ?? est?.arriba ?? null;
  if (!arriba) return null;
  const metodo = `${vectorValido(muestra.acc) ? "acceleration" : "gravedad estimada"} · vertical por ${arribaOri ? "orientación" : "gravedad"}`;
  return { vertical: punto(lineal, arriba), lineal, metodo };
}

export class MotorSacudida {
  #u;
  #fase = null;          // { signo, t0, pico }
  #bloqueoHasta = -Infinity;
  #esperaReposo = false;   // tras descartar una fase, exigir |a| < umbral antes de otra

  constructor(umbrales = {}) {
    this.#u = { ...UMBRALES_SACUDIDA, ...umbrales };
  }

  get umbrales() { return { ...this.#u }; }
  ajustar(u) { this.#u = { ...this.#u, ...u }; }
  reiniciar() { this.#fase = null; this.#bloqueoHasta = -Infinity; this.#esperaReposo = false; }

  /**
   * @param {number|null} av aceleración vertical (m/s²)
   * @param {number} t ms monotónicos
   * @returns {{estado: "REPOSO"|"FASE1"|"BLOQUEO", deteccion: null|"ARRIBA"|"ABAJO", comando: string|null, motivo?: string}}
   */
  procesar(av, t) {
    if (t < this.#bloqueoHasta) return { estado: "BLOQUEO", deteccion: null, comando: null };
    if (!finito(av)) {
      this.#fase = null;
      return { estado: "REPOSO", deteccion: null, comando: null };
    }
    const u = this.#u;
    if (this.#fase) {
      const dt = t - this.#fase.t0;
      if (dt > u.ventanaMaxMs) {
        const motivo = `Primera fase sin frenado en ${u.ventanaMaxMs} ms: descartada`;
        this.#fase = null;
        // Una aceleración sostenida no es sacudida: hay que volver a reposo antes de otra fase.
        this.#esperaReposo = Math.abs(av) >= u.umbral;
        return { estado: "REPOSO", deteccion: null, comando: null, motivo };
      }
      if (av * this.#fase.signo >= u.umbral) {
        this.#fase.pico = Math.max(this.#fase.pico, Math.abs(av));
        return { estado: "FASE1", deteccion: null, comando: null };
      }
      if (-av * this.#fase.signo >= u.umbral) {
        if (dt < u.ventanaMinMs) {
          const motivo = `Frenado a los ${Math.round(dt)} ms (< ${u.ventanaMinMs}): vibración, descartada`;
          this.#fase = null;
          this.#bloqueoHasta = t + u.ventanaMinMs;   // no tomar el frenado como nueva primera fase
          return { estado: "REPOSO", deteccion: null, comando: null, motivo };
        }
        const deteccion = this.#fase.signo > 0 ? "ARRIBA" : "ABAJO";
        this.#fase = null;
        this.#bloqueoHasta = t + u.bloqueoMs;
        return { estado: "BLOQUEO", deteccion, comando: COMANDOS_SACUDIDA[deteccion], motivo: `Sacudida ${deteccion.toLowerCase()} (frenado a los ${Math.round(dt)} ms)` };
      }
      return { estado: "FASE1", deteccion: null, comando: null };
    }
    if (this.#esperaReposo) {
      if (Math.abs(av) < u.umbral) this.#esperaReposo = false;
      return { estado: "REPOSO", deteccion: null, comando: null };
    }
    if (Math.abs(av) >= u.umbral) {
      this.#fase = { signo: Math.sign(av), t0: t, pico: Math.abs(av) };
      return { estado: "FASE1", deteccion: null, comando: null };
    }
    return { estado: "REPOSO", deteccion: null, comando: null };
  }
}

export { G };
