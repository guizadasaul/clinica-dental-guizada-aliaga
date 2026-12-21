/**
 * Servicios de push de los navegadores. El backend hace un POST al endpoint
 * que manda el navegador: aceptar cualquier URL permitiría usar la API para
 * pegarle a direcciones internas (SSRF). Solo estos dominios (y sus
 * subdominios) son de verdad servicios de push.
 */
const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge en Android, Samsung Internet, Opera
  'android.googleapis.com', // endpoints viejos de Chrome
  'push.apple.com', // Safari en iPhone, iPad y Mac (web.push.apple.com)
  'push.services.mozilla.com', // Firefox
  'notify.windows.com', // Edge en Windows (WNS)
];

/** true si el endpoint es https y de un servicio de push conocido. */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}
