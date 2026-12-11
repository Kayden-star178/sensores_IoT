// Pruebas del motor de orientación con lecturas sintéticas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MotorOrientacion, FiltroOrientacion, diferenciaCircular, normalizar360, normalizarPantalla } from "../js/orientation-engine.js";

const O = (alpha, beta, gamma) => ({ alpha, beta, gamma });
const calibrado = (n = O(0, 30, 0), opciones) => { const m = new MotorOrientacion(opciones); assert.equal(m.calibrar(n).ok, true); return m; };

test("diferencia circular: cruce 359°/0° y extremos", () => {
  assert.equal(diferenciaCircular(1, 359), 2);
  assert.equal(diferenciaCircular(359, 1), -2);
  assert.equal(diferenciaCircular(180, 0), 180);
  assert.equal(diferenciaCircular(0, 180), 180);
  assert.equal(diferenciaCircular(720 + 10, 350), 20);
  assert.equal(normalizar360(-10), 350);
});

test("neutral exacto → NEUTRO", () => {
  const m = calibrado(O(120, 30, 5));
  assert.equal(m.interpretar(O(120, 30, 5)).tipo, "NEUTRO");
});

test("ruido dentro de la zona muerta → NEUTRO", () => {
  const m = calibrado(O(10, 30, 0));
  let semilla = 7;
  const azar = () => { semilla = (semilla * 16807) % 2147483647; return (semilla / 2147483647) * 2 - 1; };
  for (let i = 0; i < 500; i++) {
    const r = m.interpretar(O(10 + 12 * azar(), 30 + 8 * azar(), 8 * azar()));
    assert.equal(r.tipo, "NEUTRO", JSON.stringify(r.rel));
  }
});

test("beta relativo → ADELANTE / ATRAS con zona muerta de 10°", () => {
  assert.equal(calibrado().interpretar(O(0, 18, 0)).comando, "ADELANTE");
  assert.equal(calibrado().interpretar(O(0, 42, 0)).comando, "ATRAS");
  assert.equal(calibrado().interpretar(O(0, 39, 0)).tipo, "NEUTRO");   // +9° < 10°
});

test("gamma relativo → giro de orugas", () => {
  assert.equal(calibrado().interpretar(O(0, 30, -15)).comando, "GIRAR_IZQUIERDA");
  assert.equal(calibrado().interpretar(O(0, 30, 15)).comando, "GIRAR_DERECHA");
});

test("alpha relativo → cabina con zona de 15° y cruce 359°/0°", () => {
  const m = calibrado(O(355, 30, 0));
  assert.equal(m.interpretar(O(8, 30, 0)).tipo, "NEUTRO");                         // +13°
  assert.equal(m.interpretar(O(12, 30, 0)).comando, "GIRAR_CABINA_IZQUIERDA");     // +17° cruzando 0°
  m.reiniciar();
  assert.equal(m.interpretar(O(335, 30, 0)).comando, "GIRAR_CABINA_DERECHA");      // −20°
});

test("histéresis de 3°: activa > 10°, se mantiene hasta 7°", () => {
  const m = calibrado();
  assert.equal(m.interpretar(O(0, 30, 9)).tipo, "NEUTRO");
  assert.equal(m.interpretar(O(0, 30, 11)).comando, "GIRAR_DERECHA");
  assert.equal(m.interpretar(O(0, 30, 8)).comando, "GIRAR_DERECHA");
  assert.equal(m.interpretar(O(0, 30, 6.5)).tipo, "NEUTRO");
  assert.equal(m.interpretar(O(0, 30, 9)).tipo, "NEUTRO");
});

test("dos ejes activos → CONFLICTO con DETENER", () => {
  const r = calibrado().interpretar(O(0, 15, 20));
  assert.equal(r.tipo, "CONFLICTO");
  assert.equal(r.comando, "DETENER");
  assert.deepEqual(r.ejes, ["beta", "gamma"]);
  assert.equal(calibrado(O(0, 30, 0)).interpretar(O(40, 30, 15)).tipo, "CONFLICTO");
});

test("sin calibrar y sin datos", () => {
  assert.equal(new MotorOrientacion().interpretar(O(0, 30, 0)).tipo, "SIN_CALIBRAR");
  assert.equal(calibrado().interpretar(O(null, null, null)).tipo, "SIN_DATOS");
  assert.equal(calibrado().interpretar(O(0, NaN, 0)).tipo, "SIN_DATOS");
  assert.equal(new MotorOrientacion().calibrar(O(null, null, null)).ok, false);
});

test("sin alpha: orugas funcionan y la cabina se ignora", () => {
  const m = calibrado(O(null, 30, 0));
  assert.equal(m.interpretar(O(null, 15, 0)).comando, "ADELANTE");
  assert.equal(m.interpretar(O(90, 30, 0)).tipo, "NEUTRO");   // neutral sin alpha
});

test("signos configurables (verificación en teléfono real)", () => {
  const m = calibrado(O(0, 30, 0), { signos: { gamma: -1 } });
  assert.equal(m.interpretar(O(0, 30, 15)).comando, "GIRAR_IZQUIERDA");
  m.invertir("gamma", false);
  assert.equal(m.interpretar(O(0, 30, 15)).comando, "GIRAR_DERECHA");
});

test("zonas ajustables", () => {
  const m = calibrado(O(0, 30, 0), { umbrales: { zonaOrugas: 20 } });
  assert.equal(m.interpretar(O(0, 15, 0)).tipo, "NEUTRO");
  m.ajustar({ zonaOrugas: 10 });
  assert.equal(m.interpretar(O(0, 15, 0)).comando, "ADELANTE");
});

test("normalización de pantalla: 0, 90, 180, 270 y alpha", () => {
  const o = O(10, 20, 5);
  assert.deepEqual(normalizarPantalla(o, 0), O(10, 20, 5));
  assert.deepEqual(normalizarPantalla(o, 90), O(100, -5, 20));
  assert.deepEqual(normalizarPantalla(o, 180), O(190, -20, -5));
  assert.deepEqual(normalizarPantalla(o, -90), O(280, 5, -20));
  assert.deepEqual(normalizarPantalla(O(null, null, 3), 0), O(null, null, null));
});

test("filtro de ruido: suaviza picos y cruza 359°/0° sin saltar a 180°", () => {
  const f = new FiltroOrientacion(80);
  f.filtrar(O(359, 30, 0), 0);
  const r = f.filtrar(O(1, 30, 0), 16);
  assert.ok(r.alpha > 359 || r.alpha < 1, `alpha filtrada ${r.alpha}`);
  const pico = f.filtrar(O(1, 60, 0), 32);
  assert.ok(pico.beta > 30 && pico.beta < 40, `beta ${pico.beta} amortiguada`);
  let x;
  for (let t = 48; t <= 1000; t += 16) x = f.filtrar(O(1, 60, 0), t);
  assert.ok(Math.abs(x.beta - 60) < 0.01, "converge al valor estable");
});

test("filtro: un hueco > 1 s reinicia sin arrastrar valores viejos", () => {
  const f = new FiltroOrientacion(80);
  f.filtrar(O(0, 0, 0), 0);
  assert.deepEqual(f.filtrar(O(50, 40, 10), 2000), O(50, 40, 10));
});
