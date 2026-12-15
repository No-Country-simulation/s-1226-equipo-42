# infra — despliegue

Assets de despliegue del proyecto. La guía completa está en [`docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md).

## Contenido

| Archivo | Uso |
| :--- | :--- |
| `docker-compose.oci.yml` | Topología Docker + NGINX para OCI (backend privado + proxy). |
| `env.production.example` | Plantilla de variables de entorno de producción. |
| `nginx/nginx.conf` | Reverse proxy de referencia (headers, 413/ETag, sin logs de bodies). |
| `deploy-vm.sh` | Actualización de la VM systemd + Caddy (`git pull`, deps, restart, health). |

## Inicio rápido

**Docker/OCI** (desde la raíz del repo):
```bash
cp infra/env.production.example infra/.env.production
# editar CORS_ORIGINS, TRUSTED_PROXIES y demás valores
docker compose -f infra/docker-compose.oci.yml up -d --build --wait
```

**VM staging (systemd + Caddy, sin Docker para ahorrar recursos)** (desde la raíz del repo):
```bash
./infra/deploy-vm.sh
PUBLIC_URL=https://<tu-dominio-backend> ./infra/deploy-vm.sh
```

> `infra/.env.production` está ignorado por git; nunca commitear el archivo real.

El **despliegue automático** (push a `dev` → tests → SSH → VM) se configura una sola vez siguiendo [`docs/DEPLOYMENT.md` §4.6](../docs/DEPLOYMENT.md#46-despliegue-automático-github-actions).
