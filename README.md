# Dulzara Rewards — Plataforma de Fidelización (Fase 1 de 4)

Plataforma oficial de fidelización, **DulziPoints** y programa de referidos **Dulzara Besties** para **Dulzara** (Barranquilla, Colombia — tienda principal: https://dulzara.vercel.app/).

---

## 1. Arquitectura de Dos Proyectos Firebase Independientes

Dulzara Rewards funciona sobre un **proyecto Firebase completamente independiente** al proyecto existente de **Dulzara Store**:

| Proyecto | Responsabilidad | Independencia |
|---|---|---|
| **Proyecto 1: Dulzara Store** | Productos, catálogo, inventario, precios y tienda virtual (`dulzara.vercel.app`) | No modificado por esta aplicación |
| **Proyecto 2: Dulzara Rewards** | Autenticación de clientas, perfiles, DulziPoints, referidos, compras elegibles, niveles, campañas, configuración y auditoría | Base de datos y cuotas propias (`projectId` distinto) |

### Aviso importante sobre la modalidad aprovisionada en Google AI Studio

En el entorno de vista previa de Google AI Studio, el aprovisionamiento automático creó un proyecto independiente en modalidad **Cloud Firestore Enterprise Edition (capa gratuita)** (`projectId: turing-valor-007pf`, con límites gratuitos diarios de 50.000 unidades de lectura, 40.000 de escritura y 50.000 de actualización en tiempo real).

Si prefieres operar en producción con un proyecto propio **Cloud Firestore Standard (plan Spark gratuito: 50.000 lecturas / 20.000 escrituras / 20.000 eliminaciones diarias)** administrado directamente desde tu cuenta en Firebase Console:

1. Entra a [Firebase Console](https://console.firebase.google.com/) y crea un nuevo proyecto independiente (ej. `dulzara-rewards`), **sin habilitar facturación** y verificando que su `projectId` sea diferente al de Dulzara Store.
2. En **Firestore Database**, crea la base de datos `(default)` en modalidad **Standard** (región recomendada: `us-east1` o `nam5`).
3. En **Authentication > Sign-in method**, habilita:
   - **Correo electrónico/contraseña** (Email/Password).
   - **Google**.
4. En **Configuración del proyecto > Tus apps > Web**, registra una app web y copia las credenciales públicas en las variables `VITE_FIREBASE_*` de tu entorno (`.env` local o **Vercel > Project Settings > Environment Variables**).
5. Despliega las reglas e índices incluidos en este repositorio usando Firebase CLI:
   ```bash
   firebase use dulzara-rewards
   firebase deploy --only firestore:rules,firestore:indexes
   ```

> **Nota sobre Google AI Studio Preview**: El aprovisionamiento automático de AI Studio habilita Google Sign-In por defecto. Para permitir el registro directo con correo y contraseña en el proyecto de vista previa, activa **Email/Password** en Firebase Console > Authentication > Sign-in method.

---

## 2. Cómo configurar la primera cuenta administradora

Ninguna clienta puede convertirse en administradora modificando su perfil ni manipulando el navegador. El acceso a `/admin` se valida simultáneamente en el servidor (`POST /api/auth/verify-admin` con `verifyIdToken`) y en `firestore.rules`:

1. Inicia sesión con Google (o con un correo electrónico ya verificado) utilizando el correo configurado como administrador inicial (`INITIAL_ADMIN_EMAIL` en variables de entorno y regla `isBootstrapAdmin()` en `firestore.rules`).
2. Una vez dentro de `/admin > Configuración > Autorizar cuenta administradora adicional`, puedes registrar cuentas adicionales ingresando su `UID` de Firebase Authentication, correo verificado y motivo de auditoría (queda guardado en `/admins/{uid}` y `/auditLogs`).

---

## 3. Estructura de Cloud Firestore (17 Colecciones)

Definida en `firebase-blueprint.json`, protegida en `firestore.rules` e indexada en `firestore.indexes.json`:

- `admins`, `users`, `loyaltyAccounts`, `pointsTransactions`, `pointsLots`, `orders`, `referrals`, `referralCodes`, `redemptions`, `rewards`, `campaigns`, `notifications`, `loyaltyTiers`, `settings`, `consentRecords`, `auditLogs`, `analyticsDaily`.

### Optimización de cuotas implementada desde Fase 1

- Saldo consolidado en `loyaltyAccounts/{uid}` (1 lectura puntual, nunca recalcula todo el historial al iniciar sesión).
- Consultas bajo demanda y paginación determinista por cursores (`limit(10)` / `limit(15)` + `orderBy(documentId())` + `startAfter`).
- Caché en memoria (5 min) y deduplicación de promesas para `settings/public_program`.
- Conteos administrativos mediante `getCountFromServer()`.
- Carga diferida (`React.lazy`) para los módulos privados de Mi Dulzara y `/admin`.
- Prohibición de almacenar imágenes en Base64 dentro de Firestore (el logo oficial usa URL HTTPS validada).

Para consultar el consumo oficial diario, accede a:
`https://console.firebase.google.com/project/<TU_PROJECT_ID>/firestore/databases/<DATABASE_ID>/usage`

---

## 4. Instalación local y despliegue en GitHub + Vercel

### Requisitos

- Node.js 20+
- Copia `.env.example` a `.env` y completa las variables sin subir secretos al repositorio.

### Comandos útiles

```bash
npm install
npm run dev          # Servidor Express + Vite en http://localhost:3000
npm run test         # Pruebas unitarias de lógica entera COP/DulziPoints y reglas
npm run lint         # Verificación de tipos TypeScript
npm run lint:rules   # Auditoría ESLint sobre firestore.rules
npm run build        # Compilación de producción en dist/
```

### Despliegue en Vercel

1. Sube este repositorio a GitHub (`.gitignore` excluye `.env`, `node_modules` y `dist`).
2. Importa el repositorio en Vercel (`Framework Preset: Vite`, `Build Command: npm run build`, `Output Directory: dist`).
3. Configura las variables de `.env.example` en **Vercel > Settings > Environment Variables** apuntando a tu proyecto Firebase independiente `dulzara-rewards`.
4. Agrega el dominio de Vercel en **Firebase Console > Authentication > Settings > Authorized domains**.
