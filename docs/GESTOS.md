# Gestos, matemáticas y umbrales

## Orientación (`orientation-engine.js`)

1. **Pantalla**: beta y gamma se pasan al marco de la pantalla con `screen.orientation.angle`
   (0°: igual; 90°: β' = −γ, γ' = β; 180°: ambos con signo opuesto; 270°: β' = γ, γ' = −β). Al cambiar la
   rotación se descarta el neutral.
2. **Filtro de ruido**: media exponencial que depende del tiempo transcurrido
   (k = 1 − e^(−Δt/τ), τ = 80 ms). Para alpha se filtra la **diferencia circular**, así 359° → 1° no pasa por 180°.
3. **Relativo al neutral**: β − β₀, γ − γ₀ y `diferenciaCircular(α, α₀)` en (−180°, 180°].
4. **Zona muerta + histéresis**: un eje se activa al superar su zona (10° orugas, 15° cabina) y se libera
   al bajar de zona − 3°.
5. **Un eje a la vez**: si hay dos ejes activos → **CONFLICTO → DETENER**. Ninguno → **NEUTRO**.

## Sacudida (`shake-engine.js`)

1. **Aceleración lineal**: se usa `event.acceleration` (sin gravedad). Si el navegador no la da, se estima
   la gravedad con un paso-bajo (τ = 300 ms) de `accelerationIncludingGravity` y se resta.
2. **Vertical del mundo** en coordenadas del teléfono (convención W3C, R = Rz(α)·Rx(β)·Ry(γ)):
   `arriba = (−cos β · sin γ, sin β, cos β · cos γ)`. Comprobación: plano → (0, 0, 1); vertical → (0, 1, 0).
   Sin orientación se usa la dirección de la gravedad estimada.
3. **Aceleración vertical** = lineal · arriba (positiva hacia arriba). Un movimiento horizontal da ≈ 0.
4. **Reconocimiento**:
   - la **primera fase** que supera ±5 m/s² define la dirección (subida + → ARRIBA, bajada − → ABAJO);
   - debe llegar el **frenado** (signo opuesto, ≥ 5 m/s²) entre **100 y 300 ms** después;
   - frenado antes de 100 ms → vibración, descartado; sin frenado en 300 ms → descartado, y hay que volver
     a reposo antes de otra fase (una aceleración sostenida no es sacudida);
   - tras reconocerla, **bloqueo de 800 ms**: el frenado y el rebote no cuentan como otra sacudida.

## Control (`command-controller.js`)

| Situación | Resultado |
|---|---|
| Sin habilitación presionada | No se pide nada |
| Habilitación + neutral estable 250 ms + datos frescos | Arma (no envía nada) |
| Movimiento estable 250 ms distinto del activo | Pide el comando |
| Neutral estable con movimiento activo | DETENER |
| Conflicto de ejes | DETENER inmediato |
| Primera fase de sacudida | Orientación suspendida; DETENER si había movimiento |
| Sacudida reconocida | SUBIR/BAJAR_BRAZO y DETENER a los 500 ms (pulso simulado) |
| Tras la sacudida | Hay que volver a neutral antes de que la orientación mande |
| Soltar, pantalla oculta, ventana sin foco, datos > 500 ms, WSS/API caídos, error HTTP | Desarma y DETENER |
| DETENER / Esc | DETENER prioritario; si estaba armado, exige neutral |

## Verificación de signos en tu teléfono

Los navegadores siguen la misma especificación, pero conviene comprobarlo en tu teléfono:

1. Activa sensores, captura el neutral con el teléfono inclinado unos 40° (como un volante).
2. Inclina el **borde superior hacia adelante**: «Relativo» de **β** debe ser **negativo** → ADELANTE.
3. Inclina hacia la **derecha**: **γ positivo** → GIRAR_DERECHA.
4. **Gira** el teléfono hacia la izquierda sin inclinarlo: **α positivo** → GIRAR_CABINA_IZQUIERDA.
5. Si algún eje sale al revés, marca **Invertir signo** de ese eje en *Ajustes y signos* y anótalo en tus conclusiones.
