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
