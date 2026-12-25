// Cada suite e2e levanta su propia app y corren en paralelo sobre la misma
// base: el barrido de consultas web (CLI-257) de una tocaría los datos de
// otra. Apagado para todas; el e2e que lo prueba llama a sync() a mano.
process.env['WEB_CONSULTATION_SYNC_INTERVAL_MS'] = '0';
// Lo mismo con el barrido de los QR de reservas web: le preguntaría a BANECO
// por reservas de otras suites. El e2e que lo prueba llama a sweep() a mano.
process.env['BOOKING_QR_SWEEP_INTERVAL_MS'] = '0';
// Y con el alta de recibos de pagos anteriores: al arrancar una suite crearía
// los de los pagos de otra. El e2e que lo prueba llama a run() a mano.
process.env['RECEIPT_BACKFILL'] = 'off';
// El tipo de cambio sale de un servicio externo (factura.bo) y el catálogo de
// tratamientos lo pide en cada lectura: si ese servicio tarda, las pruebas
// fallan por algo ajeno al código. Aquí contesta un valor fijo, sin salir a
// internet.
process.env['FACTURA_BO_URL'] =
  'data:application/json,' +
  encodeURIComponent(
    JSON.stringify({ ok: true, datos: { usd_bob: 6.96, fuente: 'e2e' } }),
  );
