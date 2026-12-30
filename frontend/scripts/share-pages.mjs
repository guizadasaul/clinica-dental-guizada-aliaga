// Vista previa de los links que manda la clínica. WhatsApp no ejecuta la
// app: lee las etiquetas og: del HTML, y con un solo index.html un link de
// registro se veía igual que la portada («Reserva tu cita en línea»). Después
// de compilar se escribe una copia de index.html por cada tipo de link, con
// sus propias etiquetas; vercel.json sirve cada una en su dirección.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { argv, env } from 'node:process';
import { fileURLToPath } from 'node:url';

const DIST = join(
  dirname(fileURLToPath(import.meta.url)),
  '../dist/Clinica_Guizada_Aliaga_Frontend/browser',
);

const ORIGIN =
  env.VERCEL_GIT_COMMIT_REF === 'main'
    ? 'https://guizadaaliaga.com'
    : 'https://staging.guizadaaliaga.com';

/** Una página por tipo de link: `registro` se sirve en /registro/<token>. */
export const SHARE_PAGES = {
  registro: {
    title: 'Completa tu registro',
    description:
      'Crea tu cuenta para ver tus citas, tu historial y tus pagos. Solo toma un minuto.',
    image: 'compartir-registro.jpg',
    alt: 'Completa tu registro. Crea tu cuenta en un minuto.',
  },
  equipo: {
    title: 'Crea tu acceso al equipo',
    description: 'Con tu cuenta entras a tu panel, tu agenda y las fichas de tus pacientes.',
    image: 'compartir-registro.jpg',
    alt: 'Completa tu registro. Crea tu cuenta en un minuto.',
  },
  recuperar: {
    title: 'Crea tu nueva contraseña',
    description: 'Elige la contraseña con la que vas a entrar a tu cuenta de la clínica.',
    image: 'compartir-contrasena.jpg',
    alt: 'Crea tu nueva contraseña.',
  },
};

/** Cambia una etiqueta que tiene que estar una sola vez: si index.html cambió, el build avisa. */
function replaceOnce(html, pattern, replacement) {
  const found = html.match(new RegExp(pattern, 'g'))?.length ?? 0;
  if (found !== 1) {
    throw new Error(`share-pages: esperaba 1 vez ${pattern} en index.html y hay ${found}`);
  }
  return html.replace(new RegExp(pattern), () => replacement);
}

export function sharePage(indexHtml, { title, description, image, alt }, origin) {
  const tags = [
    [
      '<meta name="description" content="[^"]*">',
      // El link lleva la llave de una persona: no va a ningún buscador.
      `<meta name="description" content="${description}">\n  <meta name="robots" content="noindex, nofollow">`,
    ],
    ['<meta property="og:title" content="[^"]*">', `<meta property="og:title" content="${title}">`],
    [
      '<meta property="og:description" content="[^"]*">',
      `<meta property="og:description" content="${description}">`,
    ],
    // Con og:url de la portada, quien arma la vista previa leería la portada.
    [String.raw`\s*<meta property="og:url" content="[^"]*">`, ''],
    [
      '<meta property="og:image" content="[^"]*">',
      `<meta property="og:image" content="${origin}/assets/images/${image}">`,
    ],
    [
      '<meta property="og:image:alt" content="[^"]*">',
      `<meta property="og:image:alt" content="${alt}">`,
    ],
  ];
  return tags.reduce((html, [pattern, tag]) => replaceOnce(html, pattern, tag), indexHtml);
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  const indexHtml = readFileSync(join(DIST, 'index.html'), 'utf8');
  for (const [name, page] of Object.entries(SHARE_PAGES)) {
    writeFileSync(join(DIST, `${name}.html`), sharePage(indexHtml, page, ORIGIN));
  }
  console.log(`share-pages: ${Object.keys(SHARE_PAGES).join(', ')}`);
}
