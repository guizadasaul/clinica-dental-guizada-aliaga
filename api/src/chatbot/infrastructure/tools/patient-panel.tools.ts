import { Injectable } from '@nestjs/common';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  MY_PANEL_SCREENS,
  MyPanelLinkArgsDto,
} from './dto/patient-tool-args.dto.js';
import type { MyPanelScreen } from './dto/patient-tool-args.dto.js';
import { patientPanelLinks, withButtons } from './panel-links.js';

/**
 * Qué hay en cada pantalla del panel del paciente. Va junto al botón para que
 * el modelo diga lo que de verdad encuentra ahí y no invente opciones.
 */
const SCREEN_SHOWS: Record<MyPanelScreen, string> = {
  appointments:
    'sus próximas citas y sus visitas anteriores; ahí tiene el botón para escribirle a su doctor y cambiar o cancelar una',
  treatments: 'los tratamientos que ya le hicieron y los que le faltan',
  payments:
    'sus presupuestos, lo que pagó, su saldo, el pago con QR y el recibo de cada pago',
  profile:
    'su teléfono y su correo, que puede corregir ahí; su historia clínica inicial; vincular su WhatsApp con el asistente; instalar la app y activar los avisos',
  guide: 'la guía de primeros pasos del panel',
};

/**
 * El botón a una pantalla de su propio panel. No lleva ningún dato suyo: la
 * dirección es la misma para cualquier paciente y pide su sesión al abrirla.
 */
@Injectable()
export class GetMyPanelLinkTool implements ChatTool<MyPanelLinkArgsDto> {
  readonly name = 'get_my_panel_link';
  readonly description =
    'Llámala apenas pregunte dónde ve algo de su panel, o por algo que no tienes herramienta para leer (su historia clínica o su diagnóstico: profile): deja el botón a esa pantalla, sin ofrecerlo para después. screen: citas (appointments), tratamientos (treatments), pagos y recibos (payments), sus datos, historia clínica y vincular WhatsApp (profile), guía (guide).';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      screen: { type: 'string', enum: [...MY_PANEL_SCREENS] },
    },
    required: ['screen'],
    additionalProperties: false,
  };
  readonly argsDto = MyPanelLinkArgsDto;

  execute(
    _actor: ChatActor,
    args: MyPanelLinkArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    return Promise.resolve(
      withButtons({ shows: SCREEN_SHOWS[args.screen] }, [
        patientPanelLinks[args.screen](context.locale),
      ]),
    );
  }
}
