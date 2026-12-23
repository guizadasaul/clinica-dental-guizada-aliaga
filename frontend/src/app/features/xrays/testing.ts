import type { PatientXrays, Xray } from './models/xray.model';

/** Radiografía de prueba para los specs. */
export function xrayFixture(overrides: Partial<Xray> = {}): Xray {
  return {
    id: 'x1',
    fileName: 'molar.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    takenDate: '2026-10-12T00:00:00.000Z',
    toothNumbers: [36],
    notes: null,
    fileUrl: 'https://r2.test/x1',
    thumbnailUrl: 'https://r2.test/x1-mini',
    ...overrides,
  };
}

export function patientXraysFixture(overrides: Partial<PatientXrays> = {}): PatientXrays {
  return { enabled: true, xrays: [xrayFixture()], requests: [], urlsExpireAt: null, ...overrides };
}
