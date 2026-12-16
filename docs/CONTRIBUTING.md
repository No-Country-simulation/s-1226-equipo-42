# Guía de Contribución y Flujo Git (`Equipo 42`)

## Estrategia de Ramas
- `main`: rama protegida de producción / entregas estables. Solo recibe Pull Requests revisados desde `dev` (o hotfixes críticos).
- `dev`: rama de integración continua del equipo. Todos los features se integran aquí primero.
- `feat/sX-XX-nombre-corto`: ramas de trabajo por tarjeta de Trello (ejemplo: `feat/s2-01-audited-benchmarks`, `feat/s2-04-fastapi-deploy`).
- `fix/sX-XX-descripcion`: correcciones puntuales de bugs.

## División de Carpetas (Cero Conflictos de Merge)
| Integrante | Carpetas principales |
| :--- | :--- |
| **Cami** | `data/`, `research/`, `docs/ASSUMPTIONS.md` |
| **Caleb** | `backend/api/`, `backend/Dockerfile` |
| **Maxi** | `backend/core/`, `backend/tests/`, co-diseño `frontend/` |
| **Marcus** | `frontend/`, copy B2B, configuración Vercel y gestión |

## Convención de Commits (Conventional Commits)
Usar prefijos claros y atómicos:
- `feat:` nueva funcionalidad o endpoint
- `fix:` corrección de error
- `data:` actualización de `data/benchmarks.json` o `docs/ASSUMPTIONS.md`
- `test:` pruebas unitarias, Hypothesis o tests de contrato
- `docs:` documentación técnica o READMEs
- `chore:` CI, Docker, dependencias o mantenimiento

Ejemplo:
```bash
git checkout dev
git pull origin dev
git checkout -b feat/s2-01-audited-benchmarks
# ... cambios ...
git status
git add data/benchmarks.json docs/ASSUMPTIONS.md
git commit -m "data(benchmarks): update ASM-001..ASM-010 with audited primary sources"
git push -u origin feat/s2-01-audited-benchmarks
```

## Reglas de Pull Request y Gobernanza (`DA-05`)
1. **Nunca hacer `git push --force` a `main` ni a `dev`.**
2. Todo PR debe pasar el workflow `.github/workflows/ci.yml`:
   - Esquema válido de `data/benchmarks.json`.
   - `pytest backend/tests` 100% en verde.
   - Cobertura `>= 80%` en `backend/core`.
   - Build limpio de TypeScript/Vite en `frontend/`.
3. Nunca commitear archivos `.env`, tokens, claves ni datos confidenciales de operadores.

### Checklist de revisión e integración

Acuerdo de trabajo propuesto para el equipo. Consultar las reglas de GitHub para conocer los requisitos que se aplican automáticamente.

- [ ] Abrir el PR hacia `dev`. Vincular la tarjeta y describir el alcance, los riesgos y cómo reproducir el cambio.
- [ ] Registrar comandos, resultados y pruebas pendientes. Para cambios de interfaz, incluir tema, tamaño de pantalla y recorrido con teclado.
- [ ] Comprobar conflictos con la base actualizada. Si los hay, resolverlos en la rama de trabajo con los responsables de los archivos y repetir las pruebas afectadas.
- [ ] Si falla CI, revisar el primer paso fallido y adjuntar el enlace a la ejecución. Corregir la causa o documentar el incidente transitorio antes de reintentar. Esperar a que pasen los controles aplicables.
- [ ] Para cambios de datos, separar la validación técnica de la aceptación por Datos. Registrar fuentes, rangos y limitaciones en S2-01 antes de dar por auditado el dataset inicial.
- [ ] Pedir a otro integrante que revise la última versión. Integrar en `dev` tras su aprobación, con observaciones resueltas y sin conflictos.

Para publicar, abrir un PR separado de `dev` a `main`. Documentar la versión candidata, las pruebas en staging, las limitaciones y el procedimiento de reversión. Confirmar la revisión independiente, los controles requeridos y la decisión de publicación del equipo antes de integrar.
