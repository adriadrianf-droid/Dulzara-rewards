# Dulzara Rewards — Pruebas de Carga y Escalabilidad (Entorno Aislado)

> **Regla estricta de seguridad:** Estas pruebas **NUNCA** deben ejecutarse contra el proyecto Firebase de producción para no consumir cuotas reales ni generar registros artificiales.

## 1. Benchmark local rápido (sin instalar herramientas externas)
Evalúa el servidor Express local (`http://localhost:3000`), la concurrencia HTTP (10, 50, 100, 250 usuarios simultáneos), el motor económico (2.000 compras con 15 Besties) y la idempotencia de un lote de 100 Besties:

```bash
npx --yes tsx load-tests/local-stress-benchmark.ts
```

## 2. Pruebas de carga gradual y picos con k6 (50 → 1.000 VUs)
Requisitos previos en tu entorno de pruebas aislado:
1. Instalar [k6](https://k6.io/docs/get-started/installation/).
2. Opcionalmente levantar **Firebase Emulator Suite** (`firebase emulators:start --only auth,firestore`) apuntando a un proyecto de prueba local.
3. Ejecutar:

```bash
BASE_URL=http://localhost:3000 k6 run load-tests/k6-dulzara-load.js
```

## 3. Interpretación honesta de resultados
- Los resultados locales / de emulador miden **rendimiento del código, Express, React y lógica financiera**, no las cuotas reales de los servidores administrados de Google Cloud / Firebase Spark.
- La capacidad real en producción depende de las cuotas oficiales vigentes del proyecto (Firestore Enterprise AI Studio Free Pool: 50k lecturas / 40k escrituras / día; Auth Spark: 3.000 DAU, 1.000 verificaciones/día, 150 resets/día).
