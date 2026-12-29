import crypto from "node:crypto";
import { readDecryptedSecrets } from "./secrets";

const FEISHU_TIMEOUT_MS = 8000;

export type FeishuNoticeLevel = "success" | "warning" | "error" | "info";

export type FeishuNoticePayload = {
	level: FeishuNoticeLevel;
	title: string;
	lines: string[];
};

export type FeishuSendResult = {
	sent: boolean;
	skipped?: boolean;
	error?: string;
};

const TEMPLATE_BY_LEVEL: Record<FeishuNoticeLevel, string> = {
	success: "green",
	warning: "orange",
	error: "red",
	info: "blue",
};

function buildFeishuSignature(timestampSec: string, secret: string): string {
	const stringToSign = `${timestampSec}\n${secret}`;
	return crypto.createHmac("sha256", stringToSign).update("").digest("base64");
}

export async function sendFeishuNotice(payload: FeishuNoticePayload): Promise<FeishuSendResult> {
	const secrets = await readDecryptedSecrets();
	const webhookUrl = secrets.feishuWebhookUrl;
	if (!webhookUrl) {
		return { sent: false, skipped: true };
	}

	const webhookSecret = secrets.feishuWebhookSecret;
	const body: Record<string, unknown> = {
		msg_type: "interactive",
		card: {
			config: { wide_screen_mode: true },
			header: {
				template: TEMPLATE_BY_LEVEL[payload.level],
				title: {
					tag: "plain_text",
					content: payload.title,
				},
			},
			elements: [
				{
					tag: "markdown",
					content: payload.lines.join("\n"),
				},
			],
		},
	};

	if (webhookSecret) {
		const timestamp = String(Math.floor(Date.now() / 1000));
		body.timestamp = timestamp;
		body.sign = buildFeishuSignature(timestamp, webhookSecret);
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FEISHU_TIMEOUT_MS);

	try {
		const res = await fetch(webhookUrl, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
			cache: "no-store",
			signal: controller.signal,
		});

		if (!res.ok) {
			return { sent: false, error: `飞书接口返回 HTTP ${res.status}` };
		}

		const data = (await res.json().catch(() => ({}))) as {
			code?: number;
			StatusCode?: number;
			msg?: string;
			StatusMessage?: string;
		};
		const statusCode = data.code ?? data.StatusCode ?? 0;
		if (statusCode !== 0) {
			return { sent: false, error: data.msg ?? data.StatusMessage ?? `飞书返回错误码 ${statusCode}` };
		}

		return { sent: true };
	} catch (error) {
		return {
			sent: false,
			error: error instanceof Error && error.name === "AbortError" ? "飞书通知请求超时" : "飞书通知发送失败",
		};
	} finally {
		clearTimeout(timer);
	}
}
