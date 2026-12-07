<img src="assets/banner.webp" width="100%" alt="Banner de field-inspections-dashboard"/>

<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

# Field Inspections Dashboard

Un pipeline de datos y un dashboard de sitio estático que convierten los registros brutos de inspecciones de campo de una app móvil de terceros en un panel de seguimiento, informes mensuales y hojas de certificación para un cliente del sector público. Desarrollado en **Intervalor Data** (2026).

> Este repositorio es un **caso de estudio más una reimplementación clean-room** de patrones seleccionados.
> No contiene código, datos, nombres ni detalles de infraestructura del cliente. Todos los datos de ejemplo son sintéticos.

---

## Contexto

- Un equipo de técnicos de campo realiza inspecciones de cumplimiento en **~1.800 locales comerciales** de
  **15 líneas de negocio** (comercio, restauración, alquileres, publicidad, vending, banca…). Registra
  checklists y fotos en una app de inspección de terceros.
- Los informes mensuales eran manuales: exportaciones pegadas en macros de Excel, informes de Word montados a mano
  y la hoja de certificación rellenada celda a celda.
- El cliente no tenía visibilidad en tiempo real; el equipo descubría los problemas de datos a fin de mes.
- Los datos viven en un SaaS con una API REST cuya documentación no coincidía con el comportamiento en producción.

## Mi papel

Único diseñador y desarrollador, de principio a fin: arquitectura, extracción de datos, dashboard, CI/CD, autenticación,
automatización de informes y operación. Trabajé directamente con el equipo de operaciones para convertir sus reglas
en código y con el área de IT del cliente para conseguir la aprobación de acceso. **~360 commits en ~5 meses.**

## Arquitectura

```mermaid
flowchart LR
  A[SaaS de inspección<br/>API REST] -->|extracción incremental<br/>cada 3 h| B[Extractor Python<br/>pandas + httpx]
  M[Datos maestros<br/>Excel en M365] -->|Graph API| B
  B --> C[(Esquema en estrella CSV<br/>en caché entre ejecuciones)]
  C --> D[Renderizador estático<br/>Plotly + JS nativo]
  C --> R[Generadores de informes<br/>Word + Excel]
  D --> E[Static Web App<br/>auth Entra ID]
  E --> F[Funciones serverless<br/>proxy de fotos · proxy de ficheros · refresco · roles]
  F -->|token en el servidor| A
  G[GitHub Actions<br/>cron + bajo demanda] --> B
```

**Por qué esta forma:** se había propuesto un diseño basado en una base de datos SQL, webhooks y una herramienta de BI comercial.
Lo sustituí por **generación estática**: el volumen de datos (decenas de miles de registros)
cabe sin problemas en un sitio precalculado. Así no hay base de datos que mantener, ni licencias de BI, ni nada
que parchear, y cada build es reproducible a partir de código versionado más datos en caché.

## Decisiones clave

| Decisión | Alternativa descartada | Por qué |
|---|---|---|
| Dashboard estático prerrenderizado | SQL + herramienta de BI + webhooks | El volumen cabe; cero servidores, cero licencias, builds deterministas |
| Histórico en caché + ventana viva de 3 meses con fusión | Reextracción completa en cada ejecución | ~20× menos llamadas a la API; los periodos antiguos quedan congelados tal como se informaron |
| Los borrados se propagan solo **dentro** de la ventana consultada, con un umbral de aborto | Upsert puro (nunca borrar) | Los registros borrados en origen seguían inflando los recuentos; un borrado a ciegas eliminaría datos ante una respuesta parcial de la API |
| Proxy de fotos en el servidor con lista de dominios permitidos | Enlaces directos al SaaS | Las fotos necesitan una sesión; el token nunca llega al navegador; protegido contra SSRF |
| Proxy de ficheros que responde **302 a una URL prefirmada** | Transmitir los bytes a través de la función | Sin límites de tamaño, sin tráfico de salida por la función, se conserva el nombre original del fichero |
| Vistas de cliente e internas eliminadas **en tiempo de build** | Ocultar pestañas con CSS/JS | Los datos ocultos siguen estando en el HTML; el build del cliente simplemente no los contiene |
| Roles asignados por una función de la API a partir de una lista de permitidos | Invitaciones por usuario | Las invitaciones caducaban sin avisar; una única fuente de verdad, versionada |
| Datos pesados de detalle en un JSON aparte, cargado de forma diferida | Todo en línea | La página principal pasó de 3,6 MB a 0,8 MB |

El conjunto completo (28 registros de decisión) se guardó en el repositorio original como ADR.

## Resultados

| Área | Antes | Después |
|---|---|---|
| Frescura de los datos | Mensual, manual | **Cada 3 h** de forma automática + botón bajo demanda (con límite de frecuencia) |
| Evidencia fotográfica vinculada a los registros | Extractor superficial | **85×** más fotos encontradas (extractor recursivo sobre payloads anidados) |
| Tamaño del dashboard (build del cliente) | 3,6 MB | **0,8 MB (−78 %)** |
| Build de archivo del contrato anterior | 25 MB | **1,4 MB (−95 %)** |
| Registros mostrados en el día equivocado | ~1,7 % (UTC leído como hora local) | **0**, con un test de regresión de 23 casos |
| Registros "sin clasificar" | ~700 | **0** |
| Recuento mensual principal | Inflado en ~64 % (se mezclaban controles que no son de calidad) | Controles de calidad y otros contados en ejes separados |
| Falsos locales "nunca visitados" en la vista de pendientes | ~440 | **1** |
| Informe oficial de valoración mensual | Hecho a mano | Reproducido por código en **16 de 16 filas**, fijado con un test de datos dorados |
| Hoja de certificación | Rellenada a mano | Generada; coincide con la hecha a mano en todas las áreas comprobadas |
| Informe mensual (Word) y certificación (Excel con fórmulas vivas) | Montaje manual | Generados en cada refresco |

## Prácticas de ingeniería

- **Control de CI antes de tocar los datos:** ~200 comprobaciones offline en 22 suites de tests se ejecutan antes de cada
  extracción; si se rompe una regla de negocio, la extracción no se ejecuta.
- **Tests de datos dorados** contra documentos reales entregados, congelados con los datos maestros de su periodo,
  para que editar hoy el fichero maestro no los convierta en falsas alarmas.
- **Fallar de forma ruidosa, degradar de forma suave:** si falta una fuente opcional, se muestra un aviso informativo y el resto del panel
  se renderiza; una operación destructiva por encima del umbral aborta y lo avisa.
- **Carga defensiva de la configuración:** ficheros localizados por patrón y por la fecha de su nombre, fila de cabecera
  detectada en lugar de fijada en el código, nombres de columna normalizados, avisos de datos antiguos elevados a anotaciones
  de CI.
- **Seguridad:** roles de mínimo privilegio, token guardado en el servidor, lista de permitidos contra SSRF, build del cliente sin
  analítica interna, una app de identidad dedicada con permisos mínimos (`openid profile email`) para que
  el área de IT del cliente pudiera aprobarla.
- **Docs as code:** documento de arquitectura, registros de decisión, runbooks y un changelog con una tabla de
  *afirmaciones que resultaron ser falsas*, para que nadie reutilice una conclusión ya desmentida.

## Lecciones

- [La API devolvía UTC; la interfaz ya lo convertía](docs/lessons/01-utc-read-as-local.md)
- [Propagar borrados sin fiarse de una respuesta parcial](docs/lessons/02-authority-window.md)
- [Una zona muerta temporal dejó la página sin funcionar con un despliegue en verde](docs/lessons/03-temporal-dead-zone.md)
- [Un secreto de CI vacío no es un secreto ausente](docs/lessons/04-empty-secret.md)
- [Buscar en los payloads por forma, no por nombre de campo](docs/lessons/05-search-by-shape.md)
- [Las imágenes rotas eran una sesión caducada, no un token roto](docs/lessons/06-expired-session.md)

## Demos

Dos reimplementaciones clean-room, cada una con sus tests y sin servicios externos.

**1. Refresco incremental** — [`src/incremental_merge.py`](src/incremental_merge.py). Upsert por clave,
**borrado por ventana de autoridad** en cascada a las tablas hijas y un umbral de seguridad que aborta ante una
respuesta sospechosamente parcial.

```bash
python -m unittest discover -s tests -v        # 9 tests, necesita pandas
```

**2. Proxies seguros** — [`functions/`](functions/). Dos handlers serverless escritos como funciones puras
con `fetch` inyectado, de modo que se ejecutan en cualquier host (Azure Functions, Lambda, Express) con un adaptador mínimo:

- [`photo-proxy.js`](functions/photo-proxy.js): sirve imágenes privadas de una API de terceros. El token
  se queda en el servidor; los destinos se comprueban contra una lista de hosts permitidos (solo https, sin userinfo, sin puerto
  personalizado) y **se vuelve a comprobar cada salto de redirección**, para que un host permitido no pueda desviar el proxy a una
  dirección interna. Se rechazan las respuestas que no son imágenes (ver lección 06).
- [`file-proxy.js`](functions/file-proxy.js): responde **302 a una URL prefirmada de corta duración** en lugar de
  transmitir los bytes, con un adaptador para Microsoft Graph y el problema de `$select` documentado en el propio código.

```bash
cd functions && node --test                     # 19 tests, Node >= 20, cero dependencias
```

Los tests se validaron con mutaciones: quitar la comprobación del host o la del content-type hace que fallen.

## Stack

Python (pandas, httpx, tenacity, Plotly, python-docx, openpyxl, matplotlib) · JS nativo ·
funciones serverless en Node.js · Azure Static Web Apps · Microsoft Entra ID · Microsoft Graph ·
GitHub Actions · documentación en Markdown y registros de decisión.
