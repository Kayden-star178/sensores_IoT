# Control sensorial · Vehículo IoT (práctica 5.2)

Aplicación web **móvil e independiente** que usa la **orientación** (`deviceorientation`) y la
**aceleración** (`devicemotion`) del teléfono para proponer comandos del vehículo IoT, y los envía de
forma **segura** al backend existente (FastAPI en AWS + Amazon RDS) con sus contratos reales.

- HTML5, CSS3, Bootstrap 5.3.3 y JavaScript ES6+ con módulos. Sin otros frameworks ni compilación.
- **No modifica** CONTROL (4.1), visión por computadora (5.1), el backend ni RDS. **No conecta hardware.**
- Las lecturas de los sensores **no se transmiten**: solo se envían comandos del catálogo.
- La validación concluye en el **evento WSS**, que confirma el registro en el servidor, **no** la
  ejecución física.

Desarrollado por **Ketzenia Irene Godinez Olivo** · Implementación de soluciones IoT · TecNM Pachuca.
Sitio: `https://kayden-star178.github.io/sensores_IoT/`

---

## 1. Contratos reales usados (backend 4.3)

| Uso | Contrato |
|---|---|
| Salud | `GET /salud` → `{"api":"ok","rds":"ok"}` (503 si RDS no responde) |
| Sesión | `POST /auth/login` `{email, password}` → `{token:"ses_…", usuario}`; `GET /auth/yo`; `POST /auth/logout` |
| Catálogo | `GET /vehiculos/{id}/comandos` (Bearer) → `[{id_comando, nombre, codigo, activo…}]` |
| Envío | `POST /vehiculos/{id}/movimientos` (Bearer) `{"codigo": n, "origen": "WEB_SENSORES"}` → **201** |
| WSS | `POST /vehiculos/{id}/ws-ticket` → `wss://…/ws/vehiculos/{id}?ticket=wst_…` (un solo uso, 30 s) |
| Evento | `{tipo:"movimiento_individual", id_vehiculo, comando, codigo, marca_temporal, datos}` |

El origen `https://kayden-star178.github.io` ya está en `CORS_ORIGENES` del servidor.

## 2. Arquitectura y flujo

```
deviceorientation ─┐                         ┌─ orientation-engine.js (PURO)
devicemotion ──────┤ sensor-manager.js ──────┤   pantalla → filtro → relativo al neutral
(permiso iOS)      │ (adaptador, t monotónico)│   zona muerta + histéresis → comando / CONFLICTO
                   │                          └─ shake-engine.js (PURO)
                   │                              acceleration o gravedad estimada → vertical del
                   │                              mundo → 1.ª fase + frenado → SUBIR/BAJAR_BRAZO
                   ▼
           command-controller.js (PURO): habilitación mantenida + neutral para armar,
           250 ms estable, un movimiento activo, pulso de 500 ms, STOP prioritario
                   ▼
           CanalComandos: 1 solicitud en vuelo, la última gana, STOP no se reemplaza, sin reproducción
             ├── Modo local (por omisión): se muestra, no se envía
             └── Envío real → api-client.js → POST /movimientos → HTTP 201
                                     ws-client.js ← movimiento_individual (mismo código, ≤ 3 s)
```

La interfaz separa: **1 · Gesto → 2 · Solicitud → 3 · HTTP aceptado → 4 · Evento WSS.**

Principios: cada módulo tiene una responsabilidad (SRP); los motores reciben datos y devuelven
propuestas sin conocer DOM ni red; el canal recibe la función de envío inyectada (DIP), así el modo
local, el REST real o el simulador se intercambian sin tocar los motores (OCP).

## 3. Estructura

```
sensores_IoT/
├── index.html                 Interfaz (teléfono 3D, lecturas, interpretación, control, sesión, consola)
├── .nojekyll                  GitHub Pages sirve los archivos tal cual
├── assets/css/app.css         Estilos (móvil primero; barra fija DETENER/habilitar en teléfonos)
├── assets/img/favicon.svg
├── js/
│   ├── config.js              URLs públicas, unidad, origen, tiempos (sin secretos)
│   ├── sensor-manager.js      Permisos, listeners, normalización de null, frescura
│   ├── orientation-engine.js  Pantalla, filtro, diferencia circular, zonas, histéresis, conflicto
│   ├── shake-engine.js        Gravedad, vertical del mundo, sacudida y frenado, bloqueo
│   ├── command-controller.js  Control seguro + canal de envío
│   ├── api-client.js          REST: salud, sesión, catálogo, movimientos, ticket WSS
│   ├── ws-client.js           WSS: ticket, validación, reconexión creciente con límite
│   ├── ui.js                  Indicadores, consola con hora, etapas, lecturas, teléfono 3D
│   ├── simulador.js           Simulador de escritorio (solo localhost con ?simulador=1)
│   └── app.js                 Orquestador
├── tests/                     Pruebas unitarias (node --test, sin dependencias)
└── docs/                      GESTOS · PRUEBAS · COMPATIBILIDAD · INTEGRACION_CONTROL
```

## 4. Instalación y uso local

```powershell
cd "C:\Users\Ketzenia Irene\OneDrive\Escritorio\IoT\sensores_IoT"
npm test                         # pruebas unitarias (Node 20+)
python -m http.server 5700       # o: npx --yes serve -l 5700 .
```

- `http://localhost:5700/?simulador=1` → simulador de escritorio (deslizadores α/β/γ, sacudidas, cortar datos).
- Los sensores reales exigen **HTTPS**: pruébalos en GitHub Pages desde el teléfono.
- `?vehiculo=2` elige la unidad; `?api=local` (solo localhost) usa `http://localhost:8000`.

### Cómo se usa
1. **Activar sensores** (en iPhone aparece el permiso; acéptalo).
2. Sostén el teléfono en tu posición cómoda y pulsa **Capturar neutral**.
3. Inicia sesión si quieres envío real; espera API/RDS/WSS en verde y activa **Envío real**.
4. **Mantén presionado** el botón verde. Con el teléfono en neutral 250 ms se **arma**.
5. Inclina, gira o sacude. **Al soltar** se desarma y se pide DETENER.

## 5. Gestos, códigos y umbrales

| Gesto (relativo al neutral) | Comando | Código | Umbral inicial |
|---|---|---|---|
| Borde superior hacia adelante (β −) | ADELANTE | 1 | zona muerta 10° |
| Borde superior hacia ti (β +) | ATRAS | 2 | 10° |
| Inclinar a la izquierda (γ −) | GIRAR_IZQUIERDA | 3 | 10° |
| Inclinar a la derecha (γ +) | GIRAR_DERECHA | 4 | 10° |
| Girar plano a la izquierda (α +) | GIRAR_CABINA_IZQUIERDA | 13 | 15° |
| Girar plano a la derecha (α −) | GIRAR_CABINA_DERECHA | 14 | 15° |
| Sacudida hacia arriba (subida → frenado) | SUBIR_BRAZO, DETENER a 500 ms | 7 → 0 | 5 m/s², 100–300 ms, bloqueo 800 ms |
| Sacudida hacia abajo (bajada → frenado) | BAJAR_BRAZO, DETENER a 500 ms | 8 → 0 | igual |
| Botones | LUZ · ACTIVAR_SONIDO · DESACTIVAR_SONIDO · VELOCIDAD | 9 · 10 · 11 · 15 | — |
| Neutral, conflicto de ejes, soltar, datos perdidos, DETENER/Esc | DETENER | 0 | — |

Estabilidad 250 ms, histéresis 3°. Todo se ajusta en **Ajustes y signos**, incluida la inversión de
signo por eje. Los códigos se toman del catálogo real por **nombre**. Los ángulos son lecturas del
sensor del teléfono, no ángulos físicos exactos. Detalle: [docs/GESTOS.md](docs/GESTOS.md).

## 6. Publicación en GitHub Pages

1. Crea el repositorio público **`sensores_IoT`** en GitHub y sube la carpeta (ver comandos en PRUEBAS.md).
2. **Settings → Pages → Build and deployment**: *Source* **Deploy from a branch**, rama **main**, carpeta **/ (root)** → **Save**.
3. En 1–2 minutos queda en `https://kayden-star178.github.io/sensores_IoT/`.
4. No hay que tocar el servidor: el origen `https://kayden-star178.github.io` ya está autorizado.

GitHub Pages no permite encabezados HTTP propios: la CSP va en una etiqueta `<meta>` (sin
`frame-ancestors`, que solo funciona como encabezado).

## 7. Lista de verificación de seguridad

- [x] HTTPS y WSS; ticket WSS de un solo uso.
- [x] CORS: solo el origen de GitHub Pages autorizado en el servidor (sin cambios al backend).
- [x] Autenticación con sesión `Bearer ses_…`; sin API keys, claves `dev_`, AWS ni RDS en el código.
- [x] La contraseña no se guarda; el token vive en `sessionStorage` y se borra al cerrar sesión.
- [x] El navegador nunca accede a MySQL; no se transmiten lecturas crudas de los sensores.
- [x] Sin `innerHTML` ni `eval`; eventos WSS validados contra el contrato; mensajes con `textContent`.
- [x] RDS «Sin verificar» si `/salud` no lo informa; los errores se muestran, no se simula éxito.
- [x] Inicia desarmada y en modo local; envío real solo con sesión, API, WSS, catálogo, sensores y neutral.
- [x] Habilitación mantenida + neutral para armar; soltar, ocultar, perder datos o comunicación → DETENER.
- [x] Un movimiento activo, STOP prioritario, sin ráfagas ni comandos reproducidos al reconectar.
- [x] Simulador solo en localhost; CSP estricta; Bootstrap con SRI.
- [x] No se afirma detención física: watchdog y temporización de motores van en el hardware.

## 8. Limitaciones

- `alpha` puede ser relativo a una referencia arbitraria y derivar con el tiempo; recaptura el neutral.
- Con el teléfono casi vertical (β ≈ 90°) los ángulos de Euler se vuelven inestables; usa un neutral
  inclinado (30–60°).
- Al girar la pantalla se pide recapturar el neutral.

Pruebas: [docs/PRUEBAS.md](docs/PRUEBAS.md) · Android/iOS: [docs/COMPATIBILIDAD.md](docs/COMPATIBILIDAD.md) ·
Integración: [docs/INTEGRACION_CONTROL.md](docs/INTEGRACION_CONTROL.md)
