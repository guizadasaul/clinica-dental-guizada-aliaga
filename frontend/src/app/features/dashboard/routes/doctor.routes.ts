import type { Routes } from '@angular/router';
import { patientRecordResolver } from '../../patients/services/patient-record.resolver';
import { unsavedChangesGuard } from '../../../core/guards/unsaved-changes.guard';
import { guideGuard } from '../../guide/guide.guard';

/** Panel del doctor: Inicio · Agenda · Pacientes · Finanzas, y Mi perfil desde su nombre (o la cuenta, en el celular). */
export const doctorRoutes: Routes = [
  {
    path: '',
    title: 'Inicio',
    canActivate: [guideGuard],
    loadComponent: () =>
      import('../components/doctor-dashboard/doctor-dashboard').then((c) => c.DoctorDashboardComponent),
  },
  {
    path: 'agenda',
    title: 'Agenda',
    // syncUrl: el día y la cita abierta van en la URL (?dia=, ?cita=).
    data: { page: true, syncUrl: true },
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('../../appointments/components/doctor-agenda/doctor-agenda').then((c) => c.DoctorAgendaComponent),
  },
  {
    path: 'pacientes',
    title: 'Pacientes',
    data: { page: true },
    loadComponent: () =>
      import('../../patients/components/patients-page/patients-page').then((c) => c.PatientsPageComponent),
  },
  {
    path: 'pacientes/nuevo',
    title: 'Paciente nuevo',
    data: { page: true },
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('../../patients/components/patient-routes/patient-flow-pages').then((c) => c.NewPatientPageComponent),
  },
  {
    path: 'pacientes/:id',
    title: 'Ficha del paciente',
    data: { page: true },
    resolve: { record: patientRecordResolver },
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('../../patients/components/patient-detail/patient-detail').then((c) => c.PatientDetailComponent),
  },
  {
    path: 'pacientes/:id/tratamiento',
    title: 'Registrar tratamiento',
    data: { page: true },
    resolve: { record: patientRecordResolver },
    loadComponent: () =>
      import('../../patients/components/patient-routes/patient-flow-pages').then(
        (c) => c.PatientTreatmentPageComponent,
      ),
  },
  {
    path: 'pacientes/:id/presupuesto',
    title: 'Presupuesto',
    data: { page: true },
    resolve: { record: patientRecordResolver },
    loadComponent: () =>
      import('../../patients/components/patient-routes/patient-flow-pages').then((c) => c.PatientQuotePageComponent),
  },
  {
    path: 'pacientes/:id/diagnostico',
    title: 'Diagnóstico',
    data: { page: true },
    resolve: { record: patientRecordResolver },
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('../../patients/components/patient-routes/patient-flow-pages').then(
        (c) => c.PatientDiagnosisPageComponent,
      ),
  },
  {
    path: 'pacientes/:id/registro',
    title: 'Enviar registro',
    data: { page: true },
    resolve: { record: patientRecordResolver },
    loadComponent: () =>
      import('../../patients/components/patient-routes/patient-flow-pages').then((c) => c.PatientInvitePageComponent),
  },
  {
    path: 'finanzas',
    title: 'Finanzas',
    data: { page: true },
    loadComponent: () =>
      import('../../finances/components/finances-page/finances-page').then((c) => c.FinancesPageComponent),
  },
  {
    path: 'finanzas/recibos',
    title: 'Recibos',
    data: { page: true },
    loadComponent: () =>
      import('../../receipts/components/receipts-page/receipts-page').then((c) => c.ReceiptsPageComponent),
  },
  {
    path: 'perfil',
    title: 'Mi perfil',
    data: { page: true },
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('../../settings/components/doctor-profile/doctor-profile').then((c) => c.DoctorProfileComponent),
  },
  {
    path: 'guia',
    title: 'Guía de uso',
    data: { page: true },
    loadComponent: () => import('../../guide/components/guide-page/guide-page').then((c) => c.GuidePageComponent),
  },
  // "Configuración" pasó a ser "Mi perfil": los enlaces viejos llevan ahí.
  { path: 'configuracion', redirectTo: 'perfil', pathMatch: 'full' },
  { path: '**', redirectTo: '' },
];
