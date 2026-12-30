import type { Router, UrlTree } from '@angular/router';

/** Mientras se va y se vuelve de Google, a dónde quería ir la persona. */
export const RETURN_URL_KEY = 'cga-return-url';

/**
 * Una pantalla del panel a la que volver, o null. Llega desde la dirección de
 * la página, así que solo valen las del panel: nunca un sitio de afuera.
 */
export function panelUrl(url: string | null | undefined): string | null {
  return url && /^\/dashboard[/?#]/.test(url) ? url : null;
}

/** La dirección que se está abriendo; sin navegación en curso, la actual. */
export function attemptedUrl(router: Router): string {
  return router.currentNavigation()?.extractedUrl.toString() ?? router.url;
}

/** Al inicio de sesión, sin perder a dónde iba (por ejemplo, el aviso que tocó). */
export function loginRedirect(router: Router, url = attemptedUrl(router)): UrlTree {
  return withReturnUrl(router, '/auth/login', url);
}

/** La sesión sigue guardada, pero no hay conexión para abrirla. */
export function holdRedirect(router: Router, url = attemptedUrl(router)): UrlTree {
  return withReturnUrl(router, '/auth/sin-conexion', url);
}

function withReturnUrl(router: Router, path: string, url: string): UrlTree {
  const returnUrl = panelUrl(url);
  return router.createUrlTree([path], returnUrl ? { queryParams: { returnUrl } } : {});
}
