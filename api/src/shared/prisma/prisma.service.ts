import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { pgConnectionConfig } from './pg-connection';

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly _client: PrismaClient;

  constructor() {
    const adapter = new PrismaPg(pgConnectionConfig());
    this._client = new PrismaClient({ adapter });
  }

  get users() {
    return this._client.users;
  }
  get patients() {
    return this._client.patients;
  }
  get appointments() {
    return this._client.appointments;
  }
  get clinical_exams() {
    return this._client.clinical_exams;
  }
  get medical_history() {
    return this._client.medical_history;
  }
  get medical_conditions() {
    return this._client.medical_conditions;
  }
  get patient_medical_conditions() {
    return this._client.patient_medical_conditions;
  }
  get patient_medications() {
    return this._client.patient_medications;
  }
  get hygiene_habits() {
    return this._client.hygiene_habits;
  }
  get odontogram_entries() {
    return this._client.odontogram_entries;
  }
  get treatments() {
    return this._client.treatments;
  }
  get treatment_categories() {
    return this._client.treatment_categories;
  }
  get tooth_procedures() {
    return this._client.tooth_procedures;
  }
  get quotes() {
    return this._client.quotes;
  }
  get quote_items() {
    return this._client.quote_items;
  }
  get payments() {
    return this._client.payments;
  }
  get receipts() {
    return this._client.receipts;
  }
  get receipt_numbering() {
    return this._client.receipt_numbering;
  }
  get quote_qr_charges() {
    return this._client.quote_qr_charges;
  }
  // CLI-218: los e2e arman grupos multi-diente fuera de una transacción.
  get application_groups() {
    return this._client.application_groups;
  }
  get xray_documents() {
    return this._client.xray_documents;
  }
  get xray_document_teeth() {
    return this._client.xray_document_teeth;
  }
  get patient_invites() {
    return this._client.patient_invites;
  }
  get password_reset_links() {
    return this._client.password_reset_links;
  }
  get push_subscriptions() {
    return this._client.push_subscriptions;
  }
  get notification_dispatches() {
    return this._client.notification_dispatches;
  }
  get testimonials() {
    return this._client.testimonials;
  }
  get diagnosis_categories() {
    return this._client.diagnosis_categories;
  }
  get diagnoses() {
    return this._client.diagnoses;
  }
  get dental_exams() {
    return this._client.dental_exams;
  }
  get dental_exam_findings() {
    return this._client.dental_exam_findings;
  }
  get doctor_profiles() {
    return this._client.doctor_profiles;
  }
  get doctor_schedule_blocks() {
    return this._client.doctor_schedule_blocks;
  }

  get doctor_time_blocks() {
    return this._client.doctor_time_blocks;
  }
  get chat_sessions() {
    return this._client.chat_sessions;
  }
  get chat_messages() {
    return this._client.chat_messages;
  }
  get chat_actions() {
    return this._client.chat_actions;
  }
  get chat_channel_identities() {
    return this._client.chat_channel_identities;
  }
  get chat_link_codes() {
    return this._client.chat_link_codes;
  }
  get chat_link_attempts() {
    return this._client.chat_link_attempts;
  }

  /** `SELECT 1` — para el readiness check (`GET /health/ready`). */
  async ping(): Promise<void> {
    await this._client.$queryRaw`SELECT 1`;
  }

  transaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { timeout: number },
  ): Promise<T> {
    return this._client.$transaction(fn, options);
  }

  async onModuleInit(): Promise<void> {
    await this._client.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this._client.$disconnect();
  }
}
