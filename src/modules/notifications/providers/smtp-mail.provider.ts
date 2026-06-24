import { Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { MailMessage, MailProvider } from './mail-provider.interface';

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
  secure?: boolean;
}

/** ارسال واقعی ایمیل از طریق SMTP با nodemailer */
export class SmtpMailProvider implements MailProvider {
  private readonly logger = new Logger('SmtpMailProvider');
  private readonly transporter: nodemailer.Transporter;

  constructor(private readonly cfg: SmtpConfig) {
    this.transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure ?? cfg.port === 465,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.cfg.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html ?? message.text,
    });
  }
}
