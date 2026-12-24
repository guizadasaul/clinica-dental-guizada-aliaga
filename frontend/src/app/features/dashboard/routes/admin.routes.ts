import type { Routes } from '@angular/router';
import { unsavedChangesGuard } from '../../../core/guards/unsaved-changes.guard';

/** Panel del administrador: Inicio (con los reportes) · Agenda · Doctores · Precios · Comentarios · Recibos, y Mi perfil desde su nombre (o la cuenta, en el celular). */
export const adminRoutes: Routes = [
  {
    path: '',
    title: 'Inicio',
    loadComponent: () =>
      import('../components/admin-dashboard/admin-dashboard').then((c) => c.AdminDashboardComponent),
  },
  // Reportes se unió con el inicio: los enlaces viejos llevan ahí.
  { path: 'reportes', redirectTo: '' },
  {
    path: 'agenda',
    title: 'Agenda',
    data: { page: true },
    loadComponent: () =>
      import('../../admin/components/admin-agenda/admin-agenda').then((c) => c.AdminAgendaComponent),
  },
  {
    path: 'doctores',
    title: 'Doctores',
    data: { page: true },
    canDeactivate: [unsavedChangesGuard],
    // La lista, la ficha y el alta son la misma ruta con otra ?vista=: así el
    // Atrás del navegador también pregunta antes de perder lo escrito.
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
    loadComponent: () =>
      import('../../admin/components/admin-doctors/admin-doctors').then((c) => c.AdminDoctorsComponent),
  },
  {
    path: 'precios',
    title: 'Precios',
    data: { page: true },
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () =>
      import('../../treatments/components/treatment-prices/treatment-prices').then((c) => c.TreatmentPricesComponent),
  },
  {
    path: 'comentarios',
    title: 'Comentarios',
    data: { page: true },
    loadComponent: () =>
      import('../../testimonials/components/testimonial-review/testimonial-review').then(
        (c) => c.TestimonialReviewComponent,
      ),
  },
  {
    path: 'recibos',
    title: 'Recibos',
    data: { page: true },
    loadComponent: () =>
      import('../../receipts/components/receipt-numbering/receipt-numbering').then(
        (c) => c.ReceiptNumberingComponent,
      ),
  },
  {
    path: 'perfil',
    title: 'Mi perfil',
    data: { page: true },
    loadComponent: () =>
      import('../../admin/components/admin-profile/admin-profile').then((c) => c.AdminProfileComponent),
  },
  { path: '**', redirectTo: '' },
];
