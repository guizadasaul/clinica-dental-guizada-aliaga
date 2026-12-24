import type { PatientsService } from '../../../patients/application/patients.service.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { doctorIdOf, NOT_A_DOCTOR } from './doctor-common.js';
import type { PatientCandidate } from './patient-lookup.js';
import { findPatient } from './proposal-helpers.js';

/**
 * Base de las propuestas sobre UN paciente: comprueba que quien pide es un
 * odontólogo, resuelve el paciente por nombre (nunca por id) y delega. Si hay
 * varios candidatos o ninguno, eso es lo que recibe el modelo.
 */
export abstract class PatientProposalTool<TArgs extends { patient: string }> {
  protected constructor(protected readonly patientsService: PatientsService) {}

  async execute(
    actor: ChatActor,
    args: TArgs,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const patient = await findPatient(
      this.patientsService,
      doctorId,
      args.patient,
      context,
    );
    return patient.ok
      ? this.proposeFor(actor, patient.value, args, context)
      : patient.output;
  }

  protected abstract proposeFor(
    actor: ChatActor,
    patient: PatientCandidate,
    args: TArgs,
    context: ToolContext,
  ): Promise<unknown>;
}
