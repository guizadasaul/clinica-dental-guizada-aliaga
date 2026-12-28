import type { CatalogPickerItem } from '../../../shared/ui/catalog-picker/catalog-picker';
import type { PatientWithUser } from '../../patients/models/patient.model';
import { patientFullName } from '../../patients/models/patient-name';

/** Los pacientes con ficha para elegir uno: los del doctor aparte de los demás, por orden alfabético. */
export function patientPickerOptions(
  patients: readonly PatientWithUser[],
  doctorId: string | null,
): CatalogPickerItem[] {
  return patients
    .flatMap((p) => (p.patient ? [p.patient] : []))
    .map((p) => {
      const mine = p.assignedDoctorId !== null && p.assignedDoctorId === doctorId;
      const name = patientFullName(p);
      return {
        id: p.id,
        label: p.dni ? `${name} · ${p.dni}` : name,
        groupId: mine ? 'mine' : 'others',
        groupLabel: mine ? 'Mis pacientes' : 'Otros pacientes',
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'es'));
}
