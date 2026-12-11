# Pruebas

## 1. Unitarias con muestras sintéticas — ejecutadas

```powershell
npm test     # = node --test "tests/**/*.test.mjs"   (Node 20+, sin dependencias)
```

| Archivo | Cubre |
|---|---|
| `orientation-engine.test.mjs` | Diferencia circular y cruce 359°/0°, neutral, 500 lecturas con ruido dentro de la zona muerta, cada eje y su signo, histéresis, conflicto, sin calibrar, ausencia de datos (null/NaN), sin alpha, signos invertibles, zonas ajustables, normalización de pantalla, filtro (suaviza, converge y no salta en 0°/360°). |
| `shake-engine.test.mjs` | Sacudida arriba/abajo, frenado no contado dos veces, nueva sacudida tras el bloqueo, ruido bajo umbral, frenado prematuro, sin frenado, aceleración sostenida, ausencia de datos, vector vertical W3C, vertical con teléfono inclinado, gravedad estimada sin `acceleration`, sacudida completa en 3D. |
| `command-controller.test.mjs` | Arranque desarmado, armar con habilitación + neutral 250 ms, datos frescos, un movimiento activo, neutral → STOP, conflicto, soltar, datos perdidos, suspensión en FASE1, pulso de 500 ms, neutral obligatorio tras sacudida, DETENER manual, sin reproducción, canal (una solicitud, STOP no reemplazable, descartar). |
| `contratos.test.mjs` | Eventos WSS válidos/ajenos/rotos, tipos iguales al backend, espera 1-2-4-8-16-30 s con 8 intentos, gestor de sensores (null, incompletos, frescura, listeners), configuración sin secretos y simulador apagado fuera de localhost. |

Resultado en el entorno de desarrollo: **60 de 60 aprobadas**.

## 2. Funcional en navegador con el simulador — ejecutada

Chrome sin interfaz (Playwright), copia local del backend 4.3 en modo final, página en
`http://localhost:5700/?api=local&vehiculo=2&simulador=1`. Resultado: **67 de 67 comprobaciones**:

- inicio desarmado y local; armar exige habilitación mantenida + neutral; modo local sin POST;
- envío real: un gesto sostenido produce **una** petición `{"codigo":1,"origen":"WEB_SENSORES"}`, HTTP 201 y su evento;
- los 6 comandos de orientación, conflicto → STOP, sacudidas ↑/↓ con pulso y STOP a 500 ms, sin doble conteo,
  neutral obligatorio tras sacudida, 4 botones, Esc y botón DETENER;
- soltar, datos cortados, pantalla oculta → STOP y desarme; al cortar datos vuelve a modo local;
- caída y reinicio del servidor: desarma, vuelve a local y **no reenvía** al reconectar;
- un **cliente WSS independiente** recibió todos los eventos; RDS guardó cada fila con origen `WEB_SENSORES`;
- sin errores de CSP/JS, solo endpoints del contrato, sin lecturas crudas en la red, sin desbordamiento a 390 px;
- sin simulador, en un equipo sin sensores, la app lo informa y no deja habilitar.

### No se pudo probar aquí
- **Sensores reales de un teléfono** (Android/iOS), sus signos y la sensibilidad real de la sacudida.
  Hazlo con la sección 3.

## 3. Prueba en tu teléfono (GitHub Pages)

1. Abre `https://kayden-star178.github.io/sensores_IoT/` en el teléfono (Chrome en Android, Safari en iPhone).
2. **Activar sensores** → acepta el permiso (iPhone). La frecuencia debe mostrar ~50–60 Hz.
3. Sigue *Verificación de signos* de [GESTOS.md](GESTOS.md).
4. Sin sesión (modo local): mantén presionado, arma en neutral y prueba cada gesto; la consola muestra `[LOCAL] …`.
5. Prueba la sacudida: un golpe corto y firme hacia arriba y detén la mano. Si no la detecta, baja el umbral
   (4 m/s²) o amplía la ventana (350 ms); si detecta de más, súbelo.
6. Inicia sesión, activa **Envío real** y repite: revisa las 4 etapas en verde.
7. Prueba los paros: soltar el botón, bloquear la pantalla, quitar los datos (desactivar sensores), Esc/DETENER.

## 4. Cliente WSS independiente (Postman)

1. En `https://carro-iot-ketzenia.duckdns.org/docs` ejecuta **POST /auth/login** y copia el `token`
   (no lo captures). **Authorize** con ese token.
2. Ejecuta **POST /vehiculos/2/ws-ticket** y, en **menos de 30 s**, en Postman **New → WebSocket**, pega el
   valor `websocket` y **Connect**. Llega `estado_actual`.
3. Haz cada gesto con envío real: en Postman aparece `movimiento_individual` con su `comando` y `codigo`.
4. `ping` mantiene la conexión (responde `pong`).

## 5. Subir a GitHub

```powershell
cd "C:\Users\Ketzenia Irene\OneDrive\Escritorio\IoT\sensores_IoT"
git init
git add .
git commit -m "Practica 5.2: control sensorial"
git branch -M main
git remote add origin https://github.com/Kayden-star178/sensores_IoT.git
git push -u origin main
```
