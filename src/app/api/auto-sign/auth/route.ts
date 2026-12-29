import { NextRequest } from "next/server";
import {
	attachAutoSignSessionCookie,
	clearAutoSignSessionCookie,
	isAuthorizedAutoSignRequest,
} from "@/lib/auto-sign/auth";
import {
	changeStoredPasscode,
	initializePasscode,
	isPasscodeInitialized,
	verifyStoredPasscode,
} from "@/lib/auto-sign/secrets";
import { createIpRateLimiter, getClientIp, isSameOriginRequest, jsonWithHeaders } from "@/lib/http/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const authRateLimiter = createIpRateLimiter({
	windowMax: 10,
	dailyMax: 60,
});

export async function GET(req: NextRequest) {
	const [initialized, authenticated] = await Promise.all([
		isPasscodeInitialized(),
		isAuthorizedAutoSignRequest(req),
	]);
	return jsonWithHeaders({ initialized, authenticated }, { status: 200 });
}

export async function POST(req: NextRequest) {
	if (!isSameOriginRequest(req)) {
		return jsonWithHeaders({ message: "非法来源请求" }, { status: 403 });
	}

	const limit = authRateLimiter.consume(getClientIp(req), Date.now());
	if (!limit.ok) {
		return jsonWithHeaders(
			{ message: "验证过于频繁，请稍后再试" },
			{ status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
		);
	}

	let rawBody: unknown;
	try {
		rawBody = await req.json();
	} catch {
		return jsonWithHeaders({ message: "请求体格式错误" }, { status: 400 });
	}

	const body = typeof rawBody === "object" && rawBody !== null ? (rawBody as Record<string, unknown>) : {};
	const secret = String(body.secret ?? "");
	const initialized = await isPasscodeInitialized();

	if (!initialized) {
		const setupResult = await initializePasscode(secret);
		if (!setupResult.ok) {
			return jsonWithHeaders({ message: setupResult.message }, { status: 400 });
		}
		const res = jsonWithHeaders({ ok: true, initialized: true, authenticated: true }, { status: 200 });
		await attachAutoSignSessionCookie(req, res);
		return res;
	}

	const valid = await verifyStoredPasscode(secret);
	if (!valid) {
		return jsonWithHeaders({ message: "管理口令不正确" }, { status: 401 });
	}

	const res = jsonWithHeaders({ ok: true, initialized: true, authenticated: true }, { status: 200 });
	await attachAutoSignSessionCookie(req, res);
	return res;
}

export async function PATCH(req: NextRequest) {
	if (!isSameOriginRequest(req)) {
		return jsonWithHeaders({ message: "非法来源请求" }, { status: 403 });
	}
	if (!(await isAuthorizedAutoSignRequest(req))) {
		return jsonWithHeaders({ message: "未授权，请先解锁" }, { status: 401 });
	}

	let rawBody: unknown;
	try {
		rawBody = await req.json();
	} catch {
		return jsonWithHeaders({ message: "请求体格式错误" }, { status: 400 });
	}

	const body = typeof rawBody === "object" && rawBody !== null ? (rawBody as Record<string, unknown>) : {};
	const newSecret = String(body.newSecret ?? "");
	const result = await changeStoredPasscode(newSecret);
	if (!result.ok) {
		return jsonWithHeaders({ message: result.message }, { status: 400 });
	}

	const res = jsonWithHeaders({ ok: true, message: "管理口令已更新" }, { status: 200 });
	await attachAutoSignSessionCookie(req, res);
	return res;
}

export async function DELETE(req: NextRequest) {
	if (!isSameOriginRequest(req)) {
		return jsonWithHeaders({ message: "非法来源请求" }, { status: 403 });
	}
	const res = jsonWithHeaders({ ok: true, authenticated: false }, { status: 200 });
	clearAutoSignSessionCookie(res);
	return res;
}
