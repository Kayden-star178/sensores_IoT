// Validación de eventos WSS, espera de reconexión y normalización de MediaPipe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validarEvento, esperaReintento, TIPOS_EVENTO } from "../js/ws-client.js";
import { GestorSensores } from "../js/sensor-manager.js";
import { CONFIG } from "../js/config.js";

const evento = (extra = {}) => ({
  tipo: "movimiento_individual", id_vehiculo: 2, comando: "ADELANTE", codigo: 1,
  marca_temporal: "2026-12-11T10:00:00.000+00:00", datos: { origen: "WEB_CV" }, ...extra,
});

test("evento válido del contrato", () => {
  const e = validarEvento(JSON.stringify(evento()), 2);
  assert.equal(e.tipo, "movimiento_individual");
  assert.equal(e.codigo, 1);
  assert.equal(e.comando, "ADELANTE");
});

test("eventos de otra unidad, tipo desconocido o JSON roto se descartan", () => {
  assert.equal(validarEvento(JSON.stringify(evento({ id_vehiculo: 3 })), 2), null);
  assert.equal(validarEvento(JSON.stringify(evento({ tipo: "inventado" })), 2), null);
  assert.equal(validarEvento("{no json", 2), null);
  assert.equal(validarEvento("null", 2), null);
});

test("campos con tipo incorrecto se normalizan a null", () => {
  const e = validarEvento(evento({ codigo: "1", comando: 5, datos: "x" }), 2);
  assert.equal(e.codigo, null);
  assert.equal(e.comando, null);
  assert.equal(e.datos, null);
});

test("los tipos coinciden con TipoEvento del backend", () => {
  for (const t of ["estado_actual", "movimiento_individual", "conexion_actualizada", "detener", "pong", "error", "acceso_finalizado"]) {
    assert.ok(TIPOS_EVENTO.has(t), t);
  }
});

test("espera de reconexión creciente con tope", () => {
  const esperas = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => esperaReintento(i));
  assert.deepEqual(esperas, [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(CONFIG.WS_MAX_REINTENTOS, 8);
});

test("gestor de sensores: null y vectores incompletos se ignoran; sin red", () => {
  const o = []; const m = [];
  const g = new GestorSensores({ alOrientacion: (x) => o.push(x), alMovimiento: (x) => m.push(x) });
  g.inyectarOrientacion({ alpha: 1, beta: 2, gamma: 3 }, 0);
  assert.equal(o.length, 0, "inactivo: no entrega lecturas");
  g.activar();
  g.inyectarOrientacion({ alpha: null, beta: null, gamma: null }, 10);
  g.inyectarOrientacion({ alpha: null, beta: 20, gamma: -5 }, 20);
  g.inyectarMovimiento({ acceleration: { x: 1, y: null, z: 0 }, accelerationIncludingGravity: null }, 30);
  g.inyectarMovimiento({ acceleration: null, accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 } }, 40);
  assert.deepEqual(o.map((x) => [x.alpha, x.beta, x.gamma]), [[null, 20, -5]]);
  assert.equal(m.length, 1);
  assert.equal(m[0].acc, null);
  assert.equal(g.conteo.nulos, 2);
  assert.deepEqual(g.frescura(500, 500), { orientacion: true, movimiento: true });
  assert.deepEqual(g.frescura(530, 500), { orientacion: false, movimiento: true });
  g.desactivar();
  g.inyectarOrientacion({ alpha: 1, beta: 2, gamma: 3 }, 700);
  assert.equal(o.length, 1, "desactivado: no entrega lecturas");
});

test("configuración pública sin secretos", () => {
  const texto = JSON.stringify(CONFIG);
  assert.ok(!/ses_|inv_|dev_|wst_|password|AKIA/i.test(texto));
  assert.equal(CONFIG.ORIGEN, "WEB_SENSORES");
  assert.ok(CONFIG.ORIGEN.length <= 30);
  assert.equal(CONFIG.SIMULADOR, false, "el simulador no existe fuera de localhost");
  assert.match(CONFIG.ORIGEN, /^[A-Z][A-Z0-9_]+$/);
  assert.ok(CONFIG.API_BASE_URL.startsWith("https://"));
});
