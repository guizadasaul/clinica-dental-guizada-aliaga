import { IsIn } from 'class-validator';

// "pending" vuelve un comentario a la cola: es el deshacer de aprobar o
// rechazar en el panel del administrador.
const REVIEW_STATUSES = ['pending', 'approved', 'rejected'] as const;
type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export class UpdateTestimonialStatusDto {
  @IsIn(REVIEW_STATUSES)
  status!: ReviewStatus;
}
