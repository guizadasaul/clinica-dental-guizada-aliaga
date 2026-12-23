import {
  pendingXrayRequests,
  type ExamXrayRequests,
} from './pending-xray-requests';
import type { Xray } from './Xray';

const day = (n: number) => new Date(Date.UTC(2026, 9, n, 15));

function exam(
  kind: ExamXrayRequests['kind'],
  recordedAt: Date,
  toothNumbers: (number | null)[],
): ExamXrayRequests {
  return { kind, recordedAt, toothNumbers };
}

function xray(uploadedAt: Date | null, toothNumbers: number[]): Xray {
  return {
    id: 'x1',
    patientId: 'p1',
    fileName: 'a.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 10,
    hasThumbnail: false,
    takenDate: day(1),
    toothNumbers,
    notes: null,
    createdAt: day(1),
    uploadedAt,
  };
}

describe('pendingXrayRequests', () => {
  it('sin examen o sin nada pedido no hay pendientes', () => {
    expect(pendingXrayRequests([], [])).toEqual([]);
    expect(pendingXrayRequests([exam('diagnosis', day(3), [])], [])).toEqual(
      [],
    );
  });

  it('junta las piezas pedidas el mismo día, ordenadas y sin repetir', () => {
    expect(
      pendingXrayRequests([exam('diagnosis', day(3), [46, 36, 46])], []),
    ).toEqual([{ requestedAt: day(3), toothNumbers: [36, 46] }]);
  });

  it('subir la de esa pieza la cumple; la otra sigue pendiente', () => {
    expect(
      pendingXrayRequests(
        [exam('diagnosis', day(3), [36, 46])],
        [xray(day(4), [36])],
      ),
    ).toEqual([{ requestedAt: day(3), toothNumbers: [46] }]);
  });

  it('una radiografía sin piezas es de toda la boca y cumple cualquiera', () => {
    expect(
      pendingXrayRequests(
        [exam('diagnosis', day(3), [36, 46, null])],
        [xray(day(4), [])],
      ),
    ).toEqual([]);
  });

  it('una radiografía anterior al pedido no lo cumple', () => {
    expect(
      pendingXrayRequests(
        [exam('diagnosis', day(3), [36])],
        [xray(day(2), [36]), xray(null, [36])],
      ),
    ).toHaveLength(1);
  });

  it('corregir el diagnóstico no reabre una que ya se subió', () => {
    expect(
      pendingXrayRequests(
        [exam('correction', day(8), [36]), exam('diagnosis', day(3), [36])],
        [xray(day(4), [36])],
      ),
    ).toEqual([]);
  });

  it('lo que agrega una corrección cuenta desde esa corrección', () => {
    expect(
      pendingXrayRequests(
        [exam('correction', day(8), [36, 11]), exam('diagnosis', day(3), [36])],
        [],
      ),
    ).toEqual([
      { requestedAt: day(8), toothNumbers: [11] },
      { requestedAt: day(3), toothNumbers: [36] },
    ]);
  });

  it('un diagnóstico nuevo vuelve a pedir: la vieja no alcanza', () => {
    expect(
      pendingXrayRequests(
        [exam('diagnosis', day(20), [36]), exam('diagnosis', day(3), [36])],
        [xray(day(4), [36])],
      ),
    ).toEqual([{ requestedAt: day(20), toothNumbers: [36] }]);
  });

  it('destildarla en una corrección la retira', () => {
    expect(
      pendingXrayRequests(
        [exam('correction', day(8), []), exam('diagnosis', day(3), [36])],
        [],
      ),
    ).toEqual([]);
  });

  it('un hallazgo sin pieza queda pendiente sin número, hasta subir cualquiera', () => {
    const exams = [exam('diagnosis', day(3), [null])];

    expect(pendingXrayRequests(exams, [])).toEqual([
      { requestedAt: day(3), toothNumbers: [] },
    ]);
    expect(pendingXrayRequests(exams, [xray(day(4), [11])])).toEqual([]);
  });
});
