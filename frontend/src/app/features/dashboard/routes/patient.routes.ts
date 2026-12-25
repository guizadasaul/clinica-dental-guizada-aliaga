import type { Routes } from '@angular/router';
import { guideGuard } from '../../guide/guide.guard';

/** Panel del paciente: Inicio · Citas · Tratamientos · Pagos · Mis datos. */
export const patientRoutes: Routes = [
  {
    path: '',
    title: 'Inicio',
    canActivate: [guideGuard],
    loadComponent: () =>
      import('../components/patient-dashboard/patient-dashboard').then((c) => c.PatientDashboardComponent),
  },
  {
    path: 'citas',
    title: 'Citas',
    loadComponent: () =>
      import('../../appointments/components/my-visits/my-visits').then((c) => c.MyVisitsComponent),
  },
  {
    path: 'tratamientos',
    title: 'Tratamientos',
    loadComponent: () =>
      import('../../treatments/components/my-treatment-history/my-treatment-history').then(
        (c) => c.MyTreatmentHistoryComponent,
      ),
  },
  {
    path: 'pagos',
    title: 'Pagos',
    loadComponent: () => import('../../quotes/components/my-quote/my-quote').then((c) => c.MyQuoteComponent),
  },
  {
    path: 'mis-datos',
    title: 'Mis datos',
    loadComponent: () =>
      import('../../patients/components/my-profile/my-profile').then((c) => c.MyProfileComponent),
  },
  {
    path: 'guia',
    title: 'Guía de uso',
    data: { page: true },
    loadComponent: () => import('../../guide/components/guide-page/guide-page').then((c) => c.GuidePageComponent),
  },
  { path: '**', redirectTo: '' },
];
