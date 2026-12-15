import type { FastifyBaseLogger } from 'fastify';
import type { AppEnv } from '../lib/env.js';

export interface EmailSendResult {
  id: string;
  mock: boolean;
}

export interface SentEmailRecord {
  id: string;
  to: string;
  subject: string;
  text: string;
}

export class EmailService {
  public readonly mockOutbox: SentEmailRecord[] = [];

  constructor(
    private readonly env: AppEnv,
    private readonly logger?: FastifyBaseLogger
  ) {}

  private async send(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<EmailSendResult> {
    if (!this.env.RESEND_API_KEY) {
      const mockId = `mock-email-${Date.now()}-${this.mockOutbox.length + 1}`;
      this.mockOutbox.push({
        id: mockId,
        to: params.to,
        subject: params.subject,
        text: params.text,
      });
      this.logger?.info(
        { emailId: mockId, to: params.to, subject: params.subject },
        'Correo simulado (RESEND_API_KEY no configurada)'
      );
      return { id: mockId, mock: true };
    }

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.env.EMAIL_FROM,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(`Resend API error (${response.status}): ${errBody.slice(0, 300)}`);
    }

    const data = (await response.json()) as { id: string };
    return { id: data.id, mock: false };
  }

  async sendMagicLinkEmail(params: { to: string; fullName: string; verifyUrl: string }) {
    return this.send({
      to: params.to,
      subject: 'Tu enlace de acceso a VendeFácil',
      html: `<p>Hola ${escapeHtml(params.fullName)},</p><p>Haz clic en el siguiente enlace para entrar a tu panel (expira en 15 minutos):</p><p><a href="${escapeHtml(params.verifyUrl)}">Entrar a mi panel VendeFácil</a></p>`,
      text: `Hola ${params.fullName}, entra a tu panel aquí (expira en 15 minutos): ${params.verifyUrl}`,
    });
  }

  async sendPasswordResetEmail(params: { to: string; fullName: string; resetUrl: string }) {
    return this.send({
      to: params.to,
      subject: 'Restablece tu contraseña de VendeFácil',
      html: `<p>Hola ${escapeHtml(params.fullName)},</p><p>Usa este enlace para definir una nueva contraseña (válido por 30 minutos):</p><p><a href="${escapeHtml(params.resetUrl)}">Cambiar contraseña</a></p>`,
      text: `Hola ${params.fullName}, restablece tu contraseña aquí: ${params.resetUrl}`,
    });
  }

  async sendWelcomeStoreActiveEmail(params: {
    to: string;
    fullName: string;
    brandName: string;
    storeUrl: string;
  }) {
    return this.send({
      to: params.to,
      subject: `Tu tienda “${params.brandName}” ya está activa`,
      html: `<p>Hola ${escapeHtml(params.fullName)},</p><p>Tu suscripción Plan Lite ($99 MXN/mes) quedó activa.</p><p>Tu tienda ya responde en: <a href="${escapeHtml(params.storeUrl)}">${escapeHtml(params.storeUrl)}</a></p>`,
      text: `Hola ${params.fullName}, tu tienda "${params.brandName}" ya está activa en ${params.storeUrl}`,
    });
  }

  async sendOrderPaidBuyerEmail(params: {
    to: string;
    buyerName: string;
    brandName: string;
    orderNumber: string;
    totalMxn: number;
  }) {
    return this.send({
      to: params.to,
      subject: `Confirmación de compra ${params.orderNumber} en ${params.brandName}`,
      html: `<p>Hola ${escapeHtml(params.buyerName)},</p><p>Tu pago en <strong>${escapeHtml(params.brandName)}</strong> fue acreditado.</p><p>Pedido: <strong>${escapeHtml(params.orderNumber)}</strong> · Total: <strong>$${params.totalMxn} MXN</strong></p>`,
      text: `Hola ${params.buyerName}, tu pago en ${params.brandName} (${params.orderNumber}) por $${params.totalMxn} MXN fue acreditado.`,
    });
  }

  async sendOrderPaidMerchantFallbackEmail(params: {
    to: string;
    brandName: string;
    orderNumber: string;
    itemsSummary: string;
    totalMxn: number;
    paymentMethodLabel: string;
  }) {
    return this.send({
      to: params.to,
      subject: `Nuevo pedido pagado ${params.orderNumber} — ${params.brandName}`,
      html: `<p>Recibiste un nuevo pedido pagado en <strong>${escapeHtml(params.brandName)}</strong>:</p><ul><li>Pedido: ${escapeHtml(params.orderNumber)}</li><li>Productos: ${escapeHtml(params.itemsSummary)}</li><li>Total: $${params.totalMxn} MXN</li><li>Método: ${escapeHtml(params.paymentMethodLabel)}</li></ul>`,
      text: `Nuevo pedido ${params.orderNumber} en ${params.brandName}: ${params.itemsSummary} | $${params.totalMxn} MXN (${params.paymentMethodLabel})`,
    });
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
