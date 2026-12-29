import { NextRequest, NextResponse } from "next/server";
import { UcasApiError, type UcasErrorStage } from "@/lib/ucas/client";

export const SECURITY_RESPONSE_HEADERS = {
	"Cache-Control": "no-store",
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy": "no-referrer",
	"X-Frame-Options": "DENY",
} as const;

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const MAX_USERNAME_LENGTH = 40;
const MAX_PASSWORD_LENGTH = 80;

type RateLimitState = {
	windowHits: number[];
	dailyCount: number;
	dailyResetAt: number;
};

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSec: number };

export type IpRateLimiter = {
	consume: (ip: string, now?: number) => RateLimitResult;
};

export function toPositiveInt(value: string | undefined, fallback: number): number {
	if (!value) {
		return fallback;
	}
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function jsonWithHeaders(body: unknown, init: { status: number; headers?: Record<string, string> }) {
	return NextResponse.json(body, {
		status: init.status,
		headers: {
			...SECURITY_RESPONSE_HEADERS,
			...(init.headers ?? {}),
		},
	});
}

export function getClientIp(req: NextRequest): string {
	const xff = req.headers.get("x-forwarded-for");
	if (xff) {
		return xff.split(",")[0]?.trim() || "unknown";
	}
	return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export function isSameOriginRequest(req: NextRequest): boolean {
	const origin = req.headers.get("origin");
	if (!origin) {
		return true;
	}

	const host = req.headers.get("host");
	if (!host) {
		return false;
	}

	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}

export function createIpRateLimiter(options: {
	windowMax: number;
	dailyMax: number;
	windowMs?: number;
	dailyMs?: number;
	sweepIntervalMs?: number;
}): IpRateLimiter {
	const windowMs = options.windowMs ?? FIVE_MINUTES_MS;
	const dailyMs = options.dailyMs ?? ONE_DAY_MS;
	const sweepIntervalMs = options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
	const store = new Map<string, RateLimitState>();
	let lastSweepAt = 0;

	function sweep(now: number) {
		if (now - lastSweepAt < sweepIntervalMs) {
			return;
		}

		for (const [ip, state] of store.entries()) {
			state.windowHits = state.windowHits.filter((ts) => now - ts <= windowMs);

			if (state.dailyResetAt <= now) {
				state.dailyCount = 0;
				state.dailyResetAt = now + dailyMs;
			}

			if (state.windowHits.length === 0 && state.dailyCount === 0) {
				store.delete(ip);
			}
		}

		lastSweepAt = now;
	}

	function consume(ip: string, now = Date.now()): RateLimitResult {
		sweep(now);

		const state =
			store.get(ip) ??
			({
				windowHits: [],
				dailyCount: 0,
				dailyResetAt: now + dailyMs,
			} satisfies RateLimitState);

		if (state.dailyResetAt <= now) {
			state.dailyCount = 0;
			state.dailyResetAt = now + dailyMs;
		}

		state.windowHits = state.windowHits.filter((ts) => now - ts <= windowMs);

		if (state.windowHits.length >= options.windowMax) {
			const oldestAllowed = state.windowHits[0] + windowMs;
			const retryAfterSec = Math.max(1, Math.ceil((oldestAllowed - now) / 1000));
			store.set(ip, state);
			return { ok: false, retryAfterSec };
		}

		if (state.dailyCount >= options.dailyMax) {
			const retryAfterSec = Math.max(1, Math.ceil((state.dailyResetAt - now) / 1000));
			store.set(ip, state);
			return { ok: false, retryAfterSec };
		}

		state.windowHits.push(now);
		state.dailyCount += 1;
		store.set(ip, state);

		return { ok: true };
	}

	return { consume };
}

export function isCredentialInputInvalid(username: string, password: string): boolean {
	if (!username || !password) {
		return true;
	}
	if (username.length > MAX_USERNAME_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
		return true;
	}
	if (/\s/.test(username)) {
		return true;
	}
	return false;
}

export async function guardJsonPostRequest(
	req: NextRequest,
	rateLimiter: IpRateLimiter,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
	if (!isSameOriginRequest(req)) {
		return { ok: false, response: jsonWithHeaders({ message: "非法来源请求" }, { status: 403 }) };
	}

	const contentType = req.headers.get("content-type") ?? "";
	if (!contentType.includes("application/json")) {
		return {
			ok: false,
			response: jsonWithHeaders({ message: "请求格式错误，请使用 application/json" }, { status: 415 }),
		};
	}

	const rateLimitResult = rateLimiter.consume(getClientIp(req), Date.now());
	if (!rateLimitResult.ok) {
		return {
			ok: false,
			response: jsonWithHeaders(
				{ message: "请求过于频繁，请稍后再试", code: "RATE_LIMITED" },
				{
					status: 429,
					headers: { "Retry-After": String(rateLimitResult.retryAfterSec) },
				},
			),
		};
	}

	let parsed: unknown;
	try {
		parsed = await req.json();
	} catch {
		return { ok: false, response: jsonWithHeaders({ message: "请求体 JSON 格式错误" }, { status: 400 }) };
	}

	const body = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
	return { ok: true, body };
}

export function handleUcasRouteError(
	routeTag: string,
	context: { startedAt: number; requestId: string; stage: UcasErrorStage },
	error: unknown,
): NextResponse {
	const durationMs = Date.now() - context.startedAt;
	const isApiError = error instanceof UcasApiError;
	const logPayload = {
		requestId: context.requestId,
		stage: isApiError ? error.stage : context.stage,
		durationMs,
		errorName: error instanceof Error ? error.name : "UnknownError",
		errorMessage: error instanceof Error ? error.message : "Unknown error",
		code: isApiError ? error.code : "UNEXPECTED_ERROR",
	};

	console.error(routeTag, JSON.stringify(logPayload));

	if (isApiError) {
		return jsonWithHeaders({ message: error.message, code: error.code }, { status: error.status });
	}

	return jsonWithHeaders({ message: "服务暂时不可用，请稍后重试", code: "UNEXPECTED_ERROR" }, { status: 500 });
}
