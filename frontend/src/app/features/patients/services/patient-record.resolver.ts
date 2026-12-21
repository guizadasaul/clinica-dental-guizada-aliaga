import { inject } from '@angular/core';
import { RedirectCommand, Router, type ResolveFn } from '@angular/router';
import { catchError, of } from 'rxjs';
import { PatientsService } from './patients.service';
import type { PatientWithUser } from '../models/patient.model';

/**
 * La ficha de /dashboard/pacientes/:id y de sus pantallas (registrar
 * tratamiento, presupuesto...). Si no existe o la dieron de baja, vuelve a la
 * lista en vez de mostrar una pantalla vacía.
 */
export const patientRecordResolver: ResolveFn<PatientWithUser> = (route) => {
  const router = inject(Router);
  return inject(PatientsService)
    .getById(route.paramMap.get('id') ?? '')
    .pipe(catchError(() => of(new RedirectCommand(router.parseUrl('/dashboard/pacientes')))));
};
