# 🌿 Yuyay — Guía Maestra de Preguntas y Respuestas (Q&A) para Pitch y Comité de Inversión

Esta guía está diseñada para responder con precisión quirúrgica cualquier pregunta del profesor, jurado o inversionistas sobre **1) Producto y Tecnología**, **2) Finanzas y Unit Economics**, **3) Tamaño de Mercado y Go-To-Market**, y **4) Riesgos, Regulación y Competencia**. Todas las cifras coinciden al 100% con el **Investment Memo Final (29 págs.)** y el **Pitch Deck Final (17 slides)**.

---

## PARTE 1: PRODUCTO, FLUJO OPERATIVO Y TECNOLOGÍA ("¿Cómo funciona realmente?")

### P1. ¿Cómo funciona el producto paso a paso desde que el hijo se registra?
**Respuesta:**
El flujo tiene **4 momentos clave** y cero fricción para el adulto mayor:
1. **Alta web por el hijo (Día 0, ~10 minutos):** El hijo entra a la web, paga la suscripción de S/ 61 (US$ 18), registra el nombre y celular de su papá o mamá, sus enfermedades crónicas (ej. hipertensión, diabetes), las medicinas con su dosis y la hora elegida para la llamada (ej. 08:30 AM). Además, declara contar con autorización de su familiar y le avisa que Yuyay lo llamará.
2. **Primera llamada de inducción y consentimiento (Ley N.° 29733):** Antes de iniciar la rutina, el agente de voz llama al adulto mayor, se presenta en nombre de su hijo/a, le explica de forma sencilla que lo llamará cada día para acompañarlo con sus pastillas y le pide su **consentimiento verbal expreso**. El audio y la confirmación quedan guardados en la base de datos (`consentVerbal`, `consentDate`, `consentAudioUrl`). Si no acepta, el servicio no procesa datos de salud.
3. **Llamada diaria de supervisión (ej. 08:30 AM) y protocolo de reintentos (+15 y +30 min):**
   * A la hora programada, nuestro scheduler autónomo (que corre cada 60 segundos en zona horaria `America/Lima`) dispara la llamada telefónica convencional (PSTN) al celular o teléfono fijo del adulto mayor.
   * No es una grabación ni un menú de "marque 1": es una conversación natural en español peruano. Lo saluda por su nombre, le pregunta cómo amaneció, confirma pastilla por pastilla (ej. *"Don Carlos, con el desayuno le toca su Losartán de 50 mg y su Metformina de 850 mg, ¿ya las tomó?"*) e indaga si tiene alguna molestia.
   * **Si no contesta:** El sistema cuelga antes del buzón de voz y reprograma automáticamente **hasta 2 reintentos** (a los **15 minutos** y a los **30 minutos**). Si tras el **3.er intento** no hay respuesta, envía una alerta inmediata por WhatsApp al hijo informando que su familiar no pudo ser ubicado.
4. **Cierre del ciclo en WhatsApp (Alertas inmediatas + Reporte Nocturno a las 20:30):**
   * **Si todo está bien:** A las **20:30 hrs**, el hijo recibe en su WhatsApp el reporte consolidado del día: qué medicinas tomó y a qué hora, cómo estuvo de ánimo, si reportó algún síntoma menor y que no hubo alarmas.
   * **Si hay señal de alarma (Red Flag):** Si durante la llamada el adulto mayor menciona **dolor u opresión en el pecho, falta de aire, mareo intenso, caída reciente, visión borrosa o desorientación**, el agente corta la rutina normal, le pide que tome asiento o pida ayuda, recomienda comunicarse con el **SAMU (106)** y en ese mismo segundo dispara una **alerta urgente al WhatsApp del hijo** con el motivo exacto y el extracto de lo que dijo su padre.

---

### P2. ¿Qué pasa exactamente "bajo el capó" cuando termina una llamada? ¿Cómo sabe la IA qué tomó?
**Respuesta:**
1. **Antes de marcar (Micro-contexto <150 tokens):** El backend en Node.js/TypeScript consulta PostgreSQL (Supabase) y construye un micro-contexto clínico (`buildMicroContextForCall`) que contiene **únicamente** el nombre del adulto mayor, las medicinas activas de ese horario, sus condiciones base y su último estado de ánimo. Enviar menos de 150 tokens en lugar de todo el historial reduce la latencia de voz y baja el costo de tokens en más de 60%.
2. **Durante la llamada:** El audio del adulto mayor se transcribe en tiempo real con **Deepgram Nova-2** en español, el modelo conversacional responde con latencia sub-segundo y la voz se sintetiza con tono cálido (**Cartesia Sonic** / **Vapi** en el prototipo validado).
3. **Al colgar (Webhook post-llamada):** El proveedor de voz envía un webhook (`POST /api/yuyay/voice-webhook`) a nuestro servidor en **Railway** con la transcripción, duración en segundos y URL del audio.
4. **Extracción clínica estructurada:** Nuestro motor pasa la transcripción por **Gemini Flash** con temperatura `0.1` y salida forzada a JSON (`responseMimeType: 'application/json'`), extrayendo 5 campos estructurados:
   * `medsConfirmed`: lista de fármacos (`taken: true/false` y `reason` si no lo tomó).
   * `mood`: estado anímico en 3 a 5 palabras.
   * `symptoms`: molestias físicas mencionadas.
   * `hasRedFlag` (`true/false`) y `redFlagReason`.
   * Todo se guarda en la tabla `CallLog` de Supabase y si `hasRedFlag === true`, se invoca de inmediato la API oficial de **Meta WhatsApp Business**.

---

### P3. Ustedes mencionan Vapi y también Plivo + LiveKit + Cartesia. ¿Cuál están usando hoy y por qué?
**Respuesta:**
* **Para validar rápido el prototipo funcional (MVP actual):** Usamos **Vapi** conectado a nuestro backend en Railway y Supabase, porque nos permitió validar la experiencia conversacional de punta a punta en días sin construir la infraestructura de telefonía desde cero. Con ese prototipo hicimos la prueba real en noviembre de 2026 (<2 minutos, 5 de 5 datos extraídos perfectamente).
* **Para la operación comercial y escalamiento:** El código de nuestro backend (`dispatchOutboundCall`) ya soporta **Plivo SIP** para terminación telefónica directa a celulares peruanos (+51) junto con **LiveKit** (orquestación WebSockets), **Deepgram Nova-2** (STT), **Gemini Flash** (LLM) y **Cartesia** (TTS).
* **¿Por qué desacoplamos los proveedores?** Porque un intermediario todo-en-uno cobra un margen adicional por minuto, mientras que integrando Plivo + LiveKit + Deepgram + Gemini + Cartesia con precios públicos logramos nuestra tarifa de **US$ 0,0774 por minuto (~US$ 0,08/min)**, lo que nos asegura el **49% de margen de contribución**. Además, todos los componentes son reemplazables: si mañana sale un TTS mejor o más barato, lo cambiamos en una línea sin tocar la lógica clínica.

---

### P4. ¿Qué pasa si el adulto mayor miente y dice "sí ya la tomé" solo para colgar rápido?
**Respuesta:**
1. **Cómo pregunta el agente:** El guion conversacional no hace una pregunta cerrada de policía (*"¿Ya tomó sus pastillas?"*), sino que acompaña el momento de la toma: *"Don Carlos, le llamo para acompañarlo con su Losartán del desayuno, ¿ya lo tiene a la mano con su vaso de agua?"*. En las entrevistas aprendimos que el principal motivo de no adherencia **no es rebeldía, sino olvido involuntario** (estudio de Chang et al., 2021). Cuando le recuerdas en el momento exacto con amabilidad, la persona la toma.
2. **Detección de evasivas:** Si el adulto mayor dice *"ahorita más tarde la tomo"*, Gemini no la marca como `taken: true`, sino como `taken: false, reason: "Indicó que la tomará más tarde"`, y eso aparece transparente en el reporte nocturno del hijo.
3. **Anti-ICP claro:** Si un adulto mayor tiene deterioro cognitivo severo (demencia avanzada/Alzheimer) y no puede responder con confiabilidad, está explícitamente en nuestro **Anti-ICP** (Sección 3.6): Yuyay es para adultos mayores autovalentes o semidependientes que olvidan tomas, no reemplaza a una enfermera presencial en casos de demencia avanzada.

---

### P5. ¿Qué pasa si el adulto mayor toma pastillas 2 o 3 veces al día (mañana, tarde y noche)?
**Respuesta:**
* **Técnicamente:** El backend ya lo soporta hoy sin cambiar una sola línea de código. El campo `preferredCallTimes` en la base de datos es un arreglo (`["08:30"]` o `["08:30", "14:00", "20:00"]`) y tenemos el endpoint `PATCH /api/yuyay/preferences/:elderlyId` que agenda automáticamente 1, 2 o 3 llamadas diarias.
* **Comercial y financieramente:**
  * Muchos pacientes crónicos toman sus 2 o 3 pastillas juntas en un mismo momento del día (por ejemplo, Losartán y Metformina con el desayuno): **en una sola llamada diaria de 2,6 minutos confirmamos todas las pastillas de ese horario**.
  * Si el tratamiento exige llamadas en **horarios separados** (ej. mañana y noche), esas llamadas adicionales consumen minutos extra de la **bolsa de minutos y se cubren con la recarga prepagada**.
  * Como mostramos en la **Sección 6.2 (pág. 11)** del informe: si el 30% de las familias necesitara una segunda llamada diaria y nosotros la regaláramos dentro de los US$ 18, el costo promedio de voz subiría en **US$ 1,81** y el margen bajaría de **49% (US$ 7,46)** a **37% (US$ 5,65)**. Por eso el plan base de US$ 18 incluye 1 llamada diaria (~78 min/mes) y las llamadas adicionales se pagan vía recarga, protegiendo siempre el margen del 49%.

---

### P6. ¿Por qué el reporte se envía a las 20:30 y no inmediatamente después de la llamada de la mañana?
**Respuesta:**
Porque separamos **rutina** de **emergencia** para no generar fatiga de notificaciones en el hijo:
* **Si hay una emergencia o el papá no contesta tras 3 intentos:** El aviso es **inmediato** (en tiempo real) para que el hijo actúe.
* **Si todo salió bien:** El hijo está trabajando durante el día. Recibir un resumen estructurado todos los días a una hora fija (**20:30 hrs**, cuando ya terminó su jornada laboral) crea un ritual de tranquilidad mental y además permite consolidar en **un solo mensaje de WhatsApp** todas las tomas si el adulto mayor tuvo más de una llamada en el día (cuidando también el costo de mensajería de Meta).

---

## PARTE 2: FINANZAS, UNIT ECONOMICS Y MODELO A 36 MESES ("Explícame tus números al centavo")

### P7. Explícame paso a paso la Economía Unitaria: ¿cómo llegan a US$ 7,46 y 49% de margen?
**Respuesta (Anexo A, pág. 26 y Slide 16):**
Partimos de nuestro precio único de lista de **S/ 61 al mes** (con IGV incluido), que al tipo de cambio de **S/ 3,40** equivale a **US$ 18,00**:

1. **Precio cobrado al hijo:** **US$ 18,00** (S/ 61,00).
2. **Menos IGV (18% en Perú):** Dividimos `US$ 18,00 ÷ 1,18 = US$ 15,25` de **Ingreso Neto**, por lo que **US$ 2,75** se van a SUNAT como IGV. *(Muchos proyectos olvidan descontar el IGV; nosotros calculamos todo nuestro margen sobre el ingreso neto real de US$ 15,25).*
3. **Menos Costo de Voz e IA (–US$ 6,04):**
   * 30 llamadas contestadas al mes × **2,6 minutos** promedio por llamada = **78 minutos al mes**.
   * A nuestro costo integrado de **US$ 0,0774 por minuto** (Plivo + LiveKit + Deepgram + Cartesia + Gemini), `78 × 0,0774 =` **US$ 6,04**.
4. **Menos WhatsApp Business API (–US$ 0,90):**
   * Usamos la tarifa oficial de Meta para mensajes de **utilidad (Utility)** en el Perú: **US$ 0,024 por mensaje**.
   * Calculamos **37 mensajes al mes** por familia (30 reportes nocturnos diarios + ~7 mensajes de alertas o confirmaciones): `37 × 0,024 =` **US$ 0,888 ≈ US$ 0,90**.
   * *Con esto obtenemos un **Margen Bruto antes de pasarela del 54%** (`(15,25 - 6,04 - 0,90) / 15,25 = 54,5%`).*
5. **Menos Pasarela de Pago (–US$ 0,85):**
   * Las pasarelas locales (Culqi / Niubiz / Mercado Pago) cobran ~**4% + IGV** sobre el monto bruto cobrado (`US$ 18,00 × 4% × 1,18 = 0,72 × 1,18 =` **US$ 0,8496 ≈ US$ 0,85**).
6. **Margen de Contribución final:**
   * `US$ 15,25 (ingreso neto) − US$ 6,04 (voz) − US$ 0,90 (WhatsApp) − US$ 0,85 (pasarela) =` **US$ 7,46 libres por familia al mes**.
   * Dividido sobre el ingreso neto (`US$ 7,46 ÷ US$ 15,25`), nos da exactamente **48,9% ≈ 49% de margen de contribución**.

---

### P8. ¿Qué pasa si los adultos mayores se quedan conversando más tiempo y la llamada dura más de 2,6 minutos?
**Respuesta (Análisis de sensibilidad, págs. 11 y 26):**
La duración de la llamada es nuestra variable más sensible y por eso la estresamos:
* En nuestra prueba real en vivo, una llamada completa confirmando dos medicamentos (Losartán y Metformina), estado de ánimo y un síntoma (dolor de cintura) duró **menos de 2 minutos**. Por eso **2,6 minutos** ya incluye un colchón saludable.
* **Escenario de estrés (3,2 minutos promedio):** Si la duración promedio subiera un 23%, de **2,6 a 3,2 minutos**, el consumo mensual pasaría de 78 a **96 minutos** (`30 × 3,2`).
* A `US$ 0,0774/min`, el costo de voz pasaría de **US$ 6,04 a US$ 7,43** (+US$ 1,39).
* El margen de contribución quedaría en `15,25 − 7,43 − 0,90 − 0,85 =` **US$ 6,07 por familia**, lo que equivale a **39,8% (~40%) de margen de contribución**. Es decir, incluso con llamadas de 3,2 minutos todos los días del mes, el negocio sigue dejando ~40% de margen neto.
* Además, tenemos dos candados operativos: el prompt del agente inicia una despedida cálida una vez confirmadas las pastillas, y la bolsa de minutos tiene un tope por llamada para evitar llamadas infinitas.

---

### P9. ¿Cuánto cuestan los intentos de llamada cuando el adulto mayor NO contesta? ¿Eso no se come el margen?
**Respuesta:**
* En telefonía SIP (Plivo), **mientras el teléfono solo timbra (ringing) y nadie descuelga, la operadora no cobra minutos de voz**.
* El único riesgo en llamadas no contestadas es que entre la contestadora/buzón de voz de Claro, Movistar, Entel o Bitel y la IA empiece a hablarle al buzón.
* Para evitarlo, nuestro código activa **Answering Machine Detection (AMD)** (`machine_detection: 'hangup'`): si detecta el tono o saludo de buzón de voz, corta en los primeros segundos.
* Como indicamos con total transparencia en la **pág. 11 y Anexo A (pág. 26)**, ese costo marginal de segundos de buzón en intentos fallidos se medirá de forma exacta desde el Mes 1 de operación en Lima. Incluso si representara 5 a 8 minutos adicionales al mes (~US$ 0,40–0,60), el margen seguiría por encima del 45%.

---

### P10. ¿Cómo calculan el LTV, el CAC y la relación LTV/CAC de 4,1x? ¿Y si incluimos el sueldo de ustedes?
**Respuesta (Sección 6.3, págs. 11–12):**
1. **Churn mensual estimado (6%):** La mediana de cancelación para SaaS en Latinoamérica es ~3% mensual, pero como Yuyay es un servicio B2C de consumo y además tiene bajas naturales inevitables (hospitalización prolongada, mudanza a residencia o fallecimiento del adulto mayor), usamos el doble: **6% mensual**.
2. **Vida media del cliente:** `1 ÷ 0,06 =` **16,67 meses (~17 meses)**.
3. **LTV (calculado sobre margen de contribución, no sobre ingreso bruto):**
   * `US$ 7,46 de margen mensual ÷ 0,06 (o × 16,67 meses) =` **US$ 124,33 (~US$ 124)**.
4. **CAC Objetivo Año 1 (US$ 30):**
   * Apoyado en venta directa, contenido orgánico en TikTok/Instagram/Facebook, referidos familiares y médicos aliados.
   * **Relación LTV / CAC directa:** `US$ 124 ÷ US$ 30 =` **4,1x** (por encima del benchmark de 3,0x que exige el venture capital).
   * **Payback (recuperación del CAC):** `US$ 30 ÷ US$ 7,46 =` **4,02 meses (4 meses)**.
5. **¿Qué pasa si imputamos el tiempo de venta de los fundadores al CAC? (Transparencia financiera, pág. 12):**
   * En el Año 1 los dos fundadores tienen una asignación total de US$ 2.000/mes en costos fijos. Si imputáramos la mitad de esa asignación (US$ 1.000/mes = US$ 12.000/año) directamente al CAC de las ~700 altas del primer año (~US$ 17 extra por familia), el **CAC "fully-loaded" subiría a ~US$ 47** y la relación **LTV/CAC sería de 2,6x**.
6. **¿Cuál es nuestro límite de alerta (umbral crítico)?**
   * Si el churn subiera de 6% a **10% mensual** (permanencia de 10 meses), el LTV bajaría a **US$ 75**, y para sostener un LTV/CAC de 3,0x nuestro CAC máximo permitido sería de **US$ 25**. Ese es el termómetro que vigilaremos desde la primera cohorte.

---

### P11. ¿Cuántas familias necesitan para cubrir costos (Punto de Equilibrio) y cuánto dinero necesitan levantar?
**Respuesta (Secciones 6.4 y 14, págs. 12, 24–25):**
Hay dos niveles de punto de equilibrio muy claros:
1. **Punto de equilibrio de infraestructura (Bootstrap / Sin sueldos):**
   * Hoy nuestros servidores (Railway + Supabase) cuestan **US$ 40/mes** → se cubren con **6 familias pagando** (`6 × US$ 7,46 = US$ 44,76`).
   * Al escalar la base de datos y servidores en producción comercial suben a **US$ 70/mes** → se cubren con **10 familias pagando** (`10 × US$ 7,46 = US$ 74,60`).
   * Con 50 familias del piloto, el proyecto ya genera **~US$ 333 libres al mes** después de servidores (`50 × 7,46 − 40 = US$ 333`).
   * Esto significa que **si no levantamos capital externo, la empresa no muere**: puede operar con US$ 70/mes de costo fijo y crecer al ritmo de su propio flujo de caja.
2. **Punto de equilibrio corporativo (Con dedicación Full-Time y equipo en el Modelo Financiero a 36 meses):**
   * Si activamos financiamiento desde el Mes 1 (diciembre 2026) para dedicarnos a tiempo completo:
     * **Costos fijos Año 1 = US$ 2.670/mes** (`US$ 2.000` asignación para ambos fundadores + `US$ 300` asesor médico + `US$ 150` herramientas + `US$ 150` contabilidad/legal + `US$ 70` servidores) = **US$ 32.040 al año**.
     * **Costos fijos Año 2 = US$ 7.500/mes** (se suman 1 desarrollador y 1 persona de soporte al cliente) = **US$ 90.000 al año**.
     * **Costos fijos Año 3 = US$ 14.200/mes** (se suman un 2.° desarrollador, una 2.ª persona de soporte y 1 responsable de growth) = **US$ 170.400 al año**.
   * Con esa estructura y el gasto de adquisición (CAC subiendo de US$ 30 en Año 1 a US$ 35 en Año 2 y US$ 40 en Año 3 a medida que se agotan canales orgánicos):
     * **Cierre Año 1 (600 familias):** Ingreso neto `US$ 35.985`, Margen de contribución `US$ 17.603`, Gasto CAC `–US$ 21.167`, Costos fijos `–US$ 32.040`, **EBITDA `–US$ 35.604`** (burn promedio de ~US$ 3.000/mes), **ARR al cierre: `US$ 109.800`**.
     * **Cierre Año 2 (3.500 familias):** Ingreso neto `US$ 323.574`, Margen `US$ 158.286`, Gasto CAC `–US$ 139.968`, Costos fijos `–US$ 90.000`, **EBITDA `–US$ 71.682`**, **ARR al cierre: `US$ 640.500`**.
     * **Cierre Año 3 (10.000 familias - Escenario Base):** Ingreso neto `US$ 1.183.334`, Margen `US$ 578.864`, Gasto CAC `–US$ 430.630`, Costos fijos `–US$ 170.400`, **EBITDA anual `–US$ 22.166`**, pero **el EBITDA mensual ya se vuelve positivo en el Mes 33 (agosto de 2029)** con un **ARR al cierre de `US$ 1.830.000`**.
   * **Necesidad máxima de caja (valle de caja acumulada):** **~US$ 140.000** antes de llegar al punto de equilibrio en el mes 33 (o **US$ 117.107** en el escenario optimista donde el equilibrio llega en el **Mes 28**).
   * **Candado financiero anti-quiebra:** Las contrataciones de los Años 2 y 3 están **condicionadas a superar las 1.000 familias pagando**. Si el crecimiento es más lento (escenario pesimista), congelamos los costos fijos en el nivel del Año 1 (`US$ 2.670/mes`) o modo bootstrap (`US$ 70/mes`).

---

### P12. ¿Por qué dicen que validar o descartar el negocio cuesta menos de US$ 10.000 en 3 meses?
**Respuesta (Sección 10.3, pág. 18):**
Porque en los primeros 3 meses de operación en Lima (diciembre 2026 a febrero 2027) solo necesitamos:
* **3 meses de costos fijos del Año 1:** `3 × US$ 2.670 =` **~US$ 8.010**.
* **Adquisición de las primeras ~60 familias pagando** a un CAC de US$ 30: `60 × US$ 30 =` **US$ 1.800**.
* **Total: ~US$ 9.810 (cerca de US$ 10.000).**
Con menos de US$ 10.000 y en 90 días sabremos con datos reales de cohortes si se cumplen las 3 hipótesis madre: **1) que el hijo pague y renueve US$ 18/mes, 2) que el adulto mayor conteste ≥80% de las llamadas, y 3) que el churn sea ≤6% con CAC ≤US$ 30**.

---

## PARTE 3: TAMAÑO DE MERCADO, PRICING Y GO-TO-MARKET

### P13. ¿Cómo calcularon el TAM, el SAM, el Mercado Servible en Lima y el SOM?
**Respuesta (Sección 5, págs. 8–10 y Anexo B, pág. 26):**
Seguimos la metodología de **Sequoia Capital**, usando para todos los niveles de facturación nuestro **ingreso neto anual sin IGV: `US$ 15,25 × 12 = US$ 183 al año por familia`**:
1. **TAM (Mundo — Costo del problema, Top-Down): `US$ 269 mil millones / año`**
   * Es el costo global anual en hospitalizaciones y complicaciones evitables por no adherencia a medicamentos en 186 países (IMS Institute for Healthcare Informatics, 2012). Lo usamos como referencia de la magnitud económica del problema, no como facturación directa.
2. **SAM (Latinoamérica — Techo regional, Bottom-Up): `US$ 7.740 millones / año`**
   * América Latina tiene **92 millones** de adultos de 60 años o más (CEPAL y OPS, 2023).
   * Con la prevalencia científica de multimorbilidad (2 o más enfermedades crónicas) de **46%** (meta-análisis de Zhu et al., 2025 en 729.043 personas), son **42,3 millones** de adultos mayores.
   * `42,3 millones × US$ 183/año =` **US$ 7.740 millones**. Se limita a LatAm porque el producto funciona sin cambios de canal (WhatsApp dominante) ni de cultura familiar.
3. **Mercado Servible de Entrada (Lima Metropolitana, NSE B y C — Bottom-Up puro): `US$ 82 millones / año`**
   * Aplicamos los filtros estrictos de nuestro ICP sobre Lima Metropolitana:
     * **3,2 millones** de hogares en Lima Metropolitana (Álvarez, 2025 / APEIM).
     * **× 47,8%** de hogares que tienen al menos un adulto mayor de 60+ (INEI, 2025b) = **1,53 millones de hogares**.
     * **× 46%** de prevalencia de 2 o más enfermedades crónicas (Zhu et al., 2025) = **704.000 hogares**.
     * **× 63,9%** que pertenecen a los **NSE B y C** en Lima con capacidad de pago con tarjeta para S/ 61 al mes (Álvarez, 2025 / APEIM) = **450.000 hogares**.
     * `450.000 hogares × US$ 183/año =` **US$ 82,35 millones (~US$ 82 millones al año)** solo en Lima Metropolitana.
4. **SOM (Lima a 3 años — Construido desde la capacidad de nuestros canales): `US$ 1,83 millones` (Base) a `US$ 4,26 millones` (Optimista)**
   * No inventamos un porcentaje al azar; construimos el SOM sumando la capacidad mensual de nuestros 6 canales de adquisición (Sección 9.4):
     * **Escenario Base (Año 3): `10.000 familias activas`** (apenas el **2,2%** de los 450.000 hogares de Lima NSE B y C y el **0,4%** de los 2,33 M de adultos mayores crónicos del Perú) × `US$ 183/año` = **US$ 1,83 millones de ARR neto** (`US$ 2,16M` brutos con IGV).
     * **Escenario Optimista (Año 3): `23.300 familias activas`** (el **5,2%** del mercado servible de Lima y el **1,0%** de los 2,33 M del Perú) × `US$ 183/año` = **US$ 4,26 millones de ARR neto** (`US$ 5,03M` brutos con IGV).

---

### P14. ¿Por qué cobrar un plan único de US$ 18 (S/ 61) y por qué creen que una familia peruana de NSE B o C lo pagará?
**Respuesta:**
1. **Simplicidad en la conversión:** Un solo plan de **S/ 61 al mes** elimina la parálisis de decisión del hijo en el checkout web.
2. **Anclaje económico real en el Perú:**
   * La Remuneración Mínima Vital en el Perú es de **S/ 1.230** (D.S. N.° 015-2026-TR). **S/ 61 representa apenas el 5% de un sueldo mínimo** (S/ 2 al día, menos que un pasaje o un café).
   * La alternativa presencial (contratar una cuidadora o técnica en enfermería) cuesta entre S/ 1.230 y S/ 2.500 al mes (**20 a 40 veces más**).
3. **¿Qué pasa si en los primeros 3 meses vemos resistencia al precio de US$ 18?**
   * Ya tenemos diseñado el experimento de contingencia (Sección 10.2 y 13.2): bajar el ticket de entrada a **US$ 14 (S/ 49 al mes)** o activar el modelo **B2B2C**, donde el servicio lo subvenciona o paga una aseguradora (ej. RIMAC EPS), una cadena de farmacias (interesada en la recompra mensual de las pastillas) o un empleador corporativo como beneficio para sus trabajadores con padres mayores.

---

### P15. ¿Cómo van a conseguir las primeras 600 familias del Año 1? (Desglose de canales)
**Respuesta (Sección 9.4, pág. 16):**
Con una cancelación mensual del 6%, para cerrar el Año 1 con **600 familias activas** necesitamos lograr unas **700 altas en el año**, lo que equivale a **~60 familias nuevas por mes** (2 por día). Las dividimos en 5 fuentes concretas con métricas por canal:
1. **Red de confianza, entrevistados y referidos familiares (15 altas/mes):** Cada familia que refiere a otra recibe 1 mes gratis. Además, un adulto mayor suele tener 2 o 3 hijos que conversan con colegas de su misma edad (30–55 años).
2. **Contenido orgánico en TikTok, Instagram y Facebook (20 altas/mes):** Videos cortos enfocados en el dolor emocional del hijo que trabaja (*"¿Son las 3 de la tarde en la oficina y no sabes si tu mamá tomó su pastilla de la presión?"*).
3. **Médicos aliados en Lima — Cardiólogos, geriatras y endocrinólogos (10 altas/mes):** Empezamos con un grupo piloto de **10 médicos aliados**, con la meta conservadora de **1 familia referida por médico al mes**. El incentivo del médico no es una comisión monetaria, sino recibir en su consulta un **historial real y objetivo de adherencia y síntomas** en lugar de adivinar si el paciente tomó o no la pastilla.
4. **Comunidades de pacientes y cuidadores (5 altas/mes):** Grupos de hipertensión, diabetes y cuidado del adulto mayor en Facebook y WhatsApp.
5. **Publicidad pagada en Meta Ads (10 altas/mes):** Con presupuesto acotado inicialmente para medir el CAC pagado frente al orgánico, escalando solo los anuncios que conviertan por debajo de **US$ 30 de CAC**.

---

## PARTE 4: COMPETENCIA, DEFENSIBILIDAD Y REGULACIÓN

### P16. La tecnología (LLMs, TTS, WhatsApp) está disponible por API para cualquiera. ¿Qué impide que una aseguradora, Inkafarma o una startup de EE. UU. como Hippocratic AI los copie en 2 meses?
**Respuesta (Secciones 11.4 y 11.6, págs. 19–21):**
Reconocemos abiertamente en el memo que **la barrera técnica inicial es baja**: cualquiera con APIs puede armar una llamada de voz. Nuestra defensa no es un modelo de IA propio, sino **4 activos que se acumulan con el uso y que no se copian con código**:
1. **El foco de mercado (B2C familiar vs. B2B hospitalario):** Gigantes como **Hippocratic AI** (valuada en US$ 3.500 millones) venden contratos enterprise en inglés a hospitales y aseguradoras de EE. UU.; el segmento de familias en Latinoamérica que pagan US$ 18 de su bolsillo con tarjeta local no es su mercado objetivo, y para programas locales como **PADOMI (EsSalud)** o **Cuídate (RIMAC)** somos un aliado complementario B2B2C más que un competidor.
2. **La confianza y el hábito diario del adulto mayor:** Para Doña Rosa (72 años), Yuyay deja de ser "un software" y pasa a ser **la voz conocida que la llama todos los días a las 08:30 AM** por su nombre y con modismos peruanos sin hacerla sentir controlada. Cuando una persona mayor se acostumbra a una voz y a una rutina, el costo emocional de cambiarla es altísimo.
3. **Datos longitudinales de comportamiento:** Cada llamada registra a qué hora exacta contesta mejor cada paciente, cuánto tarda, qué excusas o síntomas anteceden al abandono de un fármaco y cómo ajustar el guion. Un entrante nuevo empieza en cero.
4. **Costos de cambio por integración con el médico (Fase 2) y la farmacia (Fase 3):** Cuando el cardiólogo o geriatra ya revisa el reporte acumulado de 6 meses de Yuyay en la consulta y la reposición de pastillas está conectada, cambiar de proveedor significa perder toda la historia clínica de adherencia del paciente.

---

### P17. ¿Cómo cumplen con la Ley de Protección de Datos Personales del Perú (Ley N.° 29733) si manejan datos de salud y usan servidores en EE. UU.?
**Respuesta (Sección 13.4, pág. 23):**
Los datos de salud (enfermedades y medicamentos) son **datos sensibles** bajo la Ley N.° 29733 y por eso implementamos **3 salvaguardas regulatorias**:
1. **Doble consentimiento (Hijo + Adulto Mayor):** En el registro web, el hijo declara bajo juramento contar con autorización de su padre/madre, y en la **primera llamada de inducción**, el agente de voz solicita el **consentimiento verbal expreso** del adulto mayor, guardando el sello de tiempo y la grabación de audio antes de activar el monitoreo diario.
2. **Flujo transfronterizo de datos (Artículo 15 de la Ley N.° 29733):** Como nuestros proveedores de nube e IA (Supabase, Railway, Gemini, Deepgram, Cartesia, Plivo y Meta) procesan datos en servidores de Estados Unidos, los términos de consentimiento informan explícitamente esta transferencia internacional y solo operamos con proveedores que cumplen estándares internacionales de cifrado y seguridad (SOC 2 / HIPAA-ready).
3. **No somos diagnóstico médico (Ley N.° 30421 - Ley Marco de Telesalud):** Yuyay **no diagnostica, no receta ni modifica dosis**. El agente tiene prohibido por prompt dar consejos médicos; su función es exclusivamente **recordatorio, registro de adherencia y acompañamiento**, escalando de inmediato a la familia y recomendando el SAMU (106) ante cualquier síntoma de alarma. Además, dentro del presupuesto del Año 1 asignamos **US$ 300/mes para un asesor médico** (cardiólogo/geriatra) que valide los guiones y **US$ 150/mes para asesoría legal/contable** que formalice el registro del Banco de Datos Personales ante la ANPD (Ministerio de Justicia).

---

## ⚡ RESUMEN DE CIFRAS CLAVE PARA TENER EN LA PUNTA DE LA LENGUA

* **Precio:** **US$ 18,00 / mes** (**S/ 61** con IGV incluido, TC **S/ 3,40**, equivale al **5% del sueldo mínimo** de S/ 1.230).
* **Ingreso Neto (sin 18% IGV):** **US$ 15,25 / mes** (**US$ 183 / año**). IGV = **US$ 2,75**.
* **Costo Voz e IA:** **US$ 6,04 / mes** (30 llamadas × **2,6 min** = **78 min/mes** a **US$ 0,0774/min**).
* **Costo WhatsApp:** **US$ 0,90 / mes** (**37 mensajes** Utility Meta Perú × **US$ 0,024**).
* **Costo Pasarela:** **US$ 0,85 / mes** (**4% + IGV** sobre US$ 18).
* **Margen de Contribución:** **US$ 7,46 / mes** (**49%** sobre ingreso neto; **54%** de margen bruto antes de pasarela).
* **Estrés a 3,2 min/llamada:** **96 min/mes** → Voz sube a **US$ 7,43** y el margen queda en **US$ 6,07 (~40%)**.
* **Estrés si 30% pide 2.ª llamada gratis:** Voz sube **+US$ 1,81** y margen baja a **US$ 5,65 (37%)** → por eso la 2.ª llamada va con **recarga**.
* **Churn mensual:** **6%** (permanencia media: **17 meses**).
* **LTV:** **US$ 124** (medido sobre margen de contribución).
* **CAC Año 1:** **US$ 30** directo (**LTV/CAC = 4,1x**, payback **4 meses**). Si se imputa 50% de asignación de fundadores: **US$ 47** (**LTV/CAC = 2,6x**). Año 2: **US$ 35**; Año 3: **US$ 40**.
* **Punto de equilibrio de servidores:** **6 familias** hoy (**US$ 40/mes**) y **10 familias** en producción (**US$ 70/mes**). Con **50 familias**: **~US$ 333 libres/mes**.
* **Costos fijos con financiamiento:** Año 1: **US$ 2.670/mes**; Año 2: **US$ 7.500/mes**; Año 3: **US$ 14.200/mes**.
* **Familias al cierre (Escenario Base):** Año 1: **600** (`ARR US$ 109,8k`); Año 2: **3.500** (`ARR US$ 640,5k`); Año 3: **10.000** (`ARR US$ 1,83M`, `Ingreso neto US$ 1,18M`, equilibrio mensual en **Mes 33**, caja máxima necesaria **~US$ 140.000**).
* **Escenario Optimista (Año 3):** **23.300 familias** (`ARR US$ 4,26M`, `Ingreso neto US$ 2,61M`, `EBITDA +US$ 81.683`, equilibrio en **Mes 28**, caja máxima **US$ 117.107**).
* **Mercado (con ingreso neto US$ 183/año):**
  * **TAM (Mundo, costo no adherencia):** **US$ 269 mil millones**.
  * **SAM (LatAm, 42,3M adultos 60+ con 2+ crónicas):** **US$ 7.740 millones**.
  * **Mercado Servible Lima (NSE B y C, 450.000 hogares):** **US$ 82 millones**.
  * **SOM Lima a 3 años:** **US$ 1,83 millones** (Base: 10.000 familias = 2,2% de Lima NSE B/C) / **US$ 4,26 millones** (Optimista: 23.300 familias = 5,2% de Lima NSE B/C).
