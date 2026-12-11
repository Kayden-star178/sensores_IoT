# Guía de integración futura con CONTROL (4.1)

> Solo describe **cómo** se haría. En esta práctica **no se modifica CONTROL**.

## Qué se reutiliza sin duplicar lógica

| Módulo | Depende de | En CONTROL |
|---|---|---|
| `orientation-engine.js` | nada | Copiar sin cambios |
| `shake-engine.js` | nada | Copiar sin cambios |
| `command-controller.js` (`ControladorSensorial`, `CanalComandos`) | nada | Copiar sin cambios |
| `sensor-manager.js` | nada | Copiar sin cambios |

`api-client.js` y `ws-client.js` **no** se copian: CONTROL ya tiene `VehiculoApi` (`docs/js/api/vehiculo-api.js`)
y su WebSocket. La conexión es una sola función inyectada en el canal:

```js
import { CanalComandos } from "./sensores/command-controller.js";
const apiSensores = new VehiculoApi(http, idVehiculo, "WEB_SENSORES");
const catalogo = new Map((await apiSensores.comandos()).map((c) => [c.nombre, c.codigo]));
const canal = new CanalComandos({
  enviar: ({ comando }) => apiSensores.enviarMovimiento(catalogo.get(comando)),
  alResultado: (r) => { if (!r.ok && r.pedido.comando !== "DETENER") desarmar("error HTTP"); },
});
```

## Pasos

1. Copiar los 4 módulos a `docs/js/sensores/`.
2. Añadir una pestaña «Sensores» con: activar/calibrar, el botón de habilitación mantenida y el DETENER
   existente de CONTROL (único y siempre visible).
3. Reutilizar los indicadores de CONTROL (API, WSS, sesión) como requisitos del envío real, más
   «sensores con datos» y «neutral capturado».
4. Correlacionar `movimiento_individual` por `codigo` en el manejador WSS de CONTROL (también si llega antes
   que la respuesta HTTP) y mostrarlo como registro, no como ejecución física.
5. Exclusión mutua: al iniciar una DEMO, usar botones manuales, gestos de cámara (5.1) o al reconectar,
   **desarmar** sensores y llamar a `canal.descartar()`. Solo un modo de control puede estar armado.
6. La CSP de CONTROL ya permite su API; los sensores no necesitan dominios extra.
7. Copiar `tests/` a la suite de CONTROL.

## Fuera del alcance

El watchdog y la temporización de motores deben ejecutarse en el **firmware**; los pulsos de 500 ms de esta
app son simulados en el navegador y no garantizan la detención si se pierde la red.
