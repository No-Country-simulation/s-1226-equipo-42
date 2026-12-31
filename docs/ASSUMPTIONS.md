# Registro Auditable de Supuestos (`RF8`)

**Versión de dataset:** `1.0.0`  
**Estado:** `audited` (aceptado en `S2-01`, integrado en `dev` mediante el PR #11)  
**Última actualización:** 2026-12-30  
**Fuente de verdad ejecutable:** [`data/benchmarks.json`](../data/benchmarks.json)  
**Detalle de fuentes y verificación:** [`data/FUENTES_Y_VALORES_CANDIDATOS.md`](../data/FUENTES_Y_VALORES_CANDIDATOS.md)

> **Cómo leer este registro:** cada supuesto tiene un valor bajo, uno central y uno alto, porque no existe un único número correcto. Todos los valores con fuente se verificaron contra el documento original, con página y cita, en una revisión doble e independiente (Cami y Emmanuel, 15–16/12). Los valores que no salen de una fuente están declarados como decisión del equipo (`source_type` = `team_assumption` o `mixed`).

---

## Tabla de supuestos (`ASM-001` a `ASM-010`)

| ID | Variable | Cooling | Bajo | Central | Alto | Unidad | Región | Período | Tipo de fuente | Confianza |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :--- | :--- | :--- | :---: |
| `ASM-001` | `pue_air_cooled` | `air-cooled` | 1,38 | 1,54 | 1,91 | `ratio` | Global / Estados Unidos | 2023-2025 | `external_source` | `medium` |
| `ASM-002` | `pue_liquid_cooled` | `liquid-cooled` | 1,10 | 1,14 | 1,18 | `ratio` | Estados Unidos | 2023 | `external_source` | `medium` |
| `ASM-003` | `pue_hybrid` | `hybrid` | 1,18 | 1,34 | 1,54 | `ratio` | Global / Estados Unidos | 2023-2025 | `mixed` | `low` |
| `ASM-004` | `utilization_benchmark_air` | `air-cooled` | 65 | 72,5 | 80 | `%` | Global (hiperescala, Microsoft) | Septiembre de 2020 (datos); publicado en 2021 | `external_source` | `medium` |
| `ASM-005` | `utilization_benchmark_liquid` | `liquid-cooled` | 65 | 72,5 | 80 | `%` | Global (hiperescala, Microsoft) | Septiembre de 2020 (datos); publicado en 2021 | `mixed` | `medium` |
| `ASM-006` | `utilization_benchmark_hybrid` | `hybrid` | 65 | 72,5 | 80 | `%` | Global (hiperescala, Microsoft) | Septiembre de 2020 (datos); publicado en 2021 | `mixed` | `medium` |
| `ASM-007` | `electricity_cost_kwh` | `all` | 0,0851 | 0,11 | 0,1337 | `USD/kWh` | Estados Unidos | 2025 (total anual) | `mixed` | `high` |
| `ASM-008` | `annual_infra_cost_per_mw` | `all` | 1.920.000 | 2.355.000 | 3.300.000 | `USD/MW-year` | Norteamerica (mercados primarios) | H2 2025 (central) y H1 2026 (bajo y alto) | `external_source` | `medium` |
| `ASM-009` | `recoverable_share_pct` | `all` | 30 | 50 | 70 | `%` | Global | 2026 | `team_assumption` | `low` |
| `ASM-010` | `recovery_implementation_cost_per_mw` | `all` | 1.407.000 | 1.678.000 | 2.306.000 | `USD/MW` | Estados Unidos | 2009 y 2015, ajustado a USD de 2025 con CPI-U | `external_source` | `low` |

---

## Detalle por supuesto

### `ASM-001` — `pue_air_cooled`

- **Fuente:** Bajo: NVIDIA/Vertiv, paper ASME (caso 100 % aire, PUE 1,38). Central: Uptime Institute, Global Data Center Survey 2025 (promedio ponderado global 1,54, p. 7, n = 681). Alto: LBNL, 2024 United States Data Center Energy Usage Report (LBNL-2001637), Figura 4.5 (p. 46): PUE agregado simulado 2023 = 1,91 data centers chicos; 1,68 medianos y colocation; 1,22 hiperescala; 1,14 especializados en IA (refrigeracion liquida).
- **Justificación:** El central es el promedio global reportado por Uptime. El alto es el PUE simulado por LBNL para data centers chicos (1,91), que en su mayoria se refrigeran por aire; reemplaza el 2,0 anterior, que no tenia una fuente directa.
- **Limitaciones:** Encuesta global (Uptime) y simulacion de EE. UU. (LBNL). Varia con el clima, el tamano y la antiguedad del facility. El valor de LBNL se leyo del grafico.

### `ASM-002` — `pue_liquid_cooled`

- **Fuente:** LBNL, 2024 United States Data Center Energy Usage Report (LBNL-2001637), Figura 4.5 (p. 46): PUE agregado simulado 2023 = 1,91 data centers chicos; 1,68 medianos y colocation; 1,22 hiperescala; 1,14 especializados en IA (refrigeracion liquida). Bajo y alto: extremos del rango de esa categoria en el grafico (aprox. 1,10-1,18).
- **Justificación:** LBNL modela los data centers especializados en IA con refrigeracion liquida; su PUE agregado central es 1,14. La Figura 4.4 del mismo informe muestra los sistemas de IT liquid cooling en torno a 1,08-1,15.
- **Limitaciones:** Valores simulados, no medidos, y leidos de un grafico (aproximados). Corresponden a instalaciones grandes y nuevas; un operador chico con refrigeracion liquida probablemente tenga un PUE mayor.

### `ASM-003` — `pue_hybrid`

- **Fuente:** Bajo: extremo alto del rango liquido de LBNL (Figura 4.5, aprox. 1,18). Central: NVIDIA/Vertiv, paper ASME 'PUE Analysis of a High-Density Air-Liquid Hybrid Cooled Data Center' (PUE 1,34-1,35 con ~75 % de la carga en liquido directo al chip y el resto por aire). Alto: promedio global por aire de Uptime 2025 (1,54).
- **Justificación:** Una instalacion hibrida (aire + liquido) se ubica entre el rango liquido y el aire promedio. El central proviene del unico estudio encontrado que modela un caso hibrido.
- **Limitaciones:** No se encontraron mediciones de plantas hibridas completas; el central proviene de un estudio de fabricantes. Confianza baja.

### `ASM-004` — `utilization_benchmark_air`

- **Fuente:** Microsoft Research, 'Flex: High-Availability Datacenters With Zero Reserved Power' (ISCA 2021): picos de utilizacion de 65-80 % de la potencia provisionada sin reserva. Definicion de utilizacion alineada con Uptime Institute (IT power utilization).
- **Justificación:** Utilizacion de referencia de un data center bien gestionado, medida en potencia (consumo de TI / capacidad de TI). En el motor, 'low' es la referencia menos exigente (menor capacidad varada) y 'high' la mas exigente. Central = punto medio.
- **Limitaciones:** Son picos de hiperescala, que gestionan mejor que un data center promedio: puede exigirle de mas a un operador chico. Flex (p. 4): la utilizacion de noche y los fines de semana es 15-19 % menor que los picos de los dias habiles, asi que un promedio queda por debajo de esta referencia y la capacidad varada puede sobrestimarse.

### `ASM-005` — `utilization_benchmark_liquid`

- **Fuente:** Mismo rango que ASM-004: Microsoft Research, 'Flex: High-Availability Datacenters With Zero Reserved Power' (ISCA 2021), picos de utilizacion de 65-80 % de la potencia provisionada sin reserva.
- **Justificación:** DEC-04 (12/12): se usa la misma utilizacion de referencia para los tres tipos de cooling, porque no hay evidencia publica de que la referencia cambie segun la refrigeracion. El efecto del cooling queda capturado por el PUE.
- **Limitaciones:** Son picos de hiperescala; puede exigirle de mas a un operador chico. No distingue por tipo de cooling.

### `ASM-006` — `utilization_benchmark_hybrid`

- **Fuente:** Mismo rango que ASM-004: Microsoft Research, 'Flex: High-Availability Datacenters With Zero Reserved Power' (ISCA 2021), picos de utilizacion de 65-80 % de la potencia provisionada sin reserva.
- **Justificación:** DEC-04 (12/12): se usa la misma utilizacion de referencia para los tres tipos de cooling, porque no hay evidencia publica de que la referencia cambie segun la refrigeracion. El efecto del cooling queda capturado por el PUE.
- **Limitaciones:** Son picos de hiperescala; puede exigirle de mas a un operador chico. No distingue por tipo de cooling.

### `ASM-007` — `electricity_cost_kwh`

- **Fuente:** U.S. Energy Information Administration (EIA), Electric Power Monthly, Tabla 5.3, Annual Totals 2025: tarifa industrial = 8,51 c/kWh; tarifa comercial = 13,37 c/kWh.
- **Justificación:** Bajo = tarifa industrial 2025; alto = tarifa comercial 2025 (mismo anio para los dos extremos). Central = 11 c/kWh, aproximadamente el punto medio (10,94), porque un data center puede pagar tarifa comercial o industrial. La tabla esta en centavos/kWh; aca se expresa en USD/kWh (dividido por 100).
- **Limitaciones:** Promedio nacional; varia mucho por estado y por contrato (PPA). El valor central es una eleccion del equipo. No se usa 2026 porque la tabla solo tiene datos hasta septiembre.

### `ASM-008` — `annual_infra_cost_per_mw`

- **Fuente:** CBRE, North America Data Center Trends: Northern Virginia >10 MW = 160-185 USD/kW/mes (H1 2026); promedio 250-500 kW = 196,25 USD/kW/mes (H2 2025); Silicon Valley = 200-275 USD/kW/mes (H1 2026). Verificado (16/12): bajo en CBRE H1 2026, Chapter 6 (Northern Virginia), Figure 5 Average Asking Rates, 10+ MW = 160; alto en Chapter 8 (Silicon Valley), Figure 5, 250-500 kW = 275; central en CBRE H2 2025, Figure 3 (promedio 250-500 kW, mercados primarios).
- **Justificación:** DEC-01: el MW varado se valua a precio de alquiler de mercado. Calculo: USD/kW/mes x 1.000 kW x 12 meses. Bajo 160, central 196,25, alto 275. Los precios estan expresados por kW de capacidad critica de TI, la misma unidad que el input de MW.
- **Limitaciones:** Son precios publicados (asking rates), no precios cerrados, para requerimientos de 250 kW o mas con N+1 / Tier III. Incluyen el margen del operador, asi que pueden sobrestimar el costo para un dueno. Mezcla periodos: el central es de H2 2025 y el bajo y el alto de H1 2026; se mantuvieron para conservar un rango amplio entre mercados.

### `ASM-009` — `recoverable_share_pct`

- **Fuente:** Supuesto del equipo. Evidencia indirecta: Microsoft Research, Flex (ISCA 2021), aumento hasta un 33 % los servidores desplegados recuperando potencia varada.
- **Justificación:** No hay estudios publicos sobre que fraccion de la perdida se puede recuperar. Se usa un rango amplio a proposito y se declara como supuesto.
- **Limitaciones:** Sin fuente directa.

### `ASM-010` — `recovery_implementation_cost_per_mw`

- **Fuente:** Bajo: LBNL / DOE, 'Wireless Sensor Network and Control for Datacenter Cooling Best Practices' (OSTI 982930): paquete completo (sensores, controles, VFD, contencion de pasillo caliente, blanking) = USD 134.057 para 143 kW de TI. Central: LBNL, 'Data Center Energy Efficiency Assessment - Agency X' (2015), Tabla 1: programa de gestion de aire + reconstruccion de CRAH = USD 761.000 para 616 kW de TI. Alto: mismo informe LBNL, total de medidas = USD 1.046.000 para 616 kW de TI. Ajustado a dolares de 2025 con el CPI-U de BLS (promedios anuales: 2009 = 214,537; 2015 = 237,017; 2025 = 321,943, promedio de los 11 meses publicados; serie CUUR0000SA0). Verificado (16/12): OSTI 982930, costo en el Abstract (PDF p. 5) y p. impresa 16; carga de TI de 143 kW en p. impresa 6 ('baseline IT load was 143 kW measured at the center's UPS'). LBNL Agency X, costos en Table 1 (PDF p. 6) y Table 9 (p. impresa 18-19); carga de TI de 616 kW (44 % de 1.386 kW) en Table 3 (p. impresa 8).
- **Justificación:** DEC-05 y DEC-08: costo instalado de medidas reales de recuperacion dividido por la carga de TI del data center evaluado, llevado a dolares de 2025 con el CPI-U. Bajo = 134.057 / 0,143 MW x 1,50 (2009); central = 761.000 / 0,616 MW x 1,36 (2015); alto = 1.046.000 / 0,616 MW x 1,36 (2015). Con estos valores el tiempo de recuperacion queda en ~6 / 14 / 41 meses, sin equivalencia directa con los períodos de recuperación empíricos de 3,0–3,3 años de las fuentes DOE/LBNL (ver R07).
- **Limitaciones:** Data centers chicos (143 y 616 kW de TI): por economia de escala puede sobrestimar en facilities grandes. El CPI-U mide inflacion general; la construccion de data centers se encarecio mas rapido (JLL: +7 % anual 2020-2025), asi que el ajuste puede quedarse corto. Instalaciones legacy de gobierno y laboratorio. El promedio anual 2025 del CPI-U se calcula con 11 meses porque el BLS no publico octubre 2025 (cierre del gobierno de EE. UU.).

---

## Decisiones de modelado (`DEC-01` a `DEC-08`)

| ID | Decisión |
| :--- | :--- |
| `DEC-01` | El MW varado se valúa a precio de alquiler de mercado (CBRE, USD/kW por mes × 12.000 = USD/MW-año). |
| `DEC-02` | Los MW del input son capacidad de TI, sin refrigeración. Utilización = consumo promedio de TI ÷ capacidad de TI. |
| `DEC-03` | Se propuso una cadena de cálculo de 5 pasos y 9 variables (fragmentación, servidores comatosos, relación reposo/máximo, etc.). Quedó documentada en `research/benchmarks_candidatos_v0.1.json` como insumo; el motor `v0.1.0` no la implementa. |
| `DEC-04` | Se usa la misma utilización de referencia (65 / 72,5 / 80 %) para los tres tipos de cooling, porque no hay evidencia pública de que cambie según la refrigeración. El efecto del cooling queda capturado por el PUE. |
| `DEC-05` | Costo de implementación = costo instalado de medidas reales de recuperación (DOE/LBNL) ÷ carga de TI del data center evaluado. |
| `DEC-06` | El rango amplio de la pérdida no se corrige achicando datos: se explica en este registro (ver abajo) y queda propuesto un análisis de incertidumbre (Monte Carlo). |
| `DEC-07` | PUE por tipo de cooling con LBNL 2024 (Figuras 4.4 y 4.5). No se usaron valores sin fuente verificable. |
| `DEC-08` | Costo de implementación ajustado a dólares de 2025 con el CPI-U del BLS: 214,537 (2009), 237,017 (2015) y 321,943 (2025, promedio de los 11 meses publicados porque octubre 2025 no tiene dato). |

---

## Limitaciones metodológicas abiertas

Estos puntos no impiden usar el dataset, pero conviene tenerlos presentes al interpretar los resultados. Están en seguimiento en `S4-01` (validación del modelo).

1. **Utilización de referencia: picos vs. promedio (`ASM-004` a `ASM-006`).** Flex (ISCA 2021, p. 4) informa picos de 65–80 % sobre la potencia no reservada, mientras que el input del usuario es un promedio. Según la misma fuente, de noche y los fines de semana la utilización es 15–19 % menor que el pico, así que el modelo puede sobrestimar la capacidad varada.
2. **Posible doble conteo de energía (`ASM-008`), riesgo aceptado con mitigación documental.** El alquiler de mercado (DEC-01) puede incluir parte de la energía del operador, y el motor suma aparte un costo de energía en reposo (`ASM-007` × PUE × `DEFAULT_IDLE_POWER_RATIO`). En el caso base (20 MW, 55 %, aire), el 81,93 % del costo por MW varado proviene de `ASM-008` y el 18,07 % de esa energía en reposo. Por lo tanto, si hubiera doble conteo, el componente potencialmente duplicado representaría hasta el 18,07 % de la pérdida estimada en este caso base, bajo la hipótesis de solapamiento total. No constituye un límite universal ni demuestra que exista doble conteo.
3. **Valores leídos de gráficos.** Algunos PUE de LBNL (`ASM-002` bajo y alto, `ASM-003` bajo) se midieron sobre la Figura 4.4, con un margen de ±0,01.
4. **Costos de implementación de data centers chicos (`ASM-010`).** Los casos de DOE/LBNL son de 143 y 616 kW de TI; en instalaciones grandes el costo por MW probablemente sea menor.
5. **Cobertura geográfica.** La mayoría de las fuentes son de EE. UU. o globales. La extensión a otros países (Brasil) está en exploración en `S1-03`, sin modificar este dataset.
6. **El payback es constante para cada tipo de cooling, bajo condiciones definidas.** El tiempo de recuperación se calcula como costo de implementación (`ASM-010`) × 12 ÷ (costo anual por MW varado × fracción recuperable `ASM-009`). Como el costo y el valor recuperable se calculan los dos por MW varado, la cantidad de MW se cancela. En consecuencia:
   - **Cuándo es constante:** siempre que la capacidad varada y el valor recuperable sean mayores que cero, el payback no depende de la capacidad (MW) ni de la utilización actual. Solo depende del tipo de cooling (a través del PUE) y de los valores de `ASM-007`, `ASM-008`, `ASM-009` y `ASM-010`. Con el dataset `v1.0.0`, el central es 14,01 meses con aire (1,17 años) y 14,70 con refrigeración líquida (1,23 años), por debajo de los períodos de recuperación empíricos de 3,0–3,3 años de las fuentes de `ASM-010`, con bases de cálculo distintas.
   - **Excepción:** cuando la utilización es 100 % (o la capacidad varada es cero), no hay nada que recuperar y el motor informa el payback como 0 meses. Ese 0 significa "no aplica", no una recuperación instantánea.
   - **Cómo varía:** sube si aumenta el costo de implementación (`ASM-010`) y baja si aumentan la fracción recuperable (`ASM-009`), el precio de la electricidad (`ASM-007`) o el costo por MW (`ASM-008`). Estas condiciones están verificadas con pruebas en el PR #13.
   - **Cómo presentarlo:** como una referencia del dataset, no como un resultado propio de cada instalación (riesgo R01).
7. **Capacidad varada estructural, no toda la capacidad ociosa.** El modelo estima la capacidad varada como la brecha contra la utilización de referencia más una penalización térmica por PUE, no como todo lo que no se usa. Por ejemplo, con 20 MW al 55 % y aire, la capacidad ociosa es el 45 %, pero la varada estimada es el 22,9 % (17,5 puntos de brecha contra el 72,5 % de referencia + 5,4 puntos por PUE 1,54). Al comunicar resultados conviene no presentarla como toda la capacidad sin uso (riesgo R01).

### Evidencia cuantitativa del riesgo R07 (`ASM-004` y `ASM-008`)

Los dos supuestos con dudas metodológicas abiertas son también los que más influyen en la pérdida anual, según el análisis de sensibilidad del motor (caso base 20 MW, 55 %, aire): `ASM-004` la mueve entre USD 8,85 M y 17,48 M, y `ASM-008` entre USD 11,17 M y 17,49 M, frente a USD 12,01–15,96 M de `ASM-001` y 12,63–13,68 M de `ASM-007`.

**Efecto de ajustar la utilización de referencia de pico a promedio (`ASM-004`).** Simulación con el motor, sin modificar el dataset:

| Ajuste de la referencia | Referencia central | Capacidad varada central | Pérdida anual central |
| :--- | :---: | :---: | :---: |
| Sin ajuste (pico, dataset actual) | 72,5 % | 22,9 % | USD 13,16 M |
| −5 % | 68,9 % | 19,3 % | USD 11,08 M |
| −10 % | 65,2 % | 15,7 % | USD 9,00 M |
| −15 % | 61,6 % | 12,0 % | USD 6,91 M |

La reducción del 15–19 % que informa Flex aplica solo de noche y los fines de semana (6–12 horas), así que el ajuste de un promedio realista se ubicaría más cerca del −5 % al −10 %: la pérdida central bajaría entre un 16 % y un 32 %.

**Efecto del posible doble conteo (`ASM-008`).** Hasta alrededor de un 18 % del costo por MW varado (ver limitación 2).

**Lectura conjunta.** Ambos efectos apuntan en la misma dirección: el modelo tiende a sobrestimar la pérdida, por lo que sus resultados deben leerse como conservadores (altos). `ASM-004` es el más influyente. Para el MVP no se modifica el modelo ni el dataset.

### Aceptación metodológica de R07 — 30/12/2026

Camila propuso y Emmanuel dio conformidad escrita en #data-analyst a aceptar R07 con mitigación documental.

- **ASM-007 / ASM-008:** el 18,07 % corresponde al componente energético del caso base aire (20 MW, 55 %, PUE 1,54), calculado con el factor de reposo 0,35; el 81,93 % corresponde a infraestructura. El posible solapamiento no se considera eliminado.
- **ASM-004:** los ajustes relativos de −5 % y −10 % de la referencia reducen la pérdida central de USD 13,16 M a USD 11,08 M y USD 9,00 M, respectivamente. No son ajustes en puntos porcentuales.
- **ASM-010:** el payback central aire de 1,17 años y los valores empíricos de 3,0–3,3 años no son directamente comparables: las fuentes consideran ahorro energético y el MVP incorpora también el valor de infraestructura.

El rango bajo–alto representa escenarios deterministas, no una garantía de cobertura estadística. R07 se registra como riesgo aceptado con mitigación documental, sujeto a la integración de esta documentación y su registro en la Matriz de Riesgos. Se mantiene el dataset v1.0.0 audited y el motor sin cambios.

**Nota sobre el componente de energía** 
El factor 0,35 corresponde a DEFAULT_IDLE_POWER_RATIO (backend/core/constants.py): la fracción de la potencia de TI que los servidores siguen consumiendo aunque estén ociosos. Es igual para los tres tipos de refrigeración. La diferencia entre tipos entra por el PUE. En el escenario central, la energía representa el 18,07 % del costo por MW varado con aire (PUE 1,54), el 16,10 % con refrigeración híbrida (PUE 1,34) y el 14,03 % con líquida (PUE 1,14). Por lo tanto, bajo la hipótesis de solapamiento total, el componente potencialmente duplicado entre ASM-007 y ASM-008 sería de hasta ~18 % con aire, ~16 % con híbrida y ~14 % con líquida en el escenario central.

### Por qué el rango de la pérdida es amplio (DEC-06)

Cada supuesto cumple por separado la regla de dispersión (alto ÷ bajo ≤ 3,5). El rango de la pérdida total es más amplio porque el escenario bajo combina todos los extremos favorables y el alto todos los desfavorables, algo que en la realidad casi nunca ocurre a la vez. Un análisis de incertidumbre (Monte Carlo) daría un rango más realista; queda propuesto como investigación, sin cambiar el motor.

---

## Constantes del motor (`v0.1.0`)

Definidas en `backend/core/constants.py`; no forman parte del dataset.

- `HOURS_PER_YEAR = 8760` h/año
- `KW_PER_MW = 1000` kW/MW
- `MONTHS_PER_YEAR = 12` meses/año
- `IDEAL_PUE = 1.0`
- `THERMAL_PENALTY_FACTOR = 10.0`: convierte el exceso de PUE `(PUE − 1,0) × 10` en puntos porcentuales de restricción térmica/eléctrica, acotado siempre a `100 − current_utilization_pct`.
- `DEFAULT_IDLE_POWER_RATIO = 0.35`: fracción de potencia que consume la capacidad ociosa (ver la limitación 2).

---

## Historial de versiones del dataset

| Versión | Fecha | Cambio |
| :--- | :--- | :--- |
| `0.1.0-seed` | 10/12 | Semilla técnica para desarrollo y pruebas, sin fuentes auditadas. |
| `0.2.0-candidates` | 12/12 | Primeros valores con fuentes públicas (S2-01). |
| `0.3.0-candidates` | 16/12 | Metadatos de auditoría (`region`, `source_type`, `reference_period`); `ASM-007` corregido con EIA 2025. |
| `0.3.1-candidates` | 16/12 | `ASM-010` recalculado con el CPI-U 2025 oficial (321,943). |
| `1.0.0` | 17/12 | Verificación completa de fuentes; estado `audited`. Aceptado e integrado en `dev` (PR #11). |

## Cómo actualizar este registro

Este archivo se deriva de `data/benchmarks.json`. Ante cualquier cambio de valores o fuentes: actualizar primero el JSON (con su versión), validar con `python -m backend.scripts.validate_dataset --file data/benchmarks.json --strict-audit`, y después sincronizar esta tabla en el mismo Pull Request. Ver [`data/README.md`](../data/README.md).
