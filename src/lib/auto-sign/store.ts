import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { getTodayInputDate } from "@/lib/ucas/schedule";
import type { AutoSignConfig, AutoSignCourseRule, AutoSignState } from "./types";

const MAX_LOG_ENTRIES = 60;

export function getAutoSignDataDir(): string {
	return path.join(process.cwd(), ".data");
}

function getConfigPath(): string {
	return path.join(getAutoSignDataDir(), "auto-sign-config.json");
}

function getStatePath(): string {
	return path.join(getAutoSignDataDir(), "auto-sign-state.json");
}

export function createDefaultConfig(): AutoSignConfig {
	return {
		enabled: false,
		leadMinutes: 10,
		pausedDate: null,
		courses: [],
		notifyOnSuccess: true,
		notifyOnFailure: true,
		updatedAt: new Date().toISOString(),
	};
}

export function createDefaultState(todayDate = getTodayInputDate()): AutoSignState {
	return {
		todayDate,
		todayScheduleFetchedAt: null,
		todaySchedule: [],
		plannedSignAtBySchedId: {},
		nextRetryAtBySchedId: {},
		attemptCountBySchedId: {},
		signedSchedIds: [],
		alertedFailedSchedIds: [],
		authFailed: false,
		authFailedAt: null,
		authFailedMessage: null,
		lastRunAt: null,
		lastRunSummary: null,
		logs: [],
	};
}

function normalizeCourseRule(raw: unknown): AutoSignCourseRule | null {
	if (!raw || typeof raw !== "object") return null;
	const item = raw as Record<string, unknown>;
	const key = typeof item.key === "string" ? item.key.trim() : "";
	const courseName = typeof item.courseName === "string" ? item.courseName.trim() : "";
	const teacherName = typeof item.teacherName === "string" ? item.teacherName.trim() : "";
	const courseId = typeof item.courseId === "string" && item.courseId.trim() ? item.courseId.trim() : undefined;
	const addedAt = typeof item.addedAt === "string" && item.addedAt ? item.addedAt : new Date().toISOString();

	if (!key || !courseName) return null;
	return { key, courseId, courseName, teacherName, addedAt };
}

export function sanitizeConfig(raw: unknown): AutoSignConfig {
	const fallback = createDefaultConfig();
	if (!raw || typeof raw !== "object") return fallback;
	const obj = raw as Record<string, unknown>;

	const leadRaw = typeof obj.leadMinutes === "number" ? Math.round(obj.leadMinutes) : fallback.leadMinutes;
	const leadMinutes = Number.isFinite(leadRaw) ? Math.min(30, Math.max(1, leadRaw)) : fallback.leadMinutes;

	const pausedDate =
		typeof obj.pausedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.pausedDate.trim())
			? obj.pausedDate.trim()
			: null;

	const seen = new Set<string>();
	const courses: AutoSignCourseRule[] = [];
	if (Array.isArray(obj.courses)) {
		for (const entry of obj.courses) {
			const normalized = normalizeCourseRule(entry);
			if (normalized && !seen.has(normalized.key)) {
				seen.add(normalized.key);
				courses.push(normalized);
			}
		}
	}

	return {
		enabled: obj.enabled === true,
		leadMinutes,
		pausedDate,
		courses,
		notifyOnSuccess: obj.notifyOnSuccess !== false,
		notifyOnFailure: obj.notifyOnFailure !== false,
		updatedAt: typeof obj.updatedAt === "string" && obj.updatedAt ? obj.updatedAt : new Date().toISOString(),
	};
}

function sanitizeStringRecord(raw: unknown): Record<string, string> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof k === "string" && typeof v === "string" && k && v) {
			out[k] = v;
		}
	}
	return out;
}

function sanitizeNumberRecord(raw: unknown): Record<string, number> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const out: Record<string, number> = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof k === "string" && typeof v === "number" && Number.isFinite(v) && v >= 0) {
			out[k] = Math.floor(v);
		}
	}
	return out;
}

function sanitizeState(raw: unknown): AutoSignState {
	const today = getTodayInputDate();
	const fallback = createDefaultState(today);
	if (!raw || typeof raw !== "object") return fallback;
	const obj = raw as Record<string, unknown>;

	const storedDate = typeof obj.todayDate === "string" ? obj.todayDate : today;
	const isSameDay = storedDate === today;

	return {
		todayDate: today,
		todayScheduleFetchedAt: isSameDay && typeof obj.todayScheduleFetchedAt === "string" ? obj.todayScheduleFetchedAt : null,
		todaySchedule: isSameDay && Array.isArray(obj.todaySchedule) ? (obj.todaySchedule as AutoSignState["todaySchedule"]) : [],
		plannedSignAtBySchedId: isSameDay ? sanitizeStringRecord(obj.plannedSignAtBySchedId) : {},
		nextRetryAtBySchedId: isSameDay ? sanitizeStringRecord(obj.nextRetryAtBySchedId) : {},
		attemptCountBySchedId: isSameDay ? sanitizeNumberRecord(obj.attemptCountBySchedId) : {},
		signedSchedIds: isSameDay && Array.isArray(obj.signedSchedIds)
			? obj.signedSchedIds.filter((item): item is string => typeof item === "string")
			: [],
		alertedFailedSchedIds: isSameDay && Array.isArray(obj.alertedFailedSchedIds)
			? obj.alertedFailedSchedIds.filter((item): item is string => typeof item === "string")
			: [],
		authFailed: obj.authFailed === true,
		authFailedAt: typeof obj.authFailedAt === "string" ? obj.authFailedAt : null,
		authFailedMessage: typeof obj.authFailedMessage === "string" ? obj.authFailedMessage : null,
		lastRunAt: typeof obj.lastRunAt === "string" ? obj.lastRunAt : null,
		lastRunSummary: typeof obj.lastRunSummary === "string" ? obj.lastRunSummary : null,
		logs: Array.isArray(obj.logs)
			? (obj.logs as AutoSignState["logs"]).slice(0, MAX_LOG_ENTRIES)
			: [],
	};
}

let writeQueue: Promise<void> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
	const next = writeQueue.then(task, task);
	writeQueue = next.then(
		() => undefined,
		() => undefined,
	);
	return next;
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
	const dir = path.dirname(filePath);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
	await rename(tmpPath, filePath);
}

export async function readAutoSignConfig(): Promise<AutoSignConfig> {
	try {
		const raw = await readFile(getConfigPath(), "utf8");
		return sanitizeConfig(JSON.parse(raw));
	} catch {
		return createDefaultConfig();
	}
}

export async function updateAutoSignConfig(
	updater: (current: AutoSignConfig) => AutoSignConfig,
): Promise<AutoSignConfig> {
	return serialized(async () => {
		const current = await readAutoSignConfig();
		const updated = sanitizeConfig({
			...updater(current),
			updatedAt: new Date().toISOString(),
		});
		await atomicWriteJson(getConfigPath(), updated);
		return updated;
	});
}

export async function readAutoSignState(): Promise<AutoSignState> {
	try {
		const raw = await readFile(getStatePath(), "utf8");
		return sanitizeState(JSON.parse(raw));
	} catch {
		return createDefaultState();
	}
}

export async function updateAutoSignState(
	updater: (current: AutoSignState) => AutoSignState,
): Promise<AutoSignState> {
	return serialized(async () => {
		const current = await readAutoSignState();
		const next = updater(current);
		const clamped: AutoSignState = {
			...next,
			logs: next.logs.slice(0, MAX_LOG_ENTRIES),
		};
		await atomicWriteJson(getStatePath(), clamped);
		return clamped;
	});
}
