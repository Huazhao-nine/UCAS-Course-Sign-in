import crypto from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { getAutoSignDataDir } from "./store";

type EncryptedValue = {
	iv: string;
	tag: string;
	data: string;
};

type StoredSecretsFile = {
	passcodeSalt?: string;
	passcodeHash?: string;
	sessionSecret?: string;
	timerToken?: string;
	ucasUsername?: string;
	ucasPassword?: EncryptedValue;
	feishuWebhookUrl?: EncryptedValue;
	feishuWebhookSecret?: EncryptedValue;
	updatedAt: string;
};

export type DecryptedAutoSignSecrets = {
	hasPasscode: boolean;
	ucasUsername: string;
	ucasPassword: string;
	feishuWebhookUrl: string;
	feishuWebhookSecret: string;
};

export type MaskedAutoSignSecrets = {
	hasPasscode: boolean;
	credentialsConfigured: boolean;
	ucasUsername: string;
	feishuConfigured: boolean;
	feishuWebhookPreview: string;
	feishuSigned: boolean;
};

function getMasterKeyPath(): string {
	return path.join(getAutoSignDataDir(), ".master.key");
}

function getSecretsFilePath(): string {
	return path.join(getAutoSignDataDir(), "auto-sign-secrets.json");
}

function getTimerTokenPath(): string {
	return path.join(getAutoSignDataDir(), "timer.token");
}

let secretsQueue: Promise<void> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
	const next = secretsQueue.then(task, task);
	secretsQueue = next.then(
		() => undefined,
		() => undefined,
	);
	return next;
}

async function ensureDataDir(): Promise<void> {
	await mkdir(getAutoSignDataDir(), { recursive: true, mode: 0o700 });
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
	await ensureDataDir();
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	await writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
	await rename(tmpPath, filePath);
}

async function getOrCreateMasterKey(): Promise<Buffer> {
	const keyPath = getMasterKeyPath();
	try {
		const raw = (await readFile(keyPath, "utf8")).trim();
		const buf = Buffer.from(raw, "hex");
		if (buf.length === 32) {
			return buf;
		}
	} catch {}

	const fresh = crypto.randomBytes(32);
	await atomicWriteFile(keyPath, `${fresh.toString("hex")}\n`);
	return fresh;
}

function encryptString(plain: string, key: Buffer): EncryptedValue {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
	const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return {
		iv: iv.toString("base64"),
		tag: tag.toString("base64"),
		data: encrypted.toString("base64"),
	};
}

function decryptString(value: EncryptedValue | undefined, key: Buffer): string {
	if (!value || !value.iv || !value.tag || !value.data) return "";
	try {
		const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(value.iv, "base64"));
		decipher.setAuthTag(Buffer.from(value.tag, "base64"));
		const decrypted = Buffer.concat([
			decipher.update(Buffer.from(value.data, "base64")),
			decipher.final(),
		]);
		return decrypted.toString("utf8");
	} catch {
		return "";
	}
}

async function readSecretsFile(): Promise<StoredSecretsFile> {
	try {
		const raw = await readFile(getSecretsFilePath(), "utf8");
		const parsed = JSON.parse(raw) as StoredSecretsFile;
		if (parsed && typeof parsed === "object") {
			return parsed;
		}
	} catch {}
	return { updatedAt: new Date().toISOString() };
}

async function writeSecretsFile(data: StoredSecretsFile): Promise<void> {
	await atomicWriteFile(
		getSecretsFilePath(),
		`${JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2)}\n`,
	);
	if (data.timerToken) {
		await atomicWriteFile(getTimerTokenPath(), `${data.timerToken}\n`);
	}
}

function hashPasscode(passcode: string, saltHex: string): string {
	return crypto.scryptSync(passcode, Buffer.from(saltHex, "hex"), 32).toString("hex");
}

function timingSafeHexEquals(leftHex: string, rightHex: string): boolean {
	const a = Buffer.from(leftHex, "utf8");
	const b = Buffer.from(rightHex, "utf8");
	if (a.length !== b.length) return false;
	return crypto.timingSafeEqual(a, b);
}

function maskWebhookUrl(url: string): string {
	const trimmed = url.trim();
	if (!trimmed) return "";
	try {
		const parsed = new URL(trimmed);
		const tail = parsed.pathname.slice(-6);
		return `${parsed.origin}/…${tail}`;
	} catch {
		return trimmed.length > 16 ? `${trimmed.slice(0, 10)}…${trimmed.slice(-4)}` : "已配置";
	}
}

export async function isPasscodeInitialized(): Promise<boolean> {
	const file = await readSecretsFile();
	return Boolean(file.passcodeHash && file.passcodeSalt);
}

export async function initializePasscode(passcode: string): Promise<{ ok: true } | { ok: false; message: string }> {
	const trimmed = passcode.trim();
	if (trimmed.length < 4 || trimmed.length > 80) {
		return { ok: false, message: "管理口令长度需在 4 到 80 个字符之间" };
	}

	return serialized(async () => {
		const current = await readSecretsFile();
		if (current.passcodeHash && current.passcodeSalt) {
			return { ok: false as const, message: "管理口令已初始化，请直接输入口令解锁" };
		}

		const salt = crypto.randomBytes(16).toString("hex");
		const hash = hashPasscode(trimmed, salt);
		const sessionSecret = current.sessionSecret || crypto.randomBytes(32).toString("hex");
		const timerToken = current.timerToken || crypto.randomBytes(24).toString("hex");

		await writeSecretsFile({
			...current,
			passcodeSalt: salt,
			passcodeHash: hash,
			sessionSecret,
			timerToken,
			updatedAt: new Date().toISOString(),
		});

		return { ok: true as const };
	});
}

export async function verifyStoredPasscode(candidate: string): Promise<boolean> {
	const trimmed = candidate.trim();
	if (!trimmed) return false;
	const file = await readSecretsFile();
	if (!file.passcodeHash || !file.passcodeSalt) return false;
	const computed = hashPasscode(trimmed, file.passcodeSalt);
	return timingSafeHexEquals(computed, file.passcodeHash);
}

export async function changeStoredPasscode(newPasscode: string): Promise<{ ok: true } | { ok: false; message: string }> {
	const trimmed = newPasscode.trim();
	if (trimmed.length < 4 || trimmed.length > 80) {
		return { ok: false, message: "新管理口令长度需在 4 到 80 个字符之间" };
	}

	return serialized(async () => {
		const current = await readSecretsFile();
		const salt = crypto.randomBytes(16).toString("hex");
		const hash = hashPasscode(trimmed, salt);
		const sessionSecret = crypto.randomBytes(32).toString("hex");
		const timerToken = current.timerToken || crypto.randomBytes(24).toString("hex");

		await writeSecretsFile({
			...current,
			passcodeSalt: salt,
			passcodeHash: hash,
			sessionSecret,
			timerToken,
			updatedAt: new Date().toISOString(),
		});

		return { ok: true as const };
	});
}

export async function getSessionSecret(): Promise<string | null> {
	const file = await readSecretsFile();
	return file.sessionSecret ?? null;
}

export async function verifyTimerToken(candidate: string): Promise<boolean> {
	const trimmed = candidate.trim();
	if (!trimmed) return false;
	const file = await readSecretsFile();
	if (!file.timerToken) return false;
	return timingSafeHexEquals(trimmed, file.timerToken);
}

export async function readDecryptedSecrets(): Promise<DecryptedAutoSignSecrets> {
	const file = await readSecretsFile();
	const key = await getOrCreateMasterKey();
	return {
		hasPasscode: Boolean(file.passcodeHash && file.passcodeSalt),
		ucasUsername: (file.ucasUsername ?? "").trim(),
		ucasPassword: decryptString(file.ucasPassword, key),
		feishuWebhookUrl: decryptString(file.feishuWebhookUrl, key).trim(),
		feishuWebhookSecret: decryptString(file.feishuWebhookSecret, key).trim(),
	};
}

export async function readMaskedSecrets(): Promise<MaskedAutoSignSecrets> {
	const decrypted = await readDecryptedSecrets();
	return {
		hasPasscode: decrypted.hasPasscode,
		credentialsConfigured: Boolean(decrypted.ucasUsername && decrypted.ucasPassword),
		ucasUsername: decrypted.ucasUsername,
		feishuConfigured: Boolean(decrypted.feishuWebhookUrl),
		feishuWebhookPreview: maskWebhookUrl(decrypted.feishuWebhookUrl),
		feishuSigned: Boolean(decrypted.feishuWebhookUrl && decrypted.feishuWebhookSecret),
	};
}

export type UpdateSecretsPatch = {
	ucasUsername?: string;
	ucasPassword?: string;
	clearUcasCredentials?: boolean;
	feishuWebhookUrl?: string;
	feishuWebhookSecret?: string;
	clearFeishuSecret?: boolean;
	clearFeishu?: boolean;
};

export async function updateStoredSecrets(patch: UpdateSecretsPatch): Promise<MaskedAutoSignSecrets> {
	await serialized(async () => {
		const current = await readSecretsFile();
		const key = await getOrCreateMasterKey();
		const next: StoredSecretsFile = {
			...current,
			timerToken: current.timerToken || crypto.randomBytes(24).toString("hex"),
		};

		if (patch.clearUcasCredentials) {
			delete next.ucasUsername;
			delete next.ucasPassword;
		} else {
			if (typeof patch.ucasUsername === "string") {
				const trimmed = patch.ucasUsername.trim();
				if (trimmed) next.ucasUsername = trimmed;
			}
			if (typeof patch.ucasPassword === "string" && patch.ucasPassword.length > 0) {
				next.ucasPassword = encryptString(patch.ucasPassword, key);
			}
		}

		if (patch.clearFeishu) {
			delete next.feishuWebhookUrl;
			delete next.feishuWebhookSecret;
		} else {
			if (typeof patch.feishuWebhookUrl === "string") {
				const trimmed = patch.feishuWebhookUrl.trim();
				if (trimmed) {
					next.feishuWebhookUrl = encryptString(trimmed, key);
				}
			}
			if (patch.clearFeishuSecret) {
				delete next.feishuWebhookSecret;
			} else if (typeof patch.feishuWebhookSecret === "string" && patch.feishuWebhookSecret.trim().length > 0) {
				next.feishuWebhookSecret = encryptString(patch.feishuWebhookSecret.trim(), key);
			}
		}

		await writeSecretsFile(next);
	});

	return readMaskedSecrets();
}
