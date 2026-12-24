# Impresora de recibos

El sistema guarda un recibo por cada pago y lo imprime en rollo térmico de **80 mm**. Esta guía es para dejar lista la impresora una sola vez.

> Probado hasta ahora: la hoja que genera el sistema (80 mm de ancho, una sola página, del alto justo). Falta probarlo con la impresora real y con la app instalada en un iPhone.

## Antes de comprar

- Térmica de **80 mm** (no de 58 mm), con **corte automático**.
- Conexión por **red o Wi-Fi**, si se va a imprimir también desde celulares.
- Con driver para la computadora del consultorio (Windows o Mac).
- **Prueba decisiva:** que en la tienda impriman un PDF desde un iPhone. Si no pueden, esa impresora solo sirve para la computadora.

## En la computadora

1. Instala el driver del fabricante y agrega la impresora.
2. En las preferencias de la impresora elige papel de **80 mm** de ancho y activa **cortar al final de cada documento**.
3. En el sistema, abre un recibo y toca **Imprimir**. La primera vez, en la ventana del navegador:
   - Destino: la impresora de recibos.
   - Márgenes: **Ninguno**.
   - Escala: **100 %** (o «Predeterminada»).
   - Encabezados y pies de página: **desactivado**.
4. El navegador recuerda esas opciones para la próxima vez.

## En el celular

1. Abre el recibo y toca **Compartir PDF**.
2. Elige **Imprimir** si la impresora aparece ahí, o la app de la marca de la impresora.

En la app instalada en el iPhone puede que **Imprimir** no haga nada: usa **Compartir PDF**.

## Si algo sale mal

| Qué pasa | Qué revisar |
|---|---|
| Sale muy chico o en el centro de una hoja grande | El tamaño de papel del driver: tiene que ser de 80 mm, no Carta ni A4 |
| Se corta por los costados | Márgenes en «Ninguno» y escala en 100 % |
| Sale mucho papel en blanco al final | Largo del papel en el driver: elige «rollo» o «recibo», no un largo fijo |
| No corta el papel | La opción de corte automático del driver |
| Sale claro o con rayas | Limpia el cabezal o sube la densidad en el driver |

## Seguir la numeración de los recibos en papel

El administrador entra a **Recibos**, toca **Cambiar** y escribe el número que sigue al último recibo en papel. Vale desde el próximo pago, sea de quien sea el doctor o por QR.

- Los recibos ya emitidos conservan su número.
- No se puede repetir un número: si ya existe, el sistema dice cuál es el siguiente libre.
- Conviene hacerlo antes de empezar a cobrar con el sistema y dejar de usar el talonario ese mismo día, para que no haya dos recibos con el mismo número.

## Lo que hay que saber

- El recibo dice **«No es factura»**: no reemplaza a la factura.
- Un recibo guardado no cambia, aunque después se corrija el nombre del paciente o de un tratamiento.
- Los de pagos anteriores a esta función no dicen el saldo ni quién cobró, porque ese dato no se guardaba.
- Para volver a imprimir uno: **Finanzas → Recibos**, por nombre, número o fecha.
