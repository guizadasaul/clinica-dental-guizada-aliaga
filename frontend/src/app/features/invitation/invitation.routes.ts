import { Routes } from '@angular/router';

export const invitationRoutes: Routes = [
  {
    path: ':token',
    title: 'Tu registro',
    loadComponent: () =>
      import('./components/invitation-landing/invitation-landing').then(
        (c) => c.InvitationLandingComponent,
      ),
  },
];
