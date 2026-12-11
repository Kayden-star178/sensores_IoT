// Pruebas del control seguro sensorial con reloj inyectado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ControladorSensorial, CanalComandos, PARO } from "../js/command-controller.js";

const NEUTRO = { tipo: "NEUTRO", comando: null, motivo: "neutral" };
const mov = (comando) => ({ tipo: "MOVIMIENTO", comando, motivo: "prueba" });
const CONF = { tipo: "CONFLICTO", comando: PARO, motivo: "conflicto" };
const SIN = { tipo: "SIN_DATOS", comando: null, motivo: "sin datos" };
const REPOSO = { estado: "REPOSO", deteccion: null, comando: null };
const FASE1 = { estado: "FASE1", deteccion: null, comando: null };
const BLOQ = { estado: "BLOQUEO", deteccion: null, comando: null };
const ARRIBA = { estado: "BLOQUEO", deteccion: "ARRIBA", comando: "SUBIR_BRAZO", motivo: "sacudida arriba" };
const ABAJO = { estado: "BLOQUEO", deteccion: "ABAJO", comando: "BAJAR_BRAZO", motivo: "sacudida abajo" };

function alimentar(c, orientacion, desde, hasta, { sacudida = REPOSO, datosOk = true, paso = 16 } = {}) {
  const pedidos = [];
  for (let t = desde; t <= hasta; t += paso) {
    const p = c.actualizar({ orientacion, sacudida, datosOk }, t);
    if (p) pedidos.push({ t, ...p });
  }
  return pedidos;
}
function armado() {
  const c = new ControladorSensorial();
  c.presionar();
  alimentar(c, NEUTRO, 0, 300);
  assert.equal(c.armado, true);
  return c;
}

test("inicia desarmado; sin habilitación no pide nada", () => {
  const c = new ControladorSensorial();
  assert.equal(c.estado, "DESARMADO");
  assert.deepEqual(alimentar(c, mov("ADELANTE"), 0, 1000), []);
  assert.equal(c.armado, false);
});

test("armar exige habilitación mantenida + neutral estable 250 ms", () => {
  const c = new ControladorSensorial();
  c.presionar();
  assert.equal(c.estado, "ESPERANDO_NEUTRAL");
  alimentar(c, mov("ADELANTE"), 0, 1000);
  assert.equal(c.armado, false, "inclinado no arma");
  alimentar(c, NEUTRO, 1016, 1200);
  assert.equal(c.armado, false, "neutral < 250 ms no arma");
  alimentar(c, NEUTRO, 1216, 1300);
  assert.equal(c.armado, true);
  assert.equal(c.estado, "ARMADO");
});

test("armar exige datos frescos", () => {
  const c = new ControladorSensorial();
  c.presionar();
  alimentar(c, NEUTRO, 0, 1000, { datosOk: false });
  assert.equal(c.armado, false);
});

test("armar no envía ningún comando", () => {
  const c = new ControladorSensorial();
  c.presionar();
  assert.deepEqual(alimentar(c, NEUTRO, 0, 600), []);
});

test("movimiento estable 250 ms → un solo pedido", () => {
  const c = armado();
  const p = alimentar(c, mov("ADELANTE"), 400, 2000);
  assert.deepEqual(p.map((x) => x.comando), ["ADELANTE"]);
  assert.ok(p[0].t - 400 >= 250 && p[0].t - 400 < 270);
});

test("cambio de movimiento: uno activo a la vez", () => {
  const c = armado();
  alimentar(c, mov("ADELANTE"), 400, 800);
  assert.deepEqual(alimentar(c, mov("GIRAR_DERECHA"), 816, 1500).map((x) => x.comando), ["GIRAR_DERECHA"]);
  assert.equal(c.activo, "GIRAR_DERECHA");
});

test("neutral estable con movimiento → DETENER (una vez)", () => {
  const c = armado();
  alimentar(c, mov("ATRAS"), 400, 800);
  assert.deepEqual(alimentar(c, NEUTRO, 816, 2000).map((x) => x.comando), [PARO]);
});

test("conflicto → DETENER inmediato, sin repetir", () => {
  const c = armado();
  alimentar(c, mov("ADELANTE"), 400, 800);
  const p = alimentar(c, CONF, 816, 1500);
  assert.deepEqual(p.map((x) => [x.t, x.comando]), [[816, PARO]]);
});

test("soltar la habilitación → desarma y pide DETENER", () => {
  const c = armado();
  alimentar(c, mov("GIRAR_IZQUIERDA"), 400, 800);
  const p = c.desarmar("se soltó la habilitación");
  assert.equal(p.comando, PARO);
  assert.match(p.motivo, /había GIRAR_IZQUIERDA/);
  assert.equal(c.armado, false);
  assert.deepEqual(alimentar(c, mov("GIRAR_IZQUIERDA"), 816, 2000), []);
});

test("desarmar sin estar armado no pide nada", () => {
  const c = new ControladorSensorial();
  c.presionar();
  assert.equal(c.desarmar("soltó antes de armar"), null);
});

test("datos perdidos o atrasados → desarma con DETENER", () => {
  const c = armado();
  alimentar(c, mov("ADELANTE"), 400, 800);
  const p = alimentar(c, mov("ADELANTE"), 816, 900, { datosOk: false });
  assert.deepEqual(p.map((x) => x.comando), [PARO]);
  assert.equal(c.armado, false);
});

test("orientación sin datos estando armado → desarma con DETENER", () => {
  const c = armado();
  assert.equal(alimentar(c, SIN, 400, 420)[0].comando, PARO);
  assert.equal(c.armado, false);
});

test("sacudida: FASE1 suspende orientación y detiene el movimiento activo", () => {
  const c = armado();
  alimentar(c, mov("ADELANTE"), 400, 800);
  const p = alimentar(c, mov("ADELANTE"), 816, 900, { sacudida: FASE1 });
  assert.deepEqual(p.map((x) => x.comando), [PARO]);
  assert.deepEqual(alimentar(c, mov("ATRAS"), 916, 1400, { sacudida: FASE1 }), [], "orientación suspendida");
});

test("sacudida reconocida → pulso de 500 ms terminado en DETENER", () => {
  const c = armado();
  const p1 = c.actualizar({ orientacion: NEUTRO, sacudida: ARRIBA, datosOk: true }, 1000);
  assert.equal(p1.comando, "SUBIR_BRAZO");
  assert.equal(c.estado, "PULSO");
  assert.deepEqual(alimentar(c, mov("ADELANTE"), 1016, 1484, { sacudida: BLOQ }), [], "durante el pulso no manda la orientación");
  const fin = alimentar(c, NEUTRO, 1500, 1520, { sacudida: BLOQ });
  assert.deepEqual(fin.map((x) => [x.t, x.comando]), [[1500, PARO]]);
});

test("tras la sacudida hay que volver a neutral antes de que mande la orientación", () => {
  const c = armado();
  c.actualizar({ orientacion: NEUTRO, sacudida: ABAJO, datosOk: true }, 1000);
  alimentar(c, mov("ADELANTE"), 1016, 1600, { sacudida: BLOQ });       // pulso + bloqueo
  assert.deepEqual(alimentar(c, mov("ADELANTE"), 1900, 2600), [], "inclinado tras la sacudida: no manda");
  assert.equal(c.estado, "ESPERA_NEUTRAL");
  alimentar(c, NEUTRO, 2616, 3000);
  assert.equal(c.requiereNeutral, false);
  assert.deepEqual(alimentar(c, mov("ADELANTE"), 3016, 3500).map((x) => x.comando), ["ADELANTE"]);
});

test("soltar durante el pulso pide DETENER y cancela el pulso", () => {
  const c = armado();
  c.actualizar({ orientacion: NEUTRO, sacudida: ARRIBA, datosOk: true }, 1000);
  assert.equal(c.desarmar("soltó").comando, PARO);
  assert.equal(c.enPulso, false);
});

test("pulso ajustable", () => {
  const c = new ControladorSensorial({ pulsoMs: 300 });
  c.presionar();
  alimentar(c, NEUTRO, 0, 300);
  c.actualizar({ orientacion: NEUTRO, sacudida: ARRIBA, datosOk: true }, 1000);
  assert.equal(alimentar(c, NEUTRO, 1016, 1400, { sacudida: BLOQ })[0].t >= 1300, true);
});

test("DETENER manual: siempre se pide y exige neutral si estaba armado", () => {
  assert.deepEqual(new ControladorSensorial().paroManual(), { comando: PARO, motivo: "Botón DETENER" });
  const c = armado();
  alimentar(c, mov("ADELANTE"), 400, 800);
  c.paroManual();
  assert.deepEqual(alimentar(c, mov("ADELANTE"), 816, 1500), []);
  alimentar(c, NEUTRO, 1516, 1900);
  assert.deepEqual(alimentar(c, mov("ADELANTE"), 1916, 2300).map((x) => x.comando), ["ADELANTE"]);
});

test("volver a armar no reproduce el último comando", () => {
  const c = armado();
  alimentar(c, mov("ADELANTE"), 400, 800);
  c.desarmar("reconexión");
  c.presionar();
  assert.deepEqual(alimentar(c, NEUTRO, 816, 1500), []);
  assert.equal(c.activo, null);
});

test("progreso entre 0 y 1", () => {
  const c = armado();
  c.actualizar({ orientacion: mov("ATRAS"), sacudida: REPOSO, datosOk: true }, 500);
  assert.equal(c.progreso(625), 0.5);
  assert.equal(c.progreso(2000), 1);
});

const diferido = () => { let ok; const p = new Promise((r) => { ok = r; }); return { p, ok }; };

test("canal: una solicitud en vuelo, la última gana, DETENER no se reemplaza", async () => {
  const enviados = []; const b = [];
  const canal = new CanalComandos({ enviar: (x) => { enviados.push(x.comando); const d = diferido(); b.push(d); return d.p; } });
  canal.solicitar({ comando: "ADELANTE" });
  canal.solicitar({ comando: PARO });
  canal.solicitar({ comando: "ATRAS" });
  assert.deepEqual(enviados, ["ADELANTE"]);
  b[0].ok(); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(enviados, ["ADELANTE", PARO]);
  b[1].ok(); await canal.esperarLibre();
});

test("canal: descartar() evita reproducir pendientes; errores reportados", async () => {
  const res = []; const enviados = [];
  let falla = true;
  const canal = new CanalComandos({
    enviar: async (x) => { enviados.push(x.comando); if (falla) { falla = false; throw new Error("HTTP 503"); } return {}; },
    alResultado: (r) => res.push(r.ok),
  });
  canal.solicitar({ comando: "ADELANTE" });
  canal.solicitar({ comando: "ATRAS" });
  canal.descartar();
  await canal.esperarLibre();
  assert.deepEqual(enviados, ["ADELANTE"]);
  assert.deepEqual(res, [false]);
});
