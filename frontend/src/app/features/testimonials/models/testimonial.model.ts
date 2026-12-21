export type TestimonialStatus = 'pending' | 'approved' | 'rejected';

export interface TestimonialResponse {
  id: string;
  name: string;
  treatment: string;
  comment: string;
  status: TestimonialStatus;
  createdAt: string;
  updatedAt: string;
}
