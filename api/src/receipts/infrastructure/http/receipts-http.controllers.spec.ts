import { AdminReceiptNumberingController } from './admin-receipt-numbering.controller';
import { ReceiptsController } from './receipts.controller';
import { MyReceiptsController } from './my-receipts.controller';
import type { ReceiptNumberingService } from '../../application/receipt-numbering.service';
import type { ReceiptsService } from '../../application/receipts.service';
import type { PatientsService } from '../../../patients/application/patients.service';
import type { AuthenticatedUser } from '../../../auth/domain/AuthenticatedUser';

describe('controllers de recibos', () => {
  const service = {
    list: jest.fn(),
    findOne: jest.fn(),
    findForPatient: jest.fn(),
  };
  const patients = { findMyPatient: jest.fn() };

  beforeEach(() => jest.clearAllMocks());

  it('el doctor lista con sus filtros y abre uno', async () => {
    const controller = new ReceiptsController(
      service as unknown as ReceiptsService,
    );
    await controller.list({ search: 'ana', from: '2026-12-01', page: 2 });
    await controller.findOne('pay-1');

    expect(service.list).toHaveBeenCalledWith({
      search: 'ana',
      from: '2026-12-01',
      to: undefined,
      page: 2,
    });
    expect(service.findOne).toHaveBeenCalledWith('pay-1');
  });

  it('el administrador ve y cambia el próximo número', async () => {
    const numbering = { get: jest.fn(), setNext: jest.fn() };
    const controller = new AdminReceiptNumberingController(
      numbering as unknown as ReceiptNumberingService,
    );
    await controller.get();
    await controller.setNext({ nextNumber: 12501 });

    expect(numbering.get).toHaveBeenCalled();
    expect(numbering.setNext).toHaveBeenCalledWith(12501);
  });

  it('el paciente sale de la sesión, nunca de un parámetro', async () => {
    patients.findMyPatient.mockResolvedValue({ id: 'patient-1' });
    const controller = new MyReceiptsController(
      patients as unknown as PatientsService,
      service as unknown as ReceiptsService,
    );

    await controller.findOne({ uid: 'auth-1' } as AuthenticatedUser, 'pay-1');

    expect(patients.findMyPatient).toHaveBeenCalledWith('auth-1');
    expect(service.findForPatient).toHaveBeenCalledWith('patient-1', 'pay-1');
  });
});
