# Fuentes y valores candidatos — Dataset v0.1 (benchmarks.json)

Dec 10, 2026 · @Cami

## Resumen

Valores candidatos para los supuestos (ASM) del dataset v0.1, organizados según el esquema de `data/benchmarks.json`. Se priorizaron fuentes primarias: organismos oficiales, papers revisados y reportes de la industria con metodología publicada.

**Estado (17/12):** dataset v1.0.0 aceptado (`audited`). Los valores de las tablas siguientes son los del dataset final; la verificación página por página está en la sección «Verificación contra fuentes originales».

## Decisiones de modelado (11/12)

| ID | Decisión | Fuentes que la respaldan |
| --- | --- | --- |
| DEC-01 | La capacidad vacía (fragmentación y reserva sin uso) se valúa a precio de alquiler de mercado; la capacidad improductiva (servidores comatosos) se valúa a costo de energía | CBRE (precios publicados por kW por mes); EIA (precio de la electricidad); Microsoft Research (los costos de dimensionar capacidad son distintos y mayores que los de la energía consumida) |
| DEC-02 | Utilización = consumo promedio de TI ÷ capacidad de TI. Los MW son capacidad de TI, sin refrigeración | Uptime Institute (definición de utilización de potencia de TI); definición de carga crítica de TI; The Green Grid (PUE) |
| DEC-03 | Cadena de 5 pasos y 9 variables | Microsoft Flex; Koomey y Taylor; Uptime; EIA; PowerNap (un servidor inactivo consume cerca del 60 % de su potencia máxima) |

**Variable nueva:** relación entre consumo en reposo y consumo máximo (0,5–0,6). Corrige el % de servidores comatosos para obtener el % de consumo improductivo: consumo improductivo ≈ % de servidores comatosos × relación reposo/máximo.

## Valores actuales en data/benchmarks.json (12/12)

Estos son los valores que hoy lee el motor. Respetan las 10 variables del esquema del equipo y pasan la validación del CI. El estado sigue en *preliminary\_seed* hasta verificar cada valor página por página.

| ID | Variable | Bajo | Central | Alto | Unidad | Fuente | Confianza |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ASM-001 | pue\_air\_cooled | 1,38 | 1,54 | 1,91 | ratio | Uptime 2025; NVIDIA/Vertiv; LBNL 2024 Fig. 4.5 | Media |
| ASM-002 | pue\_liquid\_cooled | 1,10 | 1,14 | 1,18 | ratio | LBNL 2024 Fig. 4.5 (IA especializada, refrigeración líquida) | Media |
| ASM-003 | pue\_hybrid | 1,18 | 1,34 | 1,54 | ratio | Entre LBNL líquido (1,18) y Uptime aire (1,54); central NVIDIA/Vertiv híbrido | Baja |
| ASM-004 a 006 | utilization\_benchmark (aire, líquido, híbrido) | 65 | 72,5 | 80 | % | Microsoft Flex (ISCA 2021) | Media |
| ASM-007 | electricity\_cost\_kwh | 0,0851 | 0,11 | 0,1337 | USD/kWh | EIA, Tabla 5.3 | Alta |
| ASM-008 | annual\_infra\_cost\_per\_mw | 1.920.000 | 2.355.000 | 3.300.000 | USD/MW-año | CBRE (DEC-01) | Media |
| ASM-009 | recoverable\_share\_pct | 30 | 50 | 70 | % | Supuesto; evidencia indirecta Microsoft Flex | Baja |
| ASM-010 | recovery\_implementation\_cost\_per\_mw | 1.407.000 | 1.678.000 | 2.306.000 | USD/MW | DOE/LBNL: OSTI 982930 y evaluación LBNL Agency X (DEC-05), ajustado a USD 2025 con CPI-U (DEC-08) | Baja |

## Decisiones del 12/12

| ID | Decisión | Respaldo |
| --- | --- | --- |
| DEC-04 | Misma utilización de referencia (65 / 72,5 / 80 %) para los tres tipos de cooling; el efecto del cooling queda en el PUE | No hay evidencia pública de que la referencia cambie según la refrigeración |
| DEC-05 | Costo de implementación = costo instalado de medidas reales de recuperación ÷ carga de TI del data center evaluado | Bajo: USD 134.057 ÷ 0,143 MW (OSTI 982930). Central: USD 761.000 ÷ 0,616 MW (gestión de aire + CRAH, LBNL). Alto: USD 1.046.000 ÷ 0,616 MW (total de medidas, LBNL) |
| DEC-06 | El rango amplio de la pérdida (alto ≈ 7 veces el bajo) no se corrige achicando datos: se explica en ASSUMPTIONS.md y se propone Monte Carlo al motor | Cada variable cumple por separado la regla de 3,5 veces; la amplitud viene de la brecha de utilización y de combinar todos los extremos |

## Validación de orden de magnitud (primera pasada)

| Caso | Capacidad varada central | Pérdida central | Recuperación (bajo / central / alto) |
| --- | --- | --- | --- |
| 2 MW, 50 %, aire | 27,9 % | USD 1,6 M/año | 3,9 / 10,3 / 29,9 meses |
| 20 MW, 62 %, aire | 15,9 % | USD 9,1 M/año | 3,9 / 10,3 / 29,9 meses |
| 20 MW, 62 %, líquido | 13,0 % | USD 7,2 M/año | 4,1 / 10,7 / 30,8 meses |
| 100 MW, 70 %, aire | 7,9 % | USD 22,7 M/año | 3,9 / 10,3 / 29,9 meses |

Referencia externa: casos documentados por DOE/LBNL con recuperación de 1 a 3,3 años por ahorro de energía. El modelo da tiempos algo más cortos porque valora la capacidad liberada a precio de alquiler, no solo la energía; el propio DOE señala que las mejoras de flujo de aire pueden liberar capacidad varada.

**Limitaciones de ASM-010:** casos de data centers chicos (143 y 616 kW), en dólares de 2009–2015 sin ajuste por inflación, en instalaciones de gobierno y laboratorio. Por economía de escala, puede sobrestimar el costo en facilities grandes.

## PUE por tipo de cooling: actualización con LBNL 2024 (DEC-07)

El LBNL simula el PUE de los data centers de EE. UU. en 2023 (Figura 4.5, p. 46 del informe LBNL-2001637, verificada en el PDF): **1,91** en data centers chicos, **1,68** en medianos y colocation, **1,22** en hiperescala y **1,14** en data centers especializados en IA con refrigeración líquida. La Figura 4.4 (p. 45) muestra los sistemas con refrigeración líquida en torno a 1,08–1,15.

| Cooling | Bajo | Central | Alto | Cómo se construyó |
| --- | --- | --- | --- | --- |
| Aire | 1,38 | 1,54 | 1,91 | NVIDIA/Vertiv (100 % aire) / Uptime 2025 / LBNL data centers chicos |
| Líquido | 1,10 | 1,14 | 1,18 | LBNL, IA especializada (rango leído del gráfico) |
| Híbrido | 1,18 | 1,34 | 1,54 | Entre el alto líquido (LBNL) y el promedio aire (Uptime); central: caso híbrido de NVIDIA/Vertiv (1,34–1,35) |

Con estos valores, el motor ordena correctamente los tipos de cooling (20 MW, 62 %, valor central): aire 15,9 %, híbrido 13,9 %, líquido 11,9 % de capacidad varada.

**Búsqueda con DeepSeek:** se usó solo como guía. Su respuesta cita varias URL que no se pudieron verificar o que parecen inventadas (registros de Zenodo, identificadores de ScienceDirect, una URL de Statista). Además, atribuye al LBNL un rango "híbrido 1,32–1,43" que no figura en las Figuras 4.4 ni 4.5. Ninguno de esos datos se cargó en el dataset.

## Ajuste por inflación del costo de implementación (DEC-08)

Los costos de los casos DOE/LBNL están en dólares de 2009 y 2015. Se llevaron a dólares de 2025 con el índice de precios al consumidor de EE. UU. (CPI-U, Bureau of Labor Statistics): valor 2025 = valor original × CPI 2025 ÷ CPI del año del dato.

| Año | CPI-U promedio anual | Factor a 2025 |
| --- | --- | --- |
| 2009 | 214,537 | 1,50 |
| 2015 | 237,017 | 1,36 |
| 2025 | 321,943 (promedio de 11 meses: octubre 2025 sin dato) | — |

| Escenario | Original (USD/MW) | Ajustado (USD 2025/MW) |
| --- | --- | --- |
| Bajo (OSTI 982930, 2009) | 937.000 | 1.407.000 |
| Central (LBNL Agency X, 2015) | 1.235.000 | 1.678.000 |
| Alto (LBNL Agency X, 2015) | 1.698.000 | 2.306.000 |

Con estos valores, el tiempo de recuperación (20 MW, 62 %, aire) pasa de unos 4 / 10 / 30 meses a **5,9 / 14,0 / 40,7 meses**. El escenario alto (unos 3,4 años) queda en el rango de 1 a 3,3 años de los casos documentados por el DOE.

**Limitaciones:** el CPI-U mide la inflación general, y la construcción de data centers se encareció más rápido (según JLL, un 7 % anual compuesto entre 2020 y 2025), así que el ajuste puede quedarse corto. En sentido contrario, por economía de escala, el costo por MW probablemente sea menor en facilities grandes que en los casos de 143 y 616 kW.

## 1. PUE por tipo de cooling

| Cooling | Bajo | Central | Alto | Fuente | Confianza |
| --- | --- | --- | --- | --- | --- |
| Aire | 1,38 | 1,54 | 1,91 | Bajo: estudio NVIDIA/Vertiv (ASME), instalación modelada 100 % aire. Central: Uptime 2025 (promedio global, sin cambios por sexto año). Alto: LBNL 2016 (data centers tradicionales entre 1,6 y 2,35) | Media-alta |
| Líquido | 1,10 | 1,14 | 1,18 | Sin fuente sólida; registrar como supuesto del equipo | Baja |
| Híbrido | 1,18 | 1,34 | 1,54 | Supuesto del equipo, entre aire y líquido | Baja |

**Notas**

- El ejemplo ASM-001 del plan usa 1,45 / 1,58 / 1,75 con fuente "Uptime 2024". El promedio real de Uptime 2024 fue 1,56: ajustar o justificar.
- En el estudio NVIDIA/Vertiv, enfriar con líquido la mayor parte de la carga bajó el PUE solo de 1,38 a 1,34. Los autores advierten que el PUE no sirve para comparar líquido y aire, porque el líquido cambia tanto el numerador como el denominador, y proponen la métrica TUE.
- Google reportó un PUE de flota de 1,09 (2024 y 2025) y Meta, 1,08 (2022–2024). Son flotas hiperescala con cooling mixto: sirven como piso de eficiencia, no como benchmark de refrigeración líquida.

## 2. Componentes de la stranded capacity

| Componente | Bajo | Central | Alto | Fuente | Confianza | Limitación |
| --- | --- | --- | --- | --- | --- | --- |
| Varada por fragmentación (física) | 5 % | 7,5 % (punto medio, supuesto) | 10 % | Microsoft, paper Flex (ISCA 2021): todas las políticas evaluadas dejan menos del 10 % de la potencia provisionada varada; con Flex, menos del 5 % | Alta | Hiperescala muy optimizada; enterprise y colocation probablemente más alto |
| Reservada sin uso (operativa) | 20 % | 27,5 % (= 100 % − utilización de referencia central 72,5 %) | 40 % | Microsoft Flex: picos del 65–80 % de la potencia provisionada sin reserva. Google (Fan et al., ISCA 2007): margen estimado de 40 % | Media | Google 2007 es antiguo: usar como valor alto o histórico |
| Reservada sin uso en colocation | — | — | más de 40 % | Bisnow: los clientes usan menos del 60 % de la capacidad alquilada, según expertos | Baja | Opinión de expertos, no un estudio |
| Servidores improductivos (comatosos) | 20 % | 25 % | 30 % | Koomey y Taylor (Stanford / Anthesis): 30 % de casi 4.000 servidores sin actividad en 6 meses o más. Uptime: entre 20 % y 30 % | Media | Datos de 2015 y 2017 |

## 3. Valor económico por MW

**Precio de mercado de la capacidad (colocation, CBRE)**

|  | $/kW/mes | USD/MW-año | Referencia |
| --- | --- | --- | --- |
| Bajo | 160 | 1.920.000 | Northern Virginia, más de 10 MW (H1 2026) |
| Central | 196,25 | 2.355.000 | Promedio récord, 250–500 kW (H2 2025) |
| Alto | 275 | 3.300.000 | Silicon Valley, límite superior (H1 2026) |

Cálculo: precio × 1.000 kW × 12 meses.

> El ejemplo de respuesta del plan usa unos $1,2 M por MW-año, por debajo del mercado actual. Decisión DEC-01 (11/12): la capacidad vacía se valúa a alquiler de mercado y la improductiva a costo de energía.

**Costo de construcción (facilities propios)**

| Fuente | Valor | Alcance |
| --- | --- | --- |
| JLL | $10,7 M/MW (2025); $11,3 M/MW (pronóstico 2026) | Solo estructura del edificio (shell and core), global |
| Cushman & Wakefield | $8,9 M a $23,3 M/MW | Costo total, proyecto nuevo, EE. UU. y Canadá |
| CBRE | $14 M a $16 M/MW | Construcciones de alta densidad más exigentes |
| JLL | +10 % | Sobrecosto de facilities con refrigeración líquida |

**Precio de la electricidad (EIA, centavos por kWh)**

| Año | Comercial | Industrial |
| --- | --- | --- |
| 2025 (total anual) | 13,37 | 8,51 |

Valor final: bajo 8,51 / central 11 / alto 13,37. El central es un supuesto del equipo (punto medio). Se descartaron los valores parciales de 2026 porque la tabla solo llega a septiembre.

## Verificación contra fuentes originales (16/12)

Revisión doble e independiente (Cami y Emmanuel). Resultado: 20 de 25 valores verificados con página y cita; ASM-005 y ASM-006 usan el valor verificado de ASM-004 por decisión del equipo (DEC-04); 3 valores son supuestos del equipo declarados (ASM-004 central, ASM-007 central y ASM-009).

| ASM | Valor | Dónde se verificó |
| --- | --- | --- |
| ASM-001 | 1,38 / 1,54 / 1,91 | Vertiv (Study 1, 100 % aire); Uptime 2025, p. 7 (promedio ponderado, n = 681); LBNL 2024, Figura 4.5, p. 46 |
| ASM-002 | 1,10 / 1,14 / 1,18 | LBNL 2024, Figuras 4.4 (p. 45) y 4.5 (p. 46). Bajo y alto son lecturas aproximadas del gráfico (±0,01) |
| ASM-003 | 1,18 / 1,34 / 1,54 | LBNL 2024, Figura 4.4; Vertiv (Study 4, 74,9 % líquido); Uptime 2025, p. 7 |
| ASM-004 a 006 | 65 / 72,5 / 80 % | Microsoft Flex (ISCA 2021), p. 4: picos de 65 % a 80 % de la potencia no reservada. El central es el punto medio |
| ASM-007 | 0,0851 / 0,11 / 0,1337 USD/kWh | EIA, Tabla 5.3, Annual Totals 2025 (industrial y comercial). El central es el punto medio |
| ASM-008 | 160 / 196,25 / 275 USD/kW/mes | CBRE H1 2026, Chapter 6 (Northern Virginia) y Chapter 8 (Silicon Valley), Figure 5; CBRE H2 2025, Figure 3 |
| ASM-010 | 1.407.000 / 1.678.000 / 2.306.000 USD/MW | OSTI 982930, Abstract y p. impresa 6 (143 kW); LBNL Agency X, Tables 1, 3 y 9 (616 kW) |
| DEC-08 | CPI-U 214,537 / 237,017 / 321,943 | BLS: promedios anuales 2009 y 2015; 2025 = promedio de 11 meses (octubre sin dato) |

**Limitaciones que surgieron de la verificación:** la utilización de referencia son picos, y Flex (p. 4) informa que de noche y los fines de semana es 15–19 % menor, así que el modelo puede sobrestimar la capacidad varada; algunos PUE se leyeron de gráficos; los costos de implementación vienen de data centers chicos; ASM-008 mezcla datos de H2 2025 y H1 2026.

## 4. Contexto y validación de orden de magnitud

Estos datos sirven para la validación del 16/12, no como parámetros del modelo.

| Dato | Valor | Fuente |
| --- | --- | --- |
| Consumo de data centers de EE. UU. | 58 TWh (2014), 176 TWh (2023), 325–580 TWh proyectado (2028) | LBNL 2024 |
| Consumo global proyectado | Unos 945 TWh en 2030 | IEA, Energy and AI |
| Densidad promedio por rack | 7,6 kW (2025); 7,8 kW (2026) | Uptime Institute |
| PUE de hiperescaladores | Google 1,09; Meta 1,08 | Informes ambientales de cada empresa |

## 5. Huecos sin fuente y datos a no usar

| Variable | Situación | Propuesta |
| --- | --- | --- |
| Benchmark de utilización (KPI "tu utilización vs. industria") | El 78 % del ejemplo del plan no tiene fuente | Usar 65–80 % (Microsoft) como referencia hiperescala y "menos de 60 %" (colocation) con confianza baja |
| PUE con refrigeración líquida | Sin fuente sólida | Supuesto del equipo |
| Fracción recuperable | Sin fuente | Supuesto del equipo |
| Tiempo de recuperación | Sin fuente | Supuesto del equipo |

**Dato a no usar todavía:** un blog de un proveedor atribuye al LBNL que entre el 30 % y el 50 % de la potencia instalada en EE. UU. está sin usar. No apareció en el informe original. Buscarla en el PDF del LBNL; si no está, descartarla.

**Próximos pasos**

- [ ] Verificar cada valor en el PDF original y anotar la página.
- [ ] Decidir qué representa el costo de un MW varado (alquiler, construcción o energía).
- [ ] Registrar los supuestos del equipo para los huecos.
- [ ] Cargar los valores verificados en `data/benchmarks.json` v0.1.

## Fuentes

- [Uptime Institute — Global Data Center Survey 2025](https://datacenter.uptimeinstitute.com/rs/711-RIA-145/images/2025.Annual.Survey.Report.pdf?version=0)
- [Uptime Institute — Global Data Center Survey 2026](https://datacenter.uptimeinstitute.com/rs/711-RIA-145/images/UptimeInstitute.GlobalDataCenterSurvey.2026.pdf?version=0)
- [LBNL — 2024 United States Data Center Energy Usage Report](https://eta-publications.lbl.gov/sites/default/files/2024-12/us_data_center_energy_usage_report_lbnl-2001637.pdf)
- [LBNL — United States Data Center Energy Usage Report: 2025 Update](https://www.energy.gov/documents/united-states-data-center-energy-usage-report-2025-update)
- [IEA — Energy and AI](https://www.iea.org/reports/energy-and-ai/executive-summary)
- [EIA — Electric Power Monthly, Tabla 5.3](https://www.eia.gov/electricity/monthly/epm_table_grapher.php?6=0&t=epmt_5_03)
- [Microsoft Research — Flex: High-Availability Datacenters With Zero Reserved Power (ISCA 2021)](https://www.microsoft.com/en-us/research/wp-content/uploads/2021/04/FlexMA-DCs-ISCA21.pdf)
- [Google — Fan, Weber y Barroso, Power Provisioning for a Warehouse-sized Computer (ISCA 2007)](https://www.barroso.org/publications/PowerProvisioning.pdf)
- [Anthesis / Koomey y Taylor — Comatose servers](https://info.anthesisgroup.com/30-of-servers-are-sitting-comatose)
- [Vertiv / NVIDIA — PUE al introducir refrigeración líquida](https://www.vertiv.com/en-us/about/news-and-events/articles/blog-posts/quantifying-data-center-pue-when-introducing-liquid-cooling/)
- [CBRE — North America Data Center Trends H2 2025](https://www.cbre.co.uk/insights/books/north-america-data-center-trends-h2-2025)
- [CBRE — North America Data Center Trends H1 2026](https://www.cbre.com/insights/books/north-america-data-center-trends-h1-2026)
- [JLL — 2026 Global Data Center Market Outlook](https://www.jll.com/en-us/insights/market-outlook/data-center-outlook.html)
- [Cushman & Wakefield — 2026 Data Center Development Cost Guide (resumen)](https://www.credaily.com/briefs/data-center-construction-costs-jump-21-since-2024/)
- [Google — Eficiencia de data centers (PUE)](https://www.datacenters.google/efficiency)
- [Bisnow — Capacidad alquilada sin usar en colocation](https://www.bisnow.com/news/national/data-center/absolutely-ridiculous-data-center-are-scrambling-for-new-power-as-existing-capacity-goes-to-waste-119804)
- [LBNL — Data Center Energy Efficiency Assessment, Agency X (2015)](https://datacenters.lbl.gov/sites/default/files/Example_DC_EE_Assessment.pdf)
- [OSTI 982930 — Wireless Sensor Network and Control for Datacenter Cooling Best Practices (LBNL / DOE)](https://www.osti.gov/servlets/purl/982930)
- [DOE FEMP — Energy Efficiency Opportunities in Federal High Performance Computing Data Centers](https://www.energy.gov/femp/articles/energy-efficiency-opportunities-federal-high-performance-computing-data-centers)
- [DOE FEMP — Air flow retrofit case study bulletin](https://www1.eere.energy.gov/femp/pdfs/air_flow.pdf)
- [BPA — Server Room Airflow Management Case Study](https://www.bpa.gov/-/media/Aep/energy-efficiency/emerging-technologies/ET-Documents/Server-Room-CaseStudy-v3.pdf)
- [Uptime Institute Intelligence — IT power utilization](https://intelligence.uptimeinstitute.com/pdf-download/node/154771)
- [PowerNap: Eliminating Server Idle Power (ASPLOS 2009)](https://dx.doi.org/10.1145/1508284.1508269)
- [LBNL — 2024 United States Data Center Energy Usage Report (LBNL-2001637), Figuras 4.4 y 4.5](https://eta-publications.lbl.gov/sites/default/files/2024-12/us_data_center_energy_usage_report_lbnl-2001637.pdf)
- [BLS — Consumer Price Index (CPI-U)](https://www.bls.gov/cpi/); serie histórica en [FRED, CUUS0000SA0](https://fred.stlouisfed.org/data/CUUS0000SA0)
