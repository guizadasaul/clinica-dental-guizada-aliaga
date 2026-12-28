import { Injectable } from '@nestjs/common';
import { FinancesService } from '../../../finances/application/finances.service.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import type { Quote } from '../../../quotes/domain/Quote.js';
import type { QuoteLine } from '../../../quotes/domain/QuoteBalance.js';
import { bobLabel, FIELD, NOTE, tr } from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { clinicDate } from './clinic-time.js';
import { PATIENT_NAME_PARAMETER, round2 } from './doctor-common.js';
import { MAX_QUOTES, owedLines } from './doctor-patient.tools.js';
import { ProposeQrChargeArgsDto } from './dto/doctor-plan-args.dto.js';
import type { PatientCandidate } from './patient-lookup.js';
import { PatientProposalTool } from './patient-proposal.tool.js';
import { amountRows, quoteLine, sameAmount } from './plan-helpers.js';
import {
  found,
  instead,
  line,
  problem,
  summaryOf,
} from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Cobro con QR desde el chat del odontólogo. La herramienta no genera nada:
 * deja la tarjeta con los tratamientos y el total exactos. El QR se crea
 * recién cuando el doctor la confirma, con el mismo servicio que la pantalla
 * de pagos. El modelo nunca dicta un monto: cada tratamiento se cobra por su
 * saldo completo y lo calcula el servidor.
 */
const NO_BALANCE = problem(
  'no_balance',
  'No tiene saldo pendiente ahí: no hay nada que cobrar.',
);

/**
 * De cuál presupuesto se cobra. Un QR cobra uno solo: si debe en varios y no
 * se dijo cuál, se pregunta (CLI-265: nunca se elige uno en silencio).
 */
function quoteToCharge(
  quotes: Quote[],
  wanted: number | undefined,
): Resolved<Quote> {
  // Los mismos números que muestra get_patient_treatments.
  const numbered = quotes.slice(0, MAX_QUOTES);
  if (wanted !== undefined) {
    const quote = numbered.at(wanted - 1);
    if (!quote) {
      return instead(
        problem(
          'invalid_quote',
          'Ese número de presupuesto no existe (ver get_patient_treatments).',
        ),
      );
    }
    return quote.balance > 0 ? found(quote) : instead(NO_BALANCE);
  }
  const owing = numbered.filter((quote) => quote.balance > 0);
  if (owing.length === 1) return found(owing[0]);
  if (owing.length === 0) return instead(NO_BALANCE);
  return instead({
    severalQuotes: true,
    quotes: owing.map((quote) => ({
      quote: numbered.indexOf(quote) + 1,
      created: clinicDate(quote.createdAt),
      balanceBob: round2(quote.balance),
    })),
    note: 'Debe en varios presupuestos y un QR cobra uno solo: muéstralos y pregunta cuál; después llama otra vez con quote.',
  });
}

// Con el error va lo que sí se puede cobrar, para que corrija en el mismo
// turno: sin eso le decía al doctor que no había nada que cobrar.
const RETRY_WITH_OWED =
  'Lo que se puede cobrar está en owed, con su número: llama otra vez con esos números, o sin lines para cobrar lo pendiente. No se lo preguntes al doctor.';

/** Los tratamientos que se cobran: los que se pidieron por número, o lo pendiente. */
function linesToCharge(
  quote: Quote,
  numbers: readonly number[] | undefined,
): Resolved<QuoteLine[]> {
  if (!numbers?.length) {
    return found(quote.lines.filter((item) => item.pending > 0));
  }
  const wanted = [...new Set(numbers)];
  const missing = wanted.filter((number) => number > quote.lines.length);
  if (missing.length > 0) {
    return instead({
      error: 'invalid_line',
      lines: missing,
      owed: owedLines(quote),
      note: `Esos números de línea no existen en el presupuesto. ${RETRY_WITH_OWED}`,
    });
  }
  const paid = wanted.filter((number) => quote.lines[number - 1].pending <= 0);
  if (paid.length > 0) {
    return instead({
      error: 'line_already_paid',
      lines: paid,
      owed: owedLines(quote),
      note: `Esas líneas ya están pagadas. ${RETRY_WITH_OWED}`,
    });
  }
  return found(wanted.map((number) => quote.lines[number - 1]));
}

@Injectable()
export class ProposeQrChargeTool
  extends PatientProposalTool<ProposeQrChargeArgsDto>
  implements ChatTool<ProposeQrChargeArgsDto>
{
  readonly name = 'propose_qr_charge';
  readonly description =
    'Prepara cobrarle a un paciente con QR tratamientos de su presupuesto, cada uno por su saldo completo. NO genera el QR: muestra una tarjeta y el doctor la confirma. Sin lines cobra lo pendiente; lines: números de línea de get_patient_treatments.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_NAME_PARAMETER,
      quote: {
        type: 'integer',
        minimum: 1,
        maximum: MAX_QUOTES,
        description: 'número de presupuesto, si debe en varios',
      },
      lines: {
        type: 'array',
        items: { type: 'integer', minimum: 1 },
        minItems: 1,
        maxItems: 50,
      },
      askedAmount: {
        type: 'number',
        exclusiveMinimum: 0,
        description: 'el monto que pidió cobrar, si dijo uno',
      },
    },
    required: ['patient'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeQrChargeArgsDto;

  constructor(
    patientsService: PatientsService,
    private readonly financesService: FinancesService,
    private readonly actions: ChatActionsService,
  ) {
    super(patientsService);
  }

  protected async proposeFor(
    actor: ChatActor,
    patient: PatientCandidate,
    args: ProposeQrChargeArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const { quotes } = await this.financesService.getPatientDetail(
      patient.patientId,
    );
    const quote = quoteToCharge(quotes, args.quote);
    if (!quote.ok) return quote.output;
    const lines = linesToCharge(quote.value, args.lines);
    if (!lines.ok) return lines.output;
    if (lines.value.length === 0) return NO_BALANCE;

    const { locale } = context;
    const amount = round2(
      lines.value.reduce((sum, item) => sum + item.pending, 0),
    );
    // El monto nunca lo pone el modelo; si el doctor dijo uno, solo se
    // compara. Sin esto, pedir «cóbrale 100» dejaba a veces una tarjeta por
    // el saldo entero, sin ninguna explicación.
    if (
      args.askedAmount !== undefined &&
      !sameAmount(args.askedAmount, amount)
    ) {
      return {
        error: 'amount_mismatch',
        askedBob: args.askedAmount,
        wouldChargeBob: amount,
        owed: owedLines(quote.value),
        note: 'Aquí cada tratamiento se cobra por su saldo completo: no se puede cobrar un monto suelto. Dile qué tiene pendiente (owed) y pregunta qué tratamientos cobrar; si va a pagar solo una parte, se cobra en el panel, con QR o en efectivo. No prepares otro monto por tu cuenta.',
      };
    }
    const total = bobLabel(amount);
    return this.actions.propose(actor, context, {
      kind: 'qr_charge_create',
      patientId: patient.patientId,
      payload: {
        patientId: patient.patientId,
        quoteId: quote.value.id,
        lineKeys: lines.value.map((item) => item.key),
        expectedAmount: amount,
      },
      summary: summaryOf(
        'qr_charge_create',
        locale,
        [
          line(FIELD.patient, patient.name, locale),
          ...quoteLine(quote.value, quotes, locale),
          ...amountRows(
            lines.value.map((item) => ({ line: item, amount: item.pending })),
            locale,
          ),
          line(FIELD.total, total, locale),
        ],
        [tr(NOTE.qrCharge, locale)],
        `${total} · ${patient.name}`,
        total,
      ),
    });
  }
}

export const DOCTOR_CHARGE_TOOLS = [ProposeQrChargeTool];
