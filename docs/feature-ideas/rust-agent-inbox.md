# Bandeja de WhatsApp en Rust con GPUI

**Estado.** Investigación completa. Prototipo propuesto con datos ficticios.

**Objetivo.** Recorrer conversaciones con teclas Vim y ver en una bandeja qué
dejó un agente, qué requiere revisión y qué envíos aprobados siguen pendientes.

## Decisión de arquitectura

**Vocabulario compartido.** El backend se llama **WhatsApp Relay**.
**Agentic WhatsApp** es la integración para agentes. El glosario canónico
vive en `docs/GLOSSARY.md` en el repositorio de WhatsApp Relay, que hoy
se llama `agentic-whatsapp` en GitHub.
<https://github.com/CaceresCallieri/agentic-whatsapp/blob/main/docs/GLOSSARY.md>

Probar una ventana separada en Rust y GPUI para la bandeja. Usar Symmetria
WhatsApp para abrir las cuentas de WhatsApp Web y operar las conversaciones con
Surfingkeys. Unificar en la bandeja el trabajo de las dos cuentas, los borradores
de los agentes y la agenda.

La interfaz propia puede implementar acciones Vim sobre su lista y sus
mensajes. GPUI controla esa interfaz y renderiza con GPU. La comunicación con
WhatsApp depende del cliente web o del servicio que suministre los datos y
ejecute las acciones.

El [PRD de Symmetria](../PRD.md) establece que la aplicación obtiene datos de
WhatsApp a través del cliente web oficial y deja fuera la automatización. El
experimento `native-qt-experiment` llegó a leer chats y enviar texto real
mediante un puente que dependía de los elementos de WhatsApp Web. Ese resultado
probó el flujo de interfaz. El proyecto descartó esa dependencia de la
estructura de la página. El PRD también deja pendiente comprobar Surfingkeys
dentro de una conversación con sesión iniciada.

Una aplicación nativa con conversaciones reales, respuestas citadas y reacciones
desde la propia interfaz exige decidir cómo obtiene y modifica mensajes. Usar el
bridge existente de WhatsApp Relay para ese propósito requeriría una decisión
explícita de producto separada del prototipo, porque el puente usa
`whatsmeow` como dispositivo vinculado. La API oficial de Meta pertenece a
WhatsApp Business Platform y requiere una configuración de empresa. Es una
alternativa para una cuenta Business elegible.
<https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/>

## Herramientas de interfaz

- **GPUI y GPUI Kit.** GPUI es la biblioteca gráfica de Zed. Admite Wayland y
  permite asignar secuencias de teclas a acciones según el panel enfocado. GPUI
  Kit aporta componentes y publica una versión compatible de GPUI. Para el
  prototipo, probar `gpui-kit` 0.12.0 con `Cargo.lock`. La versión oficial
  `gpui` 0.2.2 de crates.io usa una estructura de paquetes anterior a la del
  árbol actual de Zed. Seguir los ejemplos de la versión elegida.
  <https://github.com/zed-industries/zed/blob/main/crates/gpui/README.md>
  <https://docs.rs/gpui/latest/gpui/struct.KeyBinding.html>
  <https://github.com/longbridge/gpui-kit>
  <https://crates.io/crates/gpui-kit/0.12.0>
- **Iced.** Alternativa si GPUI Kit complica la compilación, el foco o la
  edición de texto. Tiene renderizador `wgpu` y eventos de teclado. El
  prototipo tendría que definir el modo y las secuencias de teclas.
  <https://docs.iced.rs/iced/> <https://docs.iced.rs/iced_wgpu/>
- **Tauri/Wry.** En Linux usa WebKitGTK. Elegirlo para alojar WhatsApp Web
  exigiría verificar de nuevo las sesiones y la carga de Surfingkeys.
  Electron ya aporta las vistas de Chromium que usa Symmetria.
  <https://github.com/tauri-apps/wry>
  <https://www.electronjs.org/docs/latest/api/web-contents-view>

El servidor tiene Rust y Cargo 1.100.0. `vulkaninfo --summary` detecta una AMD
Radeon 780M con el controlador RADV. La compilación de GPUI Kit y el renderizado
en Wayland quedan como pruebas del prototipo.

## Qué aporta WhatsApp Relay

- **Conversaciones.** El gateway autenticado ofrece `list_chats` y
  `list_messages` con paginación y cuenta explícita. `send_message` acepta
  destinatario y texto. El contrato público revisado carece de una operación
  para enviar una reacción o una respuesta citada.
  <https://github.com/CaceresCallieri/agentic-whatsapp/blob/3d662e9/whatsapp-mcp/whatsapp-mcp-server/main.py>
  <https://github.com/CaceresCallieri/agentic-whatsapp/blob/3d662e9/whatsapp-mcp/whatsapp-mcp-server/gateway.py>
- **Envíos programados.** La agenda ya reúne `personal` y `trabajo`. El
  flujo prepara, propone, registra la aprobación y confirma el envío programado.
  El worker puede ejecutarlo con la ventana cerrada. La interfaz debe leer
  el estado del scheduler, mostrar bloqueos y resultados inciertos, y conservar
  el mismo identificador de solicitud ante un reintento exacto. El estado
  `accepted` indica que el transporte confirmó la solicitud. La confirmación
  de entrega o de lectura requiere su propia evidencia.
  <https://github.com/CaceresCallieri/agentic-whatsapp/blob/3d662e9/docs/scheduler-cli.md>
- **Borradores para revisar.** Las propuestas del scheduler pertenecen a la
  credencial autenticada que las creó y vencen a los 30 minutos. Para que
  varios agentes dejen trabajo listo para un operador, proponer una bandeja
  persistente en WhatsApp Relay. Cada borrador identifica al agente, la cuenta
  emisora, el destinatario exacto, el mensaje de referencia cuando corresponda,
  el texto y el horario sugerido. Una cuenta y un destinatario se identifican
  por sus IDs. El nombre visible sirve para revisión. El agente propone y el
  operador puede editar, aprobar o descartar. A partir de la aprobación, la
  app enlaza el borrador con el envío del scheduler y consulta su estado allí.
  <https://github.com/CaceresCallieri/agentic-whatsapp/blob/3d662e9/whatsapp-mcp/whatsapp-mcp-server/scheduler_api.py>

## Primera prueba en Arch y Hyprland

1. Abrir una ventana GPUI en Wayland con dos paneles. Mostrar la bandeja a
   la izquierda y el hilo con el borrador seleccionado a la derecha. Cargar dos
   cuentas ficticias y distinguirlas en cada fila y en la revisión.
2. Completar el recorrido con el teclado. `j/k` recorre el panel enfocado,
   `Enter` abre la selección, `/` busca, `r` redacta una respuesta a un
   mensaje y `e` abre las reacciones. `Esc` devuelve el foco al panel
   anterior. En edición, las letras escriben texto. La aprobación exige una
   acción explícita que muestra cuenta, destinatario, texto y horario.
3. Simular la llegada de un borrador mientras se lee otro hilo. La actualización
   conserva el foco, la selección y el texto escrito. Mostrar un envío
   programado, uno aceptado y uno con resultado incierto. Verificar escritura
   con tildes, emojis, pegado y cambio de escala.
4. Validar que el recorrido completo funciona sin ratón en una ventana
   Wayland. El prototipo usa datos ficticios y simula las acciones de envío.
   Tras validar la interfaz, la primera integración propuesta es leer la
   agenda a través del gateway autenticado. Conectar conversaciones reales
   requiere resolver primero la fuente de datos y el alcance del producto.
