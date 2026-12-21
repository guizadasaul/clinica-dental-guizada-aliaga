import { Routes } from '@angular/router';
import { authGuard } from '../../core/guards/auth.guard';
import { patientProfileGuard } from '../../core/guards/patient-profile.guard';
import { roleMatch } from './routes/role-match.guard';

/**
 * Cada sección del panel tiene su dirección (/dashboard/agenda,
 * /dashboard/pacientes/:id...): Atrás vuelve a la pantalla anterior, recargar
 * deja donde estabas y un enlace se puede compartir. El shell (menú lateral y
 * barra inferior) es el mismo para los tres roles; las secciones, no.
 */
export const dashboardRoutes: Routes = [
  {
    path: '',
    canActivate: [authGuard, patientProfileGuard],
    loadComponent: () =>
      import('./components/dashboard-page/dashboard-page').then((c) => c.DashboardPageComponent),
    children: [
      {
        path: '',
        canMatch: [roleMatch('odontologist')],
        loadChildren: () => import('./routes/doctor.routes').then((r) => r.doctorRoutes),
      },
      {
        path: '',
        canMatch: [roleMatch('admin')],
        loadChildren: () => import('./routes/admin.routes').then((r) => r.adminRoutes),
      },
      {
        path: '',
        canMatch: [roleMatch('patient')],
        loadChildren: () => import('./routes/patient.routes').then((r) => r.patientRoutes),
      },
      // Sin rol conocido (falló el /auth/sync): el shell ofrece reintentar.
      { path: '**', children: [] },
    ],
  },
];
