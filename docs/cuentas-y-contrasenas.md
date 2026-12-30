# Cuentas y contraseñas

Cómo se crea cada tipo de cuenta, cómo se recupera la contraseña y cuánto dura la sesión.

## Crear la cuenta

Toda cuenta nace de un **link de registro**: al paciente se lo manda el doctor desde la ficha ("Enviar
registro", por WhatsApp o correo) y al doctor, la administración. Vence en 1 hora. La dirección es
`/registro/:token` para pacientes y `/equipo/:token` para doctores; los links viejos, `/invitacion/:token`,
siguen sirviendo. Cada dirección tiene su propia vista previa en WhatsApp (`frontend/scripts/share-pages.mjs`).

La persona elige Google, correo o teléfono. Las tres formas pasan por `InvitedAccountService` (API), que sigue
siempre el mismo orden: valida el link, crea la cuenta y la une a la ficha **en un solo paso**. Si algo falla,
borra la cuenta y **el link sigue sirviendo**.

- **La contraseña que vale es la de quien tiene el link.** Si alguien se adelantó y creó una cuenta sin
  confirmar con ese correo, se borra y se crea otra.
- **Una cuenta que nunca se usó se reemplaza.** Quien escribió mal su correo puede registrarse otra vez con el
  mismo link, o con uno nuevo ("Enviar registro de nuevo", en el menú ⋮ y en la ficha).
- **A quien ya entró a su cuenta no se le manda otro registro:** la API responde 409 y dice que corresponde el
  link para una contraseña nueva.

### Con Google

El navegador guarda el link, va a Google (que siempre pregunta con qué cuenta) y al volver llama a
`POST /auth/sync { inviteToken }`. Si esa cuenta ya es de otra persona de la clínica (una mamá que abre el link
de su hijo), responde 409: se vuelve a la página de registro con la explicación, y la mamá sigue en su sesión.

### Con teléfono y contraseña

`POST /auth/register/phone { phone, password, inviteToken }` crea el usuario en Supabase con el teléfono ya
confirmado (Admin API, **sin SMS**) y lo une a la ficha. Después el frontend inicia sesión.

- Si la ficha tiene teléfono, solo se acepta ese número (la página muestra los últimos 3 dígitos).
- Se guarda en E.164 con su código de país (`+591…`, `+549…`). Los números sin código se toman como bolivianos.

### Con correo y contraseña

1. `POST /auth/register/email { email, password, inviteToken }` crea el usuario sin confirmar, lo une a la ficha
   y manda por Resend el correo "Confirma tu correo".
2. El link del correo (`/auth/confirmar?token_hash=…&type=signup`) sirve **en cualquier navegador**. Vence en
   1 hora y sirve una vez.
3. Mientras no confirme, puede pedir otro desde la misma pantalla o al intentar iniciar sesión ("Enviarme el
   correo de nuevo", `POST /auth/register/email/resend`).
4. El link de registro deja de servir recién cuando la persona entra: así puede corregir un correo mal escrito.
5. Un correo que ya tiene una cuenta usada, o que está en la ficha de otra persona, da 409 y dice qué hacer.

## Recuperar la contraseña

### Cuenta con correo: lo hace el paciente solo

1. "¿Olvidaste tu contraseña?" → `POST /auth/password/recover { email }`. Responde igual exista o no la
   cuenta (no revela qué correos están registrados).
2. Si hay una cuenta, el backend manda por Resend "Crea una nueva contraseña" con el link
   `/auth/reset-password?token_hash=…&type=recovery`. También sirve en cualquier navegador, vence en 1 hora y
   sirve una vez.
3. Con esa sesión de recuperación el paciente **no entra al portal** (ni recargando) hasta definir la
   contraseña nueva. Después vuelve al login.

### Cuenta solo con teléfono: lo hace la clínica por WhatsApp

Una cuenta de teléfono no tiene correo, así que "Olvidé mi contraseña" no le sirve (la pantalla lo avisa).

1. El paciente le avisa a la clínica.
2. El doctor, en **Pacientes → menú ⋮ del paciente → "Link para nueva contraseña"**, abre WhatsApp con el
   mensaje ya escrito para el teléfono de la ficha. La opción aparece solo si el paciente tiene cuenta.
3. El paciente abre `/recuperar/:token`, ve "Para tu cuenta con el teléfono terminado en 944", elige la
   contraseña nueva y entra desde el login con su teléfono.

El link vence en **1 hora**, sirve **una sola vez**, cada link nuevo **anula el anterior** y solo
cambia la contraseña de la cuenta de esa ficha. En la base se guarda solo el hash del token
(`password_reset_links`). Sirve también para una cuenta de correo, si el paciente no tiene acceso a su
buzón.

## Cuánto dura la sesión

No vence: la app la renueva sola cada vez que se abre. Se cierra si la persona toca "Cerrar sesión" (solo en ese
dispositivo), si cambia su contraseña (en todos) o si su cuenta se da de baja.

- **Sin señal** no se pide iniciar sesión: aparece `/auth/sin-conexion` ("Tu sesión sigue abierta") y entra sola
  al volver la conexión.
- **Los avisos push** van al dispositivo registrado, no a la sesión: si la sesión se pierde siguen llegando, y al
  tocar uno, después de entrar se abre lo que decía. "Cerrar sesión" sí los apaga, y antes lo avisa.
- En el iPhone, la app instalada y Safari no comparten la sesión: quien se registra en Safari entra una vez más
  al abrir la app.

## Qué tiene que estar configurado

**Backend (`api/.env`)**

- `SUPABASE_SERVICE_ROLE_KEY`: sin ella no se pueden crear cuentas ni armar links (responde 503).
- `RESEND_API_KEY`, `RESEND_FROM_EMAIL`: los correos de confirmación y recuperación salen por Resend, no por
  Supabase.
- `FRONTEND_URL`: los links de los correos y de WhatsApp se arman con esa URL.
- Límites por IP y por hora (opcionales): `THROTTLE_REGISTER_PHONE_PER_HOUR`,
  `THROTTLE_REGISTER_EMAIL_PER_HOUR` (30 cada uno: con el Wi-Fi de la clínica todos salen por la misma IP),
  `THROTTLE_RESEND_CONFIRMATION_PER_HOUR` (10), `THROTTLE_PASSWORD_RECOVER_PER_HOUR`,
  `THROTTLE_PASSWORD_RESET_PER_HOUR`.

**Supabase (cada proyecto)**: ver el checklist en [`deploy/README.md`](../deploy/README.md#checklist-de-supabase-por-proyecto).
Lo que importa para estos flujos:

- Providers **Email** y **Phone** activos. Phone no necesita proveedor de SMS: las cuentas de teléfono las
  crea el backend con el número ya confirmado.
- Email → **Confirm email** activo, y la vigencia del link (*Email OTP Expiration*) en **3600 s**, el valor
  de fábrica: los correos dicen "vence en 1 hora" (todos los links viven 1 hora).
- Largo mínimo de contraseña: **8** (el mismo que valida el backend).
- Authentication → Sessions: *Time-box user sessions* e *Inactivity timeout* en **0**, y *Single session per user*
  **apagado**. Con otro valor, la gente tendría que volver a entrar.
- El SMTP de Supabase ya no interviene en el alta ni en la recuperación con contraseña: si falla (pasó en
  el proyecto de desarrollo/staging: "Error sending confirmation/recovery email"), estos flujos siguen
  funcionando.
