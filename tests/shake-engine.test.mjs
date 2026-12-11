// Pruebas del motor de sacudida con muestras sintéticas a 60 Hz.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MotorSacudida, EstimadorGravedad, vectorArriba, aceleracionVertical, punto, G } from "../js/shake-engine.js";

const PASO = 1000 / 60;
/** Serie de aceleración vertical: [[valor, duraciónMs], …] → resultados con detección. */
function serie(motor, tramos, t0 = 0) {
  const salida = [];
  let t = t0;
  for (const [v, dur] of tramos) {
    const fin = t + dur;
    for (; t < fin; t += PASO) salida.push({ t, ...motor.procesar(v, t) });
  }
  return salida;
}
const detecciones = (s) => s.filter((r) => r.deteccion).map((r) => r.deteccion);

test("sacudida hacia arriba: subida y frenado → ARRIBA (SUBIR_BRAZO)", () => {
  const s = serie(new MotorSacudida(), [[0, 100], [8, 120], [-8, 120], [0, 300]]);
  assert.deepEqual(detecciones(s), ["ARRIBA"]);
  assert.equal(s.find((r) => r.deteccion).comando, "SUBIR_BRAZO");
});

test("sacudida hacia abajo: bajada y frenado → ABAJO (BAJAR_BRAZO)", () => {
  const s = serie(new MotorSacudida(), [[0, 100], [-7, 130], [7, 130], [0, 300]]);
  assert.deepEqual(detecciones(s), ["ABAJO"]);
  assert.equal(s.find((r) => r.deteccion).comando, "BAJAR_BRAZO");
});

test("el frenado no se cuenta como segunda sacudida (bloqueo 800 ms)", () => {
  const s = serie(new MotorSacudida(), [[8, 120], [-9, 150], [6, 100], [-6, 150], [0, 400]]);
  assert.deepEqual(detecciones(s), ["ARRIBA"]);
});

test("después del bloqueo se reconoce otra sacudida", () => {
  const m = new MotorSacudida();
  const s = serie(m, [[8, 120], [-8, 120], [0, 900], [-8, 120], [8, 120], [0, 200]]);
  assert.deepEqual(detecciones(s), ["ARRIBA", "ABAJO"]);
});

test("ruido bajo el umbral no detecta nada", () => {
  const m = new MotorSacudida();
  let t = 0; const r = [];
  for (let i = 0; i < 600; i++, t += PASO) r.push(m.procesar(4.9 * Math.sin(i * 1.7), t));
  assert.equal(r.filter((x) => x.deteccion).length, 0);
  assert.ok(r.every((x) => x.estado === "REPOSO"));
});

test("frenado demasiado pronto (< 100 ms) se descarta como vibración", () => {
  const s = serie(new MotorSacudida(), [[8, 34], [-8, 34], [0, 400]]);
  assert.deepEqual(detecciones(s), []);
  assert.ok(s.some((r) => r.motivo?.includes("vibración")));
});

test("primera fase sin frenado en 300 ms se descarta", () => {
  const s = serie(new MotorSacudida(), [[8, 400], [0, 200], [-8, 60], [0, 400]]);
  assert.deepEqual(detecciones(s), []);
  assert.ok(s.some((r) => r.motivo?.includes("sin frenado")));
});

test("durante el reconocimiento el estado es FASE1", () => {
  const s = serie(new MotorSacudida(), [[8, 60]]);
  assert.ok(s.every((r) => r.estado === "FASE1"));
});

test("umbral y ventana ajustables", () => {
  const m = new MotorSacudida({ umbral: 10 });
  assert.deepEqual(detecciones(serie(m, [[8, 120], [-8, 120], [0, 300]])), []);
  m.ajustar({ umbral: 5 });
  assert.deepEqual(detecciones(serie(m, [[8, 120], [-8, 120], [0, 300]], 5000)), ["ARRIBA"]);
});

test("ausencia de datos (null/NaN) reinicia la fase sin detectar", () => {
  const m = new MotorSacudida();
  m.procesar(8, 0); m.procesar(8, 50);
  assert.equal(m.procesar(null, 70).estado, "REPOSO");
  assert.equal(m.procesar(-8, 150).deteccion, null);
});

test("vector arriba (W3C): plano, vertical, inclinado", () => {
  const cerca = (a, b) => ["x", "y", "z"].forEach((e) => assert.ok(Math.abs(a[e] - b[e]) < 1e-9, `${e}: ${a[e]} ≠ ${b[e]}`));
  cerca(vectorArriba(0, 0), { x: 0, y: 0, z: 1 });          // pantalla hacia arriba
  cerca(vectorArriba(90, 0), { x: 0, y: 1, z: 0 });         // vertical, retrato
  cerca(vectorArriba(0, 90), { x: -1, y: 0, z: 0 });        // apoyado sobre el lado derecho
  assert.equal(vectorArriba(null, 0), null);
});

test("vector arriba coincide con la gravedad que mide el acelerómetro", () => {
  // Con el teléfono quieto, accelerationIncludingGravity ≈ g · arriba (convención W3C).
  for (const [b, g] of [[30, 0], [60, -20], [10, 45]]) {
    const u = vectorArriba(b, g);
    assert.ok(Math.abs(Math.hypot(u.x, u.y, u.z) - 1) < 1e-9);
  }
});

test("aceleración vertical con teléfono inclinado (con `acceleration`)", () => {
  const est = new EstimadorGravedad();
  const u = vectorArriba(60, 0);
  const lineal = { x: 6 * u.x, y: 6 * u.y, z: 6 * u.z };          // sube 6 m/s² en vertical
  const r = aceleracionVertical({ acc: lineal, accG: null }, { beta: 60, gamma: 0 }, est, 0);
  assert.ok(Math.abs(r.vertical - 6) < 1e-9);
  assert.match(r.metodo, /acceleration · vertical por orientación/);
  const lateral = aceleracionVertical({ acc: { x: 6, y: 0, z: 0 }, accG: null }, { beta: 60, gamma: 0 }, est, 16);
  assert.ok(Math.abs(lateral.vertical) < 1e-9, "un movimiento horizontal no cuenta como vertical");
});

test("sin `acceleration`: la gravedad estimada se resta y da la vertical", () => {
  const est = new EstimadorGravedad(300);
  const u = vectorArriba(40, 10);
  const gv = { x: G * u.x, y: G * u.y, z: G * u.z };
  let r;
  for (let t = 0; t <= 2000; t += PASO) r = aceleracionVertical({ acc: null, accG: gv }, null, est, t);
  assert.ok(Math.abs(r.vertical) < 0.01, `en reposo ≈ 0 (${r.vertical})`);
  // Pico de subida breve: el paso-bajo apenas lo sigue y la vertical lo refleja.
  const sub = { x: gv.x + 7 * u.x, y: gv.y + 7 * u.y, z: gv.z + 7 * u.z };
  r = aceleracionVertical({ acc: null, accG: sub }, null, est, 2016);
  assert.ok(r.vertical > 5, `vertical ${r.vertical}`);
  assert.match(r.metodo, /gravedad estimada · vertical por gravedad/);
});

test("sacudida completa desde muestras 3D del teléfono inclinado", () => {
  const motor = new MotorSacudida();
  const est = new EstimadorGravedad();
  const ori = { beta: 50, gamma: -15 };
  const u = vectorArriba(ori.beta, ori.gamma);
  const det = [];
  let t = 0;
  for (const [v, dur] of [[0, 100], [-9, 120], [9, 120], [0, 300]]) {
    for (const fin = t + dur; t < fin; t += PASO) {
      const r = aceleracionVertical({ acc: { x: v * u.x + 0.3, y: v * u.y, z: v * u.z }, accG: null }, ori, est, t);
      const s = motor.procesar(r.vertical, t);
      if (s.deteccion) det.push(s.deteccion);
    }
  }
  assert.deepEqual(det, ["ABAJO"]);
  assert.ok(Math.abs(punto(u, u) - 1) < 1e-9);
});

test("aceleración sostenida (> 300 ms) no genera sacudida aunque luego frene", () => {
  const s = serie(new MotorSacudida(), [[8, 700], [-8, 150], [0, 400]]);
  assert.deepEqual(detecciones(s), []);
});
