import type { WeekScheduleDay } from "@/lib/ucas/types";

export type WeekScheduleCache = {
	weekStart: string;
	cachedAt: number;
	days: WeekScheduleDay[];
};

export type SavedCredentials = {
	username: string;
	password: string;
};

const WEEK_SCHEDULE_CACHE_PREFIX = "ucas-week-schedule-cache-v4:";
const SAVED_CREDENTIALS_KEY = "ucas-saved-credentials-v1";

function getWeekCacheKey(username: string, weekStart: string): string {
	let hash = 2166136261;
	for (const char of username.trim()) {
		hash ^= char.charCodeAt(0);
		hash = Math.imul(hash, 16777619);
	}
	return `${WEEK_SCHEDULE_CACHE_PREFIX}${(hash >>> 0).toString(36)}:${weekStart}`;
}

export function readWeekScheduleCache(username: string, weekStart: string): WeekScheduleCache | null {
	try {
		const raw = window.localStorage.getItem(getWeekCacheKey(username, weekStart));
		if (!raw) return null;
		const cache = JSON.parse(raw) as WeekScheduleCache;
		if (!Array.isArray(cache.days) || cache.weekStart !== weekStart || typeof cache.cachedAt !== "number") {
			return null;
		}
		return cache;
	} catch {
		return null;
	}
}

export function writeWeekScheduleCache(username: string, weekStart: string, days: WeekScheduleDay[]): void {
	try {
		window.localStorage.setItem(
			getWeekCacheKey(username, weekStart),
			JSON.stringify({ weekStart, cachedAt: Date.now(), days } satisfies WeekScheduleCache),
		);
	} catch {}
}

export function clearWeekScheduleCaches(): void {
	try {
		for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
			const key = window.localStorage.key(index);
			if (key && /^ucas-week-schedule-cache-v\d+:/.test(key)) {
				window.localStorage.removeItem(key);
			}
		}
	} catch {}
}

export function readSavedCredentials(): SavedCredentials | null {
	try {
		const raw = window.localStorage.getItem(SAVED_CREDENTIALS_KEY);
		if (!raw) return null;
		const credentials = JSON.parse(raw) as SavedCredentials;
		if (
			typeof credentials.username !== "string" ||
			typeof credentials.password !== "string" ||
			!credentials.username.trim() ||
			!credentials.password
		) {
			return null;
		}
		return { username: credentials.username.trim(), password: credentials.password };
	} catch {
		return null;
	}
}

export function saveCredentials(username: string, password: string): void {
	try {
		window.localStorage.setItem(
			SAVED_CREDENTIALS_KEY,
			JSON.stringify({ username: username.trim(), password } satisfies SavedCredentials),
		);
	} catch {}
}

export function clearSavedCredentials(): void {
	try {
		window.localStorage.removeItem(SAVED_CREDENTIALS_KEY);
	} catch {}
}

export function formatCachedAt(timestamp: number): string {
	return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(timestamp);
}
