# Compatibilidad Android / iOS

| Aspecto | Android (Chrome, Edge, Samsung Internet) | iOS / iPadOS (Safari y cualquier navegador en iPhone) |
|---|---|---|
| HTTPS | Obligatorio | Obligatorio |
| Permiso | No se pide (los eventos llegan al activar) | `DeviceOrientationEvent.requestPermission()` y `DeviceMotionEvent.requestPermission()` desde un **toque**; la app los llama al pulsar «Activar sensores» |
| Si se niega | — | Hay que reactivarlo en Ajustes → Safari → *Movimiento y orientación* (iOS antiguos) o borrar los datos del sitio y recargar |
| `alpha` | Suele ser relativa al arranque (`absolute: false`); existe `deviceorientationabsolute` | Relativa; Safari agrega `webkitCompassHeading` (no se usa) |
| `acceleration` (sin gravedad) | Disponible en la mayoría de equipos | Disponible |
| Sin `acceleration` | La app estima la gravedad con paso-bajo | Igual |
| Frecuencia | ~50–60 Hz (puede bajar con ahorro de batería) | ~60 Hz |
| Pantalla bloqueada / pestaña oculta | Los eventos se detienen → la app desarma por datos atrasados y por `visibilitychange` | Igual |
| Rotación de pantalla | Se recaptura el neutral | Igual; conviene bloquear la rotación |

Notas:
- Los equipos de escritorio normalmente no tienen sensores; algunos navegadores disparan un evento con
  valores `null`. La app lo detecta y lo informa.
- Algunos Android antiguos invierten el signo de un eje; por eso existe **Invertir signo** por eje.
- Con el teléfono vertical (β ≈ 90°) gamma y alpha se vuelven inestables (bloqueo de cardán). Usa un neutral
  inclinado entre 30° y 60°.
- Las fundas magnéticas o soportes con imán afectan el giro de alpha.
