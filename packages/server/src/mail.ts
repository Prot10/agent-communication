import { createTransport } from "nodemailer";
import type { Config } from "./config.ts";

export type Mail = { to: string; subject: string; text: string };
export type Mailer = { send(mail: Mail): Promise<void> };

export function createMailer(config: Config): Mailer {
	const url = new URL(config.SMTP_URL);
	if (config.SMTP_PASSWORD)
		url.password = encodeURIComponent(config.SMTP_PASSWORD);
	const transport = createTransport(url.href);
	return {
		async send(mail) {
			await transport.sendMail({ from: config.MAIL_FROM, ...mail });
		},
	};
}
