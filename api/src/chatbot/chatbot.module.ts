import { Module } from '@nestjs/common';
import { LlmProvider } from './domain/LlmProvider';
import { ChatRepository } from './domain/ChatRepository';
import { ToolExecutionPort } from './domain/ToolExecution';
import { ToolArgsValidator } from './domain/ToolArgsValidator';
import { GroqLlmProvider } from './infrastructure/llm/groq-llm.provider';
import { PrismaChatRepository } from './infrastructure/persistence/prisma-chat.repository';
import { ClassValidatorToolArgsValidator } from './infrastructure/tools/class-validator-tool-args.validator';
import { ChatRetentionScheduler } from './application/chat-retention.scheduler';
import { AgentRunner } from './application/agent-runner';
import { ChatService } from './application/chat.service';
import { SystemPromptBuilder } from './application/system-prompt.builder';
import { CHAT_TOOLS, ToolRegistry } from './application/tool-registry';
import { ToolExecutor } from './application/tool-executor';
import { PUBLIC_TOOLS } from './infrastructure/tools/public.tools';
import { PATIENT_TOOLS } from './infrastructure/tools/patient.tools';
import { DOCTOR_TOOLS } from './infrastructure/tools/doctor.tools';
import { ADMIN_TOOLS } from './infrastructure/tools/admin.tools';
import type { ChatTool } from './domain/ChatTool';
import { TreatmentsModule } from '../treatments/treatments.module';
import { DoctorsModule } from '../doctors/doctors.module';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { PatientsModule } from '../patients/patients.module';
import { QuotesModule } from '../quotes/quotes.module';
import { ReportsModule } from '../reports/reports.module';
import { FinancesModule } from '../finances/finances.module';
import { ReceiptsModule } from '../receipts/receipts.module';
import { ExchangeRateModule } from '../exchange-rate/exchange-rate.module';
import { DiagnosesModule } from '../diagnoses/diagnoses.module';
import { MedicalConditionsModule } from '../medical-conditions/medical-conditions.module';
import { XraysModule } from '../xrays/xrays.module';
import { AdminModule } from '../admin/admin.module';
import { TestimonialsModule } from '../testimonials/testimonials.module';
import { ActorResolver } from './application/actor-resolver';
import { ChatController } from './infrastructure/http/chat.controller';
import { PublicChatController } from './infrastructure/http/public-chat.controller';
import { AdminChatbotUsageController } from './infrastructure/http/admin-chatbot-usage.controller';
import { ChannelLinkingController } from './infrastructure/http/channel-linking.controller';
import { AdminAssistantAccessController } from './infrastructure/http/admin-assistant-access.controller';
import { AdminWhatsappAssistantController } from './infrastructure/http/admin-whatsapp-assistant.controller';
import { WhatsappWebhookController } from './infrastructure/whatsapp/whatsapp-webhook.controller';
import { WhatsappSignatureGuard } from './infrastructure/whatsapp/whatsapp-signature.guard';
import { WhatsappInboundService } from './application/whatsapp-inbound.service';
import { WhatsappSender } from './domain/WhatsappSender';
import { WhatsappCloudClient } from './infrastructure/whatsapp/whatsapp-cloud.client';
import { ChannelLinkingService } from './application/channel-linking.service';
import { AssistantAdminAccessService } from './application/assistant-admin-access.service';
import { WhatsappAccessService } from './application/whatsapp-access.service';
import { ChannelIdentityRepository } from './domain/ChannelIdentity';
import { PrismaChannelIdentityRepository } from './infrastructure/persistence/prisma-channel-identity.repository';
import { ChatAuditLogger } from './application/chat-audit.logger';
import { ChatUsageService } from './application/chat-usage.service';
import { ChatActionsService } from './application/chat-actions.service';
import { CHAT_ACTION_HANDLERS } from './domain/ChatActionHandler';
import type { ChatActionHandler } from './domain/ChatActionHandler';
import { ChatActionRepository } from './domain/ChatActionRepository';
import { APPOINTMENT_ACTION_HANDLERS } from './infrastructure/actions/appointment.handlers';
import { PLAN_ACTION_HANDLERS } from './infrastructure/actions/plan.handlers';
import { CLINICAL_ACTION_HANDLERS } from './infrastructure/actions/clinical.handlers';
import { ChatActionsController } from './infrastructure/http/chat-actions.controller';
import { PrismaChatActionRepository } from './infrastructure/persistence/prisma-chat-action.repository';

/** Todas las tools concretas; CHAT_TOOLS las junta para el ToolRegistry. */
const TOOL_CLASSES = [
  ...PUBLIC_TOOLS,
  ...PATIENT_TOOLS,
  ...DOCTOR_TOOLS,
  ...ADMIN_TOOLS,
];

/**
 * Lo que se ejecuta al confirmar cada tipo de propuesta; CHAT_ACTION_HANDLERS
 * los junta para ChatActionsService.
 */
const ACTION_HANDLER_CLASSES = [
  ...APPOINTMENT_ACTION_HANDLERS,
  ...PLAN_ACTION_HANDLERS,
  ...CLINICAL_ACTION_HANDLERS,
];

/**
 * Chatbot con LLM + tool calling (épica CLI-81): contrato de dominio
 * (CLI-82), adaptador de Groq (CLI-83), persistencia con retención (CLI-84),
 * agente (CLI-85/86) y la capa que se interpone entre el LLM y los services
 * (ToolRegistry + ToolExecutor, CLI-87), las tools públicas (CLI-88) y los
 * endpoints web con su resolución de identidad, cuotas y rate limit
 * (CLI-89), el hardening contra prompt injection (CLI-90) y las tools del
 * paciente (CLI-91), del doctor (CLI-92) y del administrador (CLI-93), y la
 * auditoría con métricas de uso (CLI-98) y la vinculación de WhatsApp con
 * una cuenta (CLI-100) y el webhook de WhatsApp (CLI-101). Chatbot v2
 * (CLI-231): tools del doctor con resumen de paciente y deudores (CLI-234).
 * El asistente que actúa: el doctor propone cambios desde el chat y los
 * confirma en una tarjeta (ChatActionsService + ChatActionsController):
 * su agenda, cobros con QR, tratamientos realizados y presupuestos. Con su
 * propio interruptor (CHAT_CLINICAL_ENABLED): leer la historia clínica y
 * proponer cambios a los antecedentes, el diagnóstico, los datos de contacto
 * y la invitación del paciente.
 */
@Module({
  imports: [
    AuthModule,
    PatientsModule,
    QuotesModule,
    ReportsModule,
    FinancesModule,
    ReceiptsModule,
    TreatmentsModule,
    DoctorsModule,
    AppointmentsModule,
    ExchangeRateModule,
    DiagnosesModule,
    MedicalConditionsModule,
    XraysModule,
    AdminModule,
    TestimonialsModule,
  ],
  controllers: [
    ChatController,
    PublicChatController,
    AdminChatbotUsageController,
    ChannelLinkingController,
    AdminAssistantAccessController,
    AdminWhatsappAssistantController,
    ChatActionsController,
    WhatsappWebhookController,
  ],
  providers: [
    { provide: LlmProvider, useClass: GroqLlmProvider },
    { provide: ChatRepository, useClass: PrismaChatRepository },
    { provide: ToolArgsValidator, useClass: ClassValidatorToolArgsValidator },
    ...TOOL_CLASSES,
    {
      provide: CHAT_TOOLS,
      useFactory: (...tools: ChatTool[]) => tools,
      inject: TOOL_CLASSES,
    },
    { provide: ChatActionRepository, useClass: PrismaChatActionRepository },
    ...ACTION_HANDLER_CLASSES,
    {
      provide: CHAT_ACTION_HANDLERS,
      useFactory: (...handlers: ChatActionHandler[]) => handlers,
      inject: ACTION_HANDLER_CLASSES,
    },
    ChatActionsService,
    ToolRegistry,
    ToolExecutor,
    { provide: ToolExecutionPort, useExisting: ToolExecutor },
    AgentRunner,
    SystemPromptBuilder,
    ChatService,
    ActorResolver,
    ChatRetentionScheduler,
    ChatAuditLogger,
    ChatUsageService,
    ChannelLinkingService,
    AssistantAdminAccessService,
    WhatsappAccessService,
    WhatsappInboundService,
    WhatsappSignatureGuard,
    { provide: WhatsappSender, useClass: WhatsappCloudClient },
    {
      provide: ChannelIdentityRepository,
      useClass: PrismaChannelIdentityRepository,
    },
  ],
})
export class ChatbotModule {}
