# Portal de Pagos

Aplicación interna de Enlight para pedir, aprobar y dar seguimiento a pagos a proveedores.

Producción: https://gestion-pagos-enlight.vercel.app (requiere cuenta de Google de Enlight).

## Cómo funciona

1. Un colaborador crea una solicitud a partir de una orden de compra.
2. Finanzas arma la propuesta semanal en **Planeación**.
3. La propuesta pasa por dos niveles de aprobación.
4. Finanzas ejecuta el pago y lo marca como pagado con los datos de NetSuite.

## Tecnología

- React 19, TypeScript, Vite y Tailwind CSS 4.
- n8n como API, Google Sheets como almacenamiento y NetSuite como fuente de órdenes de compra, facturas y pagos.
- Vercel para el despliegue.

## Desarrollo local

Crea un archivo `.env` en la raíz (nunca se sube) con:

| Variable | Para qué |
|---|---|
| `VITE_GOOGLE_CLIENT_ID` | Inicio de sesión con Google |
| `VITE_N8N_WEBHOOK_BASE` | URL base de los webhooks de n8n |
| `VITE_PORTAL_SHARED_SECRET` | Configuración del portal (pedirla a Tecnología) |

No agregues llaves privadas con el prefijo `VITE_`.

```bash
npm install
npm run dev
```

**Cuidado:** en local la aplicación usa los datos reales. Crear, aprobar o marcar pagos afecta producción y envía correos.

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor local |
| `npm run build` | Revisa tipos y compila |
| `npm run lint` | Revisa el código |
| `npm run check:tokens` | Comprueba que los colores coincidan con `src/index.css` |

## Despliegue

Cada push a `main` se publica en Vercel. Los cambios de n8n se hacen aparte, en n8n cloud.

## Documentación

- [CLAUDE.md](CLAUDE.md): arquitectura, reglas de negocio, historial y pendientes.
- [DESIGN.md](DESIGN.md): sistema de diseño.
- [docs/](docs/): diseño de Cuentas por pagar e infografías.
- [Manual del solicitante](manual-gestion-pagos-solicitante.html).
