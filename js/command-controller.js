// Control seguro sensorial: máquina de estados PURA (sin DOM ni red; el tiempo se inyecta).
//
// Reglas:
//  - Inicia DESARMADO. Para armar: mantener presionada la habilitación Y teléfono en neutral
//    estable (250 ms) con datos frescos.
//  - Soltar la habilitación, ocultar la página, perder datos o comunicación → desarma y pide DETENER.
//  - Un solo movimiento activo; se pide solo cuando CAMBIA, tras 250 ms estable.
//  - Neutral estable con movimiento activo → DETENER. Conflicto de ejes → DETENER inmediato.
//  - Al iniciar una sacudida (primera fase) se SUSPENDE la orientación (y se detiene el movimiento
//    activo). Sacudida reconocida → pulso: SUBIR/BAJAR_BRAZO y DETENER a los 500 ms.
//  - Tras la sacudida hay que volver a neutral antes de que la orientación vuelva a mandar.

export const PARO = "DETENER";

export class ControladorSensorial {
  #estableMs;
  #pulsoMs;
  #presionado = false;
  #armado = false;
  #activo = null;          // último comando pedido vigente
  #candidato = null;       // { clave, desde }
  #pulsoHasta = null;      // fin del pulso de pala
  #requiereNeutral = false;

  constructor({ estableMs = 250, pulsoMs = 500 } = {}) {
    this.#estableMs = estableMs;
    this.#pulsoMs = pulsoMs;
  }

  get presionado() { return this.#presionado; }
  get armado() { return this.#armado; }
  get activo() { return this.#activo; }
  get requiereNeutral() { return this.#requiereNeutral; }
  get enPulso() { return this.#pulsoHasta !== null; }
  get estableMs() { return this.#estableMs; }
  get pulsoMs() { return this.#pulsoMs; }

  ajustar({ estableMs, pulsoMs } = {}) {
    if (Number.isFinite(estableMs) && estableMs >= 50) this.#estableMs = estableMs;
    if (Number.isFinite(pulsoMs) && pulsoMs >= 100) this.#pulsoMs = pulsoMs;
  }

  /** Estado textual para la interfaz. */
  get estado() {
    if (this.#armado) return this.#pulsoHasta !== null ? "PULSO" : this.#requiereNeutral ? "ESPERA_NEUTRAL" : "ARMADO";
    return this.#presionado ? "ESPERANDO_NEUTRAL" : "DESARMADO";
  }

  /** Se presionó la habilitación mantenida: espera neutral estable para armar. */
  presionar() {
    this.#presionado = true;
    this.#candidato = null;
  }

  /**
   * Soltar la habilitación (o cualquier causa de desarme).
   * @returns {{comando: string, motivo: string}|null} DETENER si estaba armado.
   */
  desarmar(motivo) {
    const estaba = this.#armado;
    this.#presionado = false;
    this.#armado = false;
    this.#candidato = null;
    this.#pulsoHasta = null;
    this.#requiereNeutral = false;
    const habia = this.#activo;
    this.#activo = null;
    return estaba ? { comando: PARO, motivo: `Desarmado: ${motivo}${habia && habia !== PARO ? ` (había ${habia})` : ""}` } : null;
  }

  /** Botón DETENER: siempre se pide, con prioridad. */
  paroManual(motivo = "Botón DETENER") {
    this.#candidato = null;
    this.#pulsoHasta = null;
    if (this.#armado) this.#requiereNeutral = true;
    this.#activo = PARO;
    return { comando: PARO, motivo };
  }

  /**
   * @param {{orientacion: {tipo: string, comando: string|null, motivo: string},
   *          sacudida: {estado: string, deteccion: string|null, comando: string|null, motivo?: string},
   *          datosOk: boolean}} entrada
   * @param {number} ahora ms monotónicos
   * @returns {{comando: string, motivo: string}|null}
   */
  actualizar({ orientacion, sacudida, datosOk }, ahora) {
    if (!this.#presionado) return null;

    // Esperando para armar: neutral estable con datos frescos.
    if (!this.#armado) {
      if (!datosOk || orientacion?.tipo !== "NEUTRO") { this.#candidato = null; return null; }
      if (this.#candidato?.clave !== "ARMAR") { this.#candidato = { clave: "ARMAR", desde: ahora }; return null; }
      if (ahora - this.#candidato.desde >= this.#estableMs) {
        this.#armado = true;
        this.#candidato = null;
        this.#activo = null;
        this.#requiereNeutral = false;
      }
      return null;
    }

    // Datos de sensores perdidos o atrasados → desarmar con DETENER.
    if (!datosOk) return this.desarmar("datos de sensores perdidos o atrasados");

    // Pulso de pala en curso: termina con DETENER a los `pulsoMs`.
    if (this.#pulsoHasta !== null) {
      if (ahora >= this.#pulsoHasta) {
        this.#pulsoHasta = null;
        this.#activo = PARO;
        return { comando: PARO, motivo: `Fin del pulso de ${this.#pulsoMs} ms` };
      }
      return null;
    }

    // Sacudida reconocida → pulso.
    if (sacudida?.deteccion && sacudida.comando) {
      this.#pulsoHasta = ahora + this.#pulsoMs;
      this.#requiereNeutral = true;
      this.#candidato = null;
      this.#activo = sacudida.comando;
      return { comando: sacudida.comando, motivo: sacudida.motivo ?? `Sacudida ${sacudida.deteccion}` };
    }

    // Sacudida en reconocimiento: orientación suspendida; se detiene el movimiento activo.
    if (sacudida?.estado === "FASE1") {
      this.#candidato = null;
      if (this.#activo && this.#activo !== PARO) {
        this.#activo = PARO;
        return { comando: PARO, motivo: "Sacudida en reconocimiento: orientación suspendida" };
      }
      return null;
    }
    if (sacudida?.estado === "BLOQUEO") { this.#candidato = null; return null; }

    const { tipo, comando, motivo } = orientacion ?? { tipo: "SIN_DATOS" };

    if (tipo === "CONFLICTO") {
      this.#candidato = null;
      if (this.#activo === PARO) return null;
      this.#activo = PARO;
      return { comando: PARO, motivo };
    }
    if (tipo === "SIN_DATOS" || tipo === "SIN_CALIBRAR") return this.desarmar(motivo);

    const clave = tipo === "NEUTRO" ? "NEUTRO" : `MOV:${comando}`;
    if (this.#candidato?.clave !== clave) { this.#candidato = { clave, desde: ahora }; return null; }
    if (ahora - this.#candidato.desde < this.#estableMs) return null;

    if (tipo === "NEUTRO") {
      this.#requiereNeutral = false;
      if (this.#activo && this.#activo !== PARO) {
        this.#activo = PARO;
        return { comando: PARO, motivo: "Teléfono en neutral" };
      }
      return null;
    }
    // MOVIMIENTO
    if (this.#requiereNeutral || this.#activo === comando) return null;
    this.#activo = comando;
    return { comando, motivo };
  }

  progreso(ahora) {
    if (!this.#candidato) return 0;
    return Math.min(1, (ahora - this.#candidato.desde) / this.#estableMs);
  }
}

/**
 * Canal de envío: una sola solicitud en vuelo; mientras tanto solo se guarda la ÚLTIMA (DETENER
 * nunca se reemplaza). Nada se encola para después de una reconexión. `enviar` se inyecta.
 */
export class CanalComandos {
  #enviar;
  #enVuelo = false;
  #pendiente = null;
  #alResultado;

  constructor({ enviar, alResultado = () => {} }) {
    this.#enviar = enviar;
    this.#alResultado = alResultado;
  }

  get ocupado() { return this.#enVuelo; }

  solicitar(pedido) {
    if (!pedido) return;
    if (this.#enVuelo) {
      if (this.#pendiente?.comando !== PARO || pedido.comando === PARO) this.#pendiente = pedido;
      return;
    }
    this.#despachar(pedido);
  }

  descartar() { this.#pendiente = null; }

  async esperarLibre(maxMs = 3000) {
    const limite = Date.now() + maxMs;
    while ((this.#enVuelo || this.#pendiente) && Date.now() < limite) await new Promise((r) => setTimeout(r, 25));
  }

  async #despachar(pedido) {
    this.#enVuelo = true;
    const inicio = Date.now();
    try {
      const respuesta = await this.#enviar(pedido);
      this.#alResultado({ ok: true, pedido, respuesta, ms: Date.now() - inicio });
    } catch (error) {
      this.#alResultado({ ok: false, pedido, error, ms: Date.now() - inicio });
    } finally {
      this.#enVuelo = false;
      const siguiente = this.#pendiente;
      this.#pendiente = null;
      if (siguiente) this.#despachar(siguiente);
    }
  }
}
